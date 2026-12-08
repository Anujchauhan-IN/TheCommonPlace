/* eslint-disable @typescript-eslint/ban-ts-comment, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- the fixture is a plain Node module without type declarations. */
// @ts-nocheck
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, migration, migrationFiles, row, target } from './fixtures/restore-engine.mjs';

// Migration 20261209100110 applied to a real PostgreSQL 17 engine holding made-up content. This is not Supabase.
const FILE = '20261209100110_direct_excerpt_attribution.sql';
const SESSION = '10000000-0000-4000-8000-0000000000aa';
const id = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Authors: 1 and 2 wrote the work, 3 did not, 4 is recycled. Work: 10.
const [ALPHA, BETA, GAMMA, GONE, WORK] = [id(1), id(2), id(3), id(4), id(10)];
// Passages: own author; no author in the work; an author differing from the work's; standalone; recycled author; draft; scheduled.
const [OWN, NOBODY, OTHER, ALONE, FORMER, DRAFT, LATER] = [id(21), id(22), id(23), id(24), id(25), id(26), id(27)];
let db;

const as = async (role: 'anon' | 'authenticated' | 'postgres') => {
  await db.exec('reset role');
  if (role !== 'postgres') await db.exec(`set role ${role}`);
};
async function rpc(role, sql: string) {
  await as(role);
  try { return (await db.query(`select ${sql} result`)).rows[0].result; } finally { await as('postgres'); }
}
const excerpts = async (args: string) => (await rpc('anon', `public.search_excerpts(${args})`)).ids;
const directory = async (kind: string, q: string) => (await rpc('anon', `public.search_directory('${kind}', '${q}')`)).items.map((item) => [item.id, item.count]);

async function homepage(author: string | null, authorIds: string[], bookshelf: { entity: string | null; ids: string[] } | null = null) {
  const saved = (await db.query(`select s.section_key key, s.revision::int revision, s.enabled,
    (select coalesce(author_id, book_id) from public.homepage_selections h where h.section_id = s.id and h.excerpt_id is null limit 1) entity_id,
    (select coalesce(jsonb_agg(excerpt_id order by position), '[]') from public.homepage_selections h where h.section_id = s.id and excerpt_id is not null) excerpt_ids
    from public.homepage_sections s where s.section_key in ('featured','long-reading','author','bookshelf','recent') order by s.position`)).rows;
  return saved.map((section) => section.key === 'author' ? { ...section, entity_id: author, excerpt_ids: authorIds }
    : section.key === 'bookshelf' && bookshelf ? { ...section, entity_id: bookshelf.entity, excerpt_ids: bookshelf.ids } : section);
}
async function save(...args: Parameters<typeof homepage>): Promise<string> {
  const payload = JSON.stringify(await homepage(...args));
  try { await rpc('authenticated', `public.admin_save_homepage('${payload}'::jsonb)`); return 'saved'; } catch (error) { return `${error.code} ${error.detail ?? ''}`.trim(); }
}
const placed = async () => (await db.query("select h.excerpt_id from public.homepage_selections h join public.homepage_sections s on s.id = h.section_id where s.section_key = 'author' and h.excerpt_id is not null order by h.position")).rows.map((item) => item.excerpt_id);
const functions = async () => (await db.query(`select p.oid::regprocedure::text name, p.prosecdef definer, p.proconfig::text config, p.proacl::text acl, pg_get_userbyid(p.proowner) owner, p.provolatile volatility
  from pg_proc p where p.proname in ('refresh_excerpt_search','search_excerpts','search_directory','admin_save_homepage') order by 1`)).rows;
const applied = async () => (await row(db, "select count(*)::int n from private.schema_migrations where version = '20261209100110'")).n;
async function apply(): Promise<string> {
  try { await db.exec(migration(FILE)); return 'applied'; } catch (error) { await db.exec('rollback'); return error.message; }
}
const bookResults = async () => ({
  byCoauthor: await directory('books', 'Beta'), byTitle: await directory('books', 'Zzwork'), all: await directory('books', ''),
  filtered: await excerpts(`p_book => 'work'`), links: (await row(db, 'select count(*)::int n from public.book_authors')).n,
});

