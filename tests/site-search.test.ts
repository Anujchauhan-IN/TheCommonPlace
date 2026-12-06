import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIContext } from 'astro';
import { containsValue, excerptAround, searchSite, searchTerms } from '../src/lib/site-search';

type Row = Record<string, unknown>;
const state = vi.hoisted((): { tables: Record<string, Record<string, unknown>[]>; requests: string[]; fail: string; missingColumn: string } => ({ tables: {}, requests: [], fail: '', missingColumn: '' }));

/** A column value as text for ordering (numbers and strings only). */
const cell = (row: Row, key: string): string => { const value = row[key]; return typeof value === 'string' || typeof value === 'number' ? String(value) : ''; };

/** The comma-separated conditions of an `or` list, respecting quoted values and the `in` brackets. */
const conditions = (list: string): string[] => list.match(/\w+\.(?:ilike\."(?:\\.|[^"\\])*"|in\.\([^)]*\))/g) ?? [];

function holds(row: Row, condition: string): boolean {
  const [, column = '', operator, raw = ''] = /^(\w+)\.(ilike|in)\.(.*)$/s.exec(condition) ?? [];
  if (operator === 'in') return raw.slice(1, -1).split(',').includes(String(row[column]));
  // Undo the list quoting, then read the LIKE pattern.
  const like = raw.slice(1, -1).replace(/\\(.)/g, '$1');
  const pattern = like.replace(/\\(.)|(%)|(_)|([^])/g, (_m, literal?: string, any?: string, one?: string, char?: string) => any ? '.*' : one ? '.' : (literal ?? char ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return typeof row[column] === 'string' && new RegExp(`^${pattern}$`, 'is').test(row[column]);
}

vi.mock('../src/server/supabase', () => ({
  // Searching must never use a signed-in client, which could read unpublished records.
  createRequestSupabaseClient: () => { throw new Error('not the public client'); },
  createPublicSupabaseClient: () => ({
    from(table: string) {
      state.requests.push(table);
      let rows = state.tables[table] ?? [];
      let missing = '';
      const keys: string[] = [];
      let limit = Infinity;
      const query = {
        select: () => query,
        // Ordering by a column the table does not have is an error, as in PostgreSQL (42703, undefined column).
        order: (column: string) => {
          if (column === state.missingColumn) missing = column;
          else if (table === 'pages') { keys.push(column); rows = [...rows].sort((x, y) => keys.reduce((result, key) => result || cell(x, key).localeCompare(cell(y, key), undefined, { numeric: true }), 0)); }
          return query;
        },
        or: (list: string) => { rows = rows.filter((row) => conditions(list).some((condition) => holds(row, condition))); return query; },
        in: (column: string, values: string[]) => { rows = rows.filter((row) => values.includes(String(row[column]))); return query; },
        limit: (size: number) => { limit = size; return query; },
        range: (from: number, to: number) => { limit = to - from + 1; return query; },
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then: (done: (value: unknown) => unknown) => Promise.resolve(done(missing ? { data: null, error: { code: '42703', message: `column ${missing} does not exist` }, count: null } : state.fail === table ? { data: null, error: { message: 'down' }, count: null } : { data: rows.slice(0, limit), error: null, count: rows.length })),
      };
      return query;
    },
  }),
}));

const context = () => ({ locals: {} }) as unknown as APIContext;
const find = (q: string) => searchSite(context(), searchTerms(q) ?? []);
const links = async (q: string) => {
  const found = await find(q);
  return [found.authors, found.books, found.topics, found.pages].flatMap((group) => group.items.map((item) => item.href));
};

beforeEach(() => {
  state.requests = [];
  state.fail = '';
  state.missingColumn = '';
  state.tables = {
    authors: [
      { id: 'a1', name: 'Ada Lovelace', slug: 'ada', biography: 'Wrote notes on the analytical engine.', book_authors: [{ book_id: 'b1' }] },
      { id: 'a2', name: 'Brook, B. (Jr.)', slug: 'brook', biography: null, book_authors: [] },
    ],
    books: [
      { id: 'b1', title: 'Sketch', original_title: null, slug: 'sketch', description: 'A memoir about calculating.', book_authors: [{ position: 0, authors: { name: 'Ada Lovelace' } }] },
      { id: 'b2', title: '100% Rain_fall \\ "Notes"', original_title: null, slug: 'rain', description: null, book_authors: [] },
    ],
    topics: [{ id: 't1', name: 'Weather', slug: 'weather', description: 'Storms and the calm after them.' }],
    pages: [{ slug: 'privacy', body: 'We keep no ledger of readers.' }, { slug: 'about', body: '' }],
  };
});

describe('site search terms', () => {
  it('keeps words and phrases, and leaves the excerpt operators to excerpts', () => {
    expect(searchTerms('  Ada   "the  Analytical engine" ada ')).toEqual(['ada', 'the analytical engine']);
    expect(searchTerms('war or peace')).toBeNull();
    expect(searchTerms('war -peace')).toBeNull();
    expect(searchTerms('* *')).toEqual([]);
    expect(searchTerms('a b c d e f g h i j')).toHaveLength(8);
    expect(containsValue('50%_\\"')).toBe(String.raw`"%50\\%\\_\\\\\"%"`);
  });

  it('shows the words around a match', () => {
    const text = `${'before '.repeat(20)}needle ${'after '.repeat(40)}`;
    expect(excerptAround(text, ['needle'])).toMatch(/^….*needle.*…$/);
    expect(excerptAround('Short text.', ['absent'])).toBe('Short text.');
    expect(excerptAround(null, ['x'])).toBeUndefined();
  });
});

describe('site search', () => {
  it('finds each kind of record on its own, ignoring case and matching parts of words', async () => {
    expect(await links('ANALYTICAL')).toEqual(['/authors/ada']);
    expect(await links('memoir')).toEqual(['/books/sketch']);
    expect(await links('storm')).toEqual(['/topics/weather']);
    expect(await links('ledger')).toEqual(['/privacy']);
    expect(await links('zzzz-nothing')).toEqual([]);
  });

  it('finds books by author name, and several kinds at once', async () => {
    expect(await links('lovel')).toEqual(['/authors/ada', '/books/sketch']);
    expect(await links('lovelace memoir')).toEqual(['/books/sketch']);
    expect((await find('commonplace')).pages.items.map((item) => item.href)).toContain('/about');
    expect(await links('calculat')).toEqual(['/books/sketch']);
    expect(await links('cal')).toEqual(expect.arrayContaining(['/authors/ada', '/books/sketch']));
  });

  it('treats punctuation and wildcard characters as text', async () => {
    expect(await links('100%')).toEqual(['/books/rain']);
    expect(await links('rain_fall \\')).toEqual(['/books/rain']);
    expect(await links('"\\ "')).toEqual(expect.arrayContaining(['/books/rain']));
    expect(await links('(jr.) brook,')).toEqual(['/authors/brook']);
    expect(await links('%')).toEqual(['/books/rain']);
    expect(await links("'),name.ilike.%")).toEqual([]);
  });

  it('limits each group, keeps the full count and makes no request per result', async () => {
    state.tables.topics = Array.from({ length: 30 }, (_, index) => ({ id: `t${index}`, name: `Sea ${index}`, slug: `sea-${index}`, description: '' }));
    const found = await find('sea');
    expect([found.topics.total, found.topics.items.length]).toEqual([30, 20]);
    expect(state.requests.sort()).toEqual(['authors', 'authors', 'books', 'pages', 'site_settings', 'topics']);
  });

  it('asks nothing without words and fails as a whole when a read fails', async () => {
    expect((await searchSite(context(), [])).books.total).toBe(0);
    expect(state.requests).toEqual([]);
    state.fail = 'books';
    await expect(find('sea')).rejects.toThrow('Site search failed');
  });
});

describe('site search of informational pages', () => {
  it('searches the pages the database returns, added ones included, and not a page that is unpublished, hidden or deleted', async () => {
    state.tables.pages = [{ slug: 'privacy', title: 'Privacy', body: 'We keep no ledger of readers.' }, { slug: 'reading-notes', title: 'Reading notes', body: 'How a notebook is kept.' }];
    expect(await links('notebook')).toEqual(['/reading-notes']);
    expect(await links('ledger')).toEqual(['/privacy']);
    // About is absent (its row is not public): its built-in text must not be found.
    expect(await links('personal reading space')).toEqual([]);
  });

  it('finds a renamed seeded page at its new address', async () => {
    state.tables.pages = [{ slug: 'about-us', title: 'About us', body: 'Passages from the books I have read.' }];
    expect(await links('passages from the books')).toEqual(['/about-us']);
  });

  it('finds the Contact page by its own text, and by nothing it does not say', async () => {
    state.tables.pages = [{ slug: 'contact', title: 'Contact', body: 'Write to the editor.' }];
    expect(await links('editor')).toEqual(['/contact']);
    expect(await links('mailto')).toEqual([]);
  });
});

describe('site search of pages before and after the informational-pages migration', () => {
  const pages = () => [
    { slug: 'privacy', title: 'Privacy', body: 'Notes on the shared ledger.', position: 3 },
    { slug: 'about', title: 'About', body: 'The ledger begins here.', position: 1 },
    { slug: 'reading-notes', title: 'Reading notes', body: 'A ledger of notes.', position: 2 },
  ];

  it('lists matching pages in the administrator\'s order once the position column exists', async () => {
    state.tables.pages = pages();
    expect(await links('ledger')).toEqual(['/about', '/reading-notes', '/privacy']);
  });

  it('still works before the migration, when there is no position column, in title order', async () => {
    state.missingColumn = 'position';
    state.tables.pages = pages().map(({ slug, title, body }) => ({ slug, title, body }));
    expect(await links('ledger')).toEqual(['/about', '/privacy', '/reading-notes']);
    // The other groups are unaffected.
    expect(await links('analytical')).toEqual(['/authors/ada']);
  });

  it('retries only for an undefined column, and reports any other failure', async () => {
    state.tables.pages = pages();
    state.fail = 'pages';
    await expect(find('ledger')).rejects.toThrow('Site search failed');
  });
});
