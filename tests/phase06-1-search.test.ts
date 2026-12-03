import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { archiveFromRows, readAll, type Rows } from '../src/lib/content-repository';
import { effectiveSort, filterCount, parseSearchQuery, searchHref, searchRecord } from '../src/lib/discovery';

const parse = (search: string) => parseSearchQuery(new URLSearchParams(search));

describe('search addresses', () => {
  it('keeps usable values, including BCE years, and ignores the rest', () => {
    expect(parse('q=%20%22to%20live%22%20&author=thoreau&type=letter&from=-400&to=1854&sort=oldest&page=3'))
      .toEqual({ q: '"to live"', author: 'thoreau', type: 'letter', from: -400, to: 1854, sort: 'oldest', page: 3 });
    const junk = parse('type=novel&from=0&to=10000&sort=popular&page=-2&author=');
    expect([junk.type, junk.from, junk.to, junk.sort, junk.author, junk.page]).toEqual([undefined, undefined, undefined, undefined, undefined, 1]);
    expect(filterCount(junk)).toBe(0);
    expect([...parse(`q=${'é'.repeat(250)}`).q]).toHaveLength(200);
  });

  it('omits defaults and offers relevance only with words', () => {
    expect(effectiveSort(parse('sort=relevance'))).toBe('newest');
    expect(effectiveSort(parse('q=sea'))).toBe('relevance');
    expect(searchHref('/search', searchRecord(parse('q=sea&sort=relevance&author=&page=2')))).toBe('/search?q=sea');
    expect(searchHref('/excerpts', searchRecord(parse('sort=newest')))).toBe('/excerpts');
    expect(searchHref('/excerpts', searchRecord(parse('sort=author&topic=nature')))).toBe('/excerpts?topic=nature&sort=author');
  });
});

describe('complete public loading', () => {
  const source = (size: number, cap: number, count: number | null) => (from: number, to: number) =>
    Promise.resolve({ data: Array.from({ length: Math.max(0, Math.min(to + 1, from + cap, size) - from) }, (_, index) => from + index), error: null, count });

  it('reads past the row limit, even when the server allows fewer rows than asked', async () => {
    for (const [size, cap, count] of [[0, 1000, 0], [1000, 1000, 1000], [2501, 1000, 2501], [1200, 500, 1200], [1200, 500, null]] as const) {
      const rows = await readAll(source(size, cap, count));
      expect(rows).toHaveLength(size);
      expect(new Set(rows).size).toBe(size);
    }
  });

  it('fails instead of returning part of the rows', async () => {
    await expect(readAll((from) => Promise.resolve(from === 0
      ? { data: [1], error: null, count: 2 }
      : { data: null, error: { message: 'timeout' }, count: null }))).rejects.toThrow('timeout');
  });

  it('is used by every public table read', () => {
    for (const file of ['src/lib/content-repository.ts', 'src/lib/discovery.ts']) {
      const reads = readFileSync(file, 'utf8').split('\n').filter((line) => /\.from\('/.test(line));
      expect(reads.length).toBeGreaterThan(0);
      for (const line of reads) expect(line).toMatch(/exact/);
    }
  });
});

describe('attribution', () => {
  const excerpt = (id: string, over: Partial<Rows['excerpts'][number]>): Rows['excerpts'][number] => ({ id, slug: id, title: null, body: 'Text', author_id: null, book_id: null, edition_id: null, source_title: null, context: null, chapter: null, page_reference: null, source_url: null, publish_at: '2026-01-01T00:00:00Z', ...over });
  const archive = archiveFromRows({
    authors: [{ id: 'a1', name: 'First', slug: 'first', birth_year: null, death_year: null, lifespan_label: null }, { id: 'a2', name: 'Second', slug: 'second', birth_year: null, death_year: null, lifespan_label: null }],
    books: [{ id: 'b1', title: 'Work', slug: 'work', work_type: 'book', publication_year: null, date_label: null }],
    bookAuthors: [{ book_id: 'b1', author_id: 'a2', position: 1 }, { book_id: 'b1', author_id: 'a1', position: 0 }],
    excerpts: [excerpt('standalone', { source_title: 'The Gazette' }), excerpt('worked', { book_id: 'b1', source_title: 'Ignored' }), excerpt('bare', {})],
    topics: [], excerptTopics: [], editions: [],
  });

  it('shows a standalone source title without a work link', () => {
    const [standalone, worked, bare] = archive.excerpts;
    expect(archive.getExcerptBook(standalone!)).toMatchObject({ slug: '', title: 'The Gazette' });
    expect(archive.getExcerptBook(worked!).title).toBe('Work');
    expect(archive.getExcerptBook(bare!).title).toBe('Unknown source');
  });

  it('lists a passage under every author of its work', () => {
    expect(archive.getExcerptsByAuthor('second').map((item) => item.slug)).toEqual(['worked']);
    expect(archive.getExcerptAuthor(archive.excerpts[1]!).name).toBe('First');
  });
});