let before; let signatures;
beforeAll(async () => {
  db = await target();
  for (const file of migrationFiles()) if (file < FILE) await db.exec(migration(file));
  const passage = (key: string, slug: string, author: string | null, book: string | null, status = 'published', when = "now() - interval '1 hour'", source: string | null = null) =>
    `('${key}', '${slug}', '${slug} text', ${author ? `'${author}'` : 'null'}, ${book ? `'${book}'` : 'null'}, ${source ? `'${source}'` : 'null'}, '${status}', ${when})`;
  await db.exec(`
    insert into auth.users values ('${ADMIN}', 'admin@example.test', 'x');
    insert into public.admin_users (user_id) values ('${ADMIN}');
    insert into public.admin_sessions (user_id, session_id, expires_at) values ('${ADMIN}', '${SESSION}', now() + interval '1 hour');
    insert into public.authors (id, slug, name) values ('${ALPHA}', 'alpha', 'Alpha'), ('${BETA}', 'beta', 'Beta'), ('${GAMMA}', 'gamma', 'Gamma'), ('${GONE}', 'gone', 'Departed');
    insert into public.books (id, slug, title) values ('${WORK}', 'work', 'Zzwork');
    insert into public.book_authors (book_id, author_id, position) values ('${WORK}', '${ALPHA}', 0), ('${WORK}', '${BETA}', 1);
    insert into public.excerpts (id, slug, body, author_id, book_id, source_title, status, publish_at) values
      ${passage(OWN, 'own', ALPHA, WORK)}, ${passage(NOBODY, 'nobody', null, WORK)}, ${passage(OTHER, 'other', GAMMA, WORK)},
      ${passage(ALONE, 'alone', GAMMA, null, 'published', "now() - interval '1 hour'", 'Zzpamphlet')}, ${passage(FORMER, 'former', GONE, null)},
      ${passage(DRAFT, 'draft', ALPHA, WORK, 'draft', 'null')}, ${passage(LATER, 'later', null, WORK, 'scheduled', "now() + interval '1 day'")};
    update public.authors set deleted_at = now() where id = '${GONE}';`);
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub: ADMIN, role: 'authenticated', aal: 'aal2', session_id: SESSION })}', false)`);
  // Under the old rule the work's co-author may take the spotlight with a passage naming nobody.
  expect(await save(BETA, [NOBODY])).toBe('saved');
  expect(await excerpts(`p_author => 'beta'`)).toEqual([NOBODY]);
  before = await bookResults(); signatures = await functions();
}, 300_000);
afterAll(async () => { await db?.close(); });

describe('applying the migration', () => {
  it('is refused, naming the passage, while the spotlight holds one that does not name its author, and changes nothing', async () => {
    expect(await apply()).toBe(`author spotlight holds passage(s) not naming its author: ${NOBODY}; nothing was changed`);
    expect(await applied()).toBe(0);
    expect(await placed()).toEqual([NOBODY]);
    expect(await excerpts(`p_author => 'beta'`)).toEqual([NOBODY]);
  });

  it('applies once that passage is removed, keeping signatures, security, search paths and grants', async () => {
    expect(await save(BETA, [])).toBe('saved');
    expect(await apply()).toBe('applied');
    expect(await applied()).toBe(1);
    expect(await functions()).toEqual(signatures);
  });
});

describe('attribution afterwards', () => {
  it('filters and sorts by the passage\'s own author only', async () => {
    expect(await excerpts(`p_author => 'alpha'`)).toEqual([OWN]);
    expect(await excerpts(`p_author => 'beta'`)).toEqual([]);
    expect((await excerpts(`p_author => 'gamma'`)).sort()).toEqual([OTHER, ALONE].sort());
    expect(await excerpts(`p_author => 'gone'`)).toEqual([]);
    const sorted = await excerpts(`p_sort => 'author'`);
    expect(sorted.slice(0, 1)).toEqual([OWN]);
    expect(sorted.slice(1, 3).sort()).toEqual([OTHER, ALONE].sort());
    expect(sorted.slice(3).sort()).toEqual([NOBODY, FORMER].sort());
  });

  it('counts only passages naming the author in the author directory', async () => {
    expect(await directory('authors', '')).toEqual([[ALPHA, 1], [GAMMA, 2]]);
  });

  it('rebuilds the search index without borrowed or recycled names', async () => {
    const names = Object.fromEntries((await db.query('select excerpt_id, names from public.excerpt_search')).rows.map((item) => [item.excerpt_id, item.names.split('\n').filter(Boolean)]));
    expect(names).toEqual({ [OWN]: ['zzwork', 'alpha'], [NOBODY]: ['zzwork'], [OTHER]: ['zzwork', 'gamma'], [ALONE]: ['zzpamphlet', 'gamma'], [FORMER]: [], [LATER]: ['zzwork'] });
    expect(await excerpts(`p_q => 'Beta'`)).toEqual([]);
    expect(await excerpts(`p_q => 'Departed'`)).toEqual([]);
    expect(await excerpts(`p_q => 'Alpha'`)).toEqual([OWN]);
    expect(await excerpts(`p_q => 'Zzpamphlet'`)).toEqual([ALONE]);
    expect((await excerpts(`p_q => 'Zzwork'`)).sort()).toEqual([OWN, NOBODY, OTHER].sort());
  });

  it('leaves book directory, book search and book authorship as they were', async () => {
    expect(await bookResults()).toEqual(before);
    expect(before.byCoauthor).toEqual([[WORK, 3]]);
  });
});

describe('the author spotlight', () => {
  it('refuses a work author, and passages that do not name the chosen author', async () => {
    expect(await save(BETA, [NOBODY])).toBe(`23514 ${NOBODY}`);
    expect(await save(ALPHA, [NOBODY])).toBe(`23514 ${NOBODY}`);
    expect(await save(ALPHA, [OTHER])).toBe(`23514 ${OTHER}`);
    expect(await save(ALPHA, [])).toBe('saved');
    expect(await save(id(2), [])).toBe(`23514 ${BETA}`);
  });

  it('keeps a valid saved placement, also after it stops being public', async () => {
    expect(await save(ALPHA, [OWN])).toBe('saved');
    expect(await save(ALPHA, [OWN])).toBe('saved');
    await db.exec(`update public.excerpts set status = 'unpublished' where id = '${OWN}'`);
    expect(await save(ALPHA, [OWN])).toBe('saved');
    await db.exec(`update public.excerpts set status = 'published' where id = '${OWN}'`);
  });

  it('refuses a saved placement that no longer names the author, until it is removed', async () => {
    for (const author of [null, GAMMA]) {
      await db.exec(`update public.excerpts set author_id = '${ALPHA}' where id = '${OWN}'`);
      expect(await save(ALPHA, [OWN])).toBe('saved');
      await db.exec(`update public.excerpts set author_id = ${author ? `'${author}'` : 'null'} where id = '${OWN}'`);
      expect(await save(ALPHA, [OWN])).toBe(`23514 ${OWN}`);
      expect(await placed()).toEqual([OWN]);
      expect(await save(ALPHA, [])).toBe('saved');
    }
  });

  it('leaves bookshelf validation as before', async () => {
    expect(await save(null, [], { entity: WORK, ids: [NOBODY, OTHER] })).toBe('saved');
    expect(await save(null, [], { entity: WORK, ids: [NOBODY, OTHER] })).toBe('saved');
    expect(await save(null, [], { entity: WORK, ids: [ALONE] })).toBe(`23514 ${ALONE}`);
  });
});

describe('the manual verification scripts', () => {
  it.each(['direct_attribution', 'phase05_1', 'phase06_1'])('%s passes on the migrated engine and leaves nothing behind', async (name) => {
    await db.exec("select set_config('request.jwt.claims', '', false)");
    const script = readFileSync(`supabase/tests/${name}.sql`, 'utf8').replace('REPLACE_WITH_EXISTING_ADMIN_USER_UUID', ADMIN);
    try {
      const results = await db.exec(script);
      expect(Object.values(results.at(-1).rows[0])).toEqual([0]);
    } catch (error) {
      await db.exec('rollback');
      throw error;
    }
  }, 120_000);
});
