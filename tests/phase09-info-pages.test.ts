import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../database.types';
import { BUILT_IN_PAGES, builtInTitle, infoMeta, isIndexablePage, isPageSlug, isReservedPageSlug, loadInfoPage, loadUtilityPages, pageHeading, RESERVED_PAGE_SLUGS, slugProblem } from '../src/lib/info-pages';
import { DEFAULT_SETTINGS } from '../src/lib/site-settings';
import { createPage, deletePage, isPageState, movePage, pageProblems, savePage, setPageState, valuesFromForm, type AdminPage, type PageValues } from '../src/server/info-pages-admin';

// What the anonymous client answers for the `pages` table; row-level security does the filtering in the database.
const database = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] | null, error: null as { code: string } | null, throws: false, noClient: false }));
vi.mock('../src/server/supabase', () => ({
  createPublicSupabaseClient: () => {
    if (database.noClient) return null;
    const answer = () => { if (database.throws) throw new Error('offline'); return { data: database.rows, error: database.error }; };
    const query: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'neq', 'order']) query[name] = () => query;
    query.maybeSingle = () => { const result = answer(); return Promise.resolve({ data: result.data?.[0] ?? null, error: result.error }); };
    query.then = (resolve: (value: unknown) => unknown) => resolve(answer());
    return { from: () => query };
  },
}));

const context = () => ({ locals: {} }) as never;
const migration = readFileSync(new URL('../supabase/migrations/20261206100110_informational_pages.sql', import.meta.url), 'utf8');

describe('addresses', () => {
  it('reserve exactly the names the database reserves', () => {
    const listed = /array\[([^\]]*)\]/.exec(migration.slice(migration.indexOf('reserved_page_slug')))?.[1] ?? '';
    const inDatabase = [...listed.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect([...RESERVED_PAGE_SLUGS].sort()).toEqual([...inDatabase].sort());
  });

  it('reserve the functional utilities, the main navigation and the website\'s own routes, and none of the four seeded pages', () => {
    for (const name of ['search', 'saved', 'my-commonplace', 'random', 'appearance', 'create-image', 'excerpts', 'authors', 'books', 'topics', 'admin', 'api', 'sitemap', 'robots']) expect(isReservedPageSlug(name), name).toBe(true);
    expect(isReservedPageSlug('reading-notes')).toBe(false);
    // The four seeded pages are ordinary pages: their names are not reserved.
    for (const name of ['about', 'editorial-policy', 'privacy', 'contact']) expect(isReservedPageSlug(name), name).toBe(false);
    for (const name of ['search', 'my-commonplace', 'random', 'appearance', 'saved']) expect(slugProblem(name), name).toMatch(/used by the website/);
  });

  it('accept lowercase words with single hyphens, 2 to 60 long, and nothing else', () => {
    for (const good of ['ab', 'reading-notes', 'a1-b2-c3']) expect(isPageSlug(good), good).toBe(true);
    for (const bad of ['a', '', 'Upper', 'with space', 'double--hyphen', '-lead', 'trail-', 'a/b', '../x', 'dot.dot', 'é', 'x'.repeat(61)]) expect(isPageSlug(bad), bad).toBe(false);
    expect(slugProblem('search')).toMatch(/used by the website/);
    expect(slugProblem('Bad Slug')).toMatch(/lowercase/);
    expect(slugProblem('reading-notes')).toBeNull();
  });
});

const values: PageValues = { slug: 'reading-notes', title: 'Reading notes', body: 'Text', seo_title: '', seo_description: '' };
const page: AdminPage = { id: 'p1', slug: 'reading-notes', title: 'Reading notes', body: 'Text', seoTitle: '', seoDescription: '', published: true, hidden: false, position: 5, revision: 3 };

describe('page fields', () => {
  it('are validated with the database limits before anything is written', () => {
    expect(pageProblems(values, true)).toEqual([]);
    expect(pageProblems({ ...values, title: '   ' }, true)).toContain('Enter a title.');
    expect(pageProblems({ ...values, title: 'x'.repeat(201) }, true)).toHaveLength(1);
    expect(pageProblems({ ...values, body: 'x'.repeat(20001) }, true)).toHaveLength(1);
    expect(pageProblems({ ...values, seo_title: 'x'.repeat(201) }, true)).toHaveLength(1);
    expect(pageProblems({ ...values, seo_description: 'x'.repeat(501) }, true)).toHaveLength(1);
    expect(pageProblems({ ...values, slug: 'search' }, true)[0]).toMatch(/used by the website/);
    expect(pageProblems({ ...values, slug: 'privacy' }, true)).toEqual([]);
  });

  it('are read from a form with spacing tidied and the address lowercased', () => {
    const form = new FormData();
    form.set('slug', '  Reading-Notes '); form.set('title', 'Reading\n   notes'); form.set('body', 'One\r\n\r\nTwo '); form.set('seo_title', ' T '); form.set('seo_description', '');
    expect(valuesFromForm(form)).toEqual({ slug: 'reading-notes', title: 'Reading notes', body: 'One\n\nTwo', seo_title: 'T', seo_description: '' });
  });
});

type Call = [string, ...unknown[]];
/** A client that records each call and answers writes with the given rows or error. */
function fake(rows: unknown[], error: { code: string } | null = null, rpcError: { code: string } | null = null) {
  const calls: Call[] = [];
  const chain = () => { const link = { eq: (...args: unknown[]) => { calls.push(['eq', ...args]); return link; }, select: () => Promise.resolve({ data: rows, error }) }; return link; };
  const client = {
    from: (table: string) => ({
      insert: (entry: unknown) => { calls.push(['insert', table, entry]); return Promise.resolve({ error: table === 'pages' ? error : null }); },
      update: (change: unknown) => { calls.push(['update', table, change]); return chain(); },
      delete: () => { calls.push(['delete', table]); return chain(); },
    }),
    rpc: (name: string, args: unknown) => { calls.push(['rpc', name, args]); return Promise.resolve({ error: rpcError }); },
  };
  return { client: client as unknown as SupabaseClient<Database>, calls };
}

describe('administrator operations', () => {
  it('create a page unpublished, with blank search fields stored as nothing, and record it', async () => {
    const { client, calls } = fake([]);
    expect(await createPage(client, 'admin', values)).toEqual({ ok: true, audited: true, slug: 'reading-notes' });
    expect(calls[0]).toEqual(['insert', 'pages', { slug: 'reading-notes', title: 'Reading notes', body: 'Text', seo_title: null, seo_description: null, published: false }]);
    expect(calls[1]?.[2]).toMatchObject({ actor_id: 'admin', action: 'page.created', entity_type: 'page' });
  });

  it('refuse bad values and report the database\'s refusals without writing further', async () => {
    const untouched = fake([]);
    expect(await createPage(untouched.client, 'admin', { ...values, slug: 'search' })).toMatchObject({ ok: false, message: expect.stringContaining('Nothing was changed') as unknown });
    expect(untouched.calls).toEqual([]);
    const duplicate = fake([], { code: '23505' });
    expect(await createPage(duplicate.client, 'admin', values)).toMatchObject({ ok: false, message: expect.stringContaining('already uses that address') as unknown });
    expect(duplicate.calls).toHaveLength(1);
    expect(await createPage(fake([], { code: '42501' }).client, 'admin', values)).toMatchObject({ ok: false, message: expect.stringContaining('no longer authorized') as unknown });
  });

  it('save only at the revision the form showed, and say so when it was changed elsewhere', async () => {
    const { client, calls } = fake([{ slug: 'reading-notes' }]);
    expect(await savePage(client, 'admin', page, 3, { ...values, title: 'New', seo_title: 'S' })).toEqual({ ok: true, audited: true, slug: 'reading-notes' });
    expect(calls.slice(0, 3)).toEqual([['update', 'pages', { slug: 'reading-notes', title: 'New', body: 'Text', seo_title: 'S', seo_description: null }], ['eq', 'id', 'p1'], ['eq', 'revision', 3]]);
    expect(await savePage(fake([]).client, 'admin', page, 2, values)).toMatchObject({ ok: false, stale: true, message: expect.stringContaining('changed elsewhere') as unknown });
  });

  it('change publication and visibility one field at a time, at a revision, and record each', async () => {
    for (const [state, patch, action] of [['publish', { published: true }, 'page.published'], ['unpublish', { published: false }, 'page.unpublished'], ['hide', { hidden: true }, 'page.hidden'], ['restore', { hidden: false }, 'page.restored']] as const) {
      const { client, calls } = fake([{ slug: 'reading-notes' }]);
      expect(await setPageState(client, 'admin', page, 3, state)).toMatchObject({ ok: true });
      expect(calls[0]).toEqual(['update', 'pages', patch]);
      expect(calls).toContainEqual(['eq', 'revision', 3]);
      expect(calls.at(-1)?.[2]).toMatchObject({ action });
    }
    expect(await setPageState(fake([]).client, 'admin', page, 1, 'hide')).toMatchObject({ ok: false, stale: true });
    expect(isPageState('delete')).toBe(false);
    expect(isPageState('hide')).toBe(true);
  });

  it('delete at a revision', async () => {
    const { client, calls } = fake([{ slug: 'reading-notes' }]);
    expect(await deletePage(client, 'admin', page, 3)).toMatchObject({ ok: true });
    expect(calls.slice(0, 3)).toEqual([['delete', 'pages'], ['eq', 'id', 'p1'], ['eq', 'revision', 3]]);
    expect(await deletePage(fake([]).client, 'admin', page, 9)).toMatchObject({ ok: false, stale: true });
  });

  it('move a page through the database function only', async () => {
    const { client, calls } = fake([]);
    expect(await movePage(client, 'reading-notes', 'up')).toMatchObject({ ok: true });
    expect(calls).toEqual([['rpc', 'admin_move_info_page', { p_slug: 'reading-notes', p_direction: 'up' }]]);
    expect(await movePage(fake([], null, { code: '42501' }).client, 'x', 'down')).toMatchObject({ ok: false });
    expect(await movePage(fake([], null, { code: 'PGRST202' }).client, 'x', 'down')).toMatchObject({ message: expect.stringContaining('migration') as unknown });
  });
});

describe('what visitors read', () => {
  it('lists the pages the database lets them see, in its order, and never the contact page', async () => {
    database.rows = [{ slug: 'about', title: ' About ' }, { slug: 'reading-notes', title: 'Reading notes' }]; database.error = null; database.throws = false; database.noClient = false;
    expect(await loadUtilityPages(context())).toEqual([{ slug: 'about', title: 'About' }, { slug: 'reading-notes', title: 'Reading notes' }]);
    database.rows = [];
    expect(await loadUtilityPages(context())).toEqual([]);
  });

  it('fall back to the three built-in pages when the list cannot be read, as before the migration', async () => {
    database.rows = null; database.error = { code: '42703' };
    expect(await loadUtilityPages(context())).toEqual([...BUILT_IN_PAGES]);
    database.error = null; database.throws = true;
    expect(await loadUtilityPages(context())).toEqual([...BUILT_IN_PAGES]);
    database.throws = false; database.noClient = true;
    expect(await loadUtilityPages(context())).toEqual([...BUILT_IN_PAGES]);
  });

  it('read each list once per request', async () => {
    database.noClient = false; database.rows = [{ slug: 'about', title: 'About' }];
    const shared = { locals: {} } as never;
    expect(await loadUtilityPages(shared)).toBe(await loadUtilityPages(shared));
  });

  it('treat a page the database does not return as missing, and an unreadable database as unavailable', async () => {
    database.noClient = false; database.error = null; database.throws = false;
    database.rows = [{ slug: 'about', title: ' About ', body: ' Text ', seo_title: ' ', seo_description: 'Described' }];
    expect(await loadInfoPage(context(), 'about')).toEqual({ status: 'ready', page: { slug: 'about', title: 'About', body: 'Text', seoTitle: null, seoDescription: 'Described' } });
    database.rows = [];
    expect(await loadInfoPage(context(), 'unpublished-or-hidden')).toEqual({ status: 'missing' });
    database.rows = null; database.error = { code: 'XX000' };
    expect(await loadInfoPage(context(), 'about')).toEqual({ status: 'unavailable' });
    database.noClient = true;
    expect(await loadInfoPage(context(), 'about')).toEqual({ status: 'unavailable' });
  });

  it('use the saved search title and description, else the title and the start of the text', () => {
    const record = { slug: 'reading-notes', title: 'Reading notes', body: 'First words of the page.', seoTitle: null, seoDescription: null };
    expect(infoMeta(record, 'reading-notes', 'x', DEFAULT_SETTINGS)).toEqual({ title: 'Reading notes — The Commonplace', description: 'First words of the page.' });
    expect(infoMeta({ ...record, seoTitle: 'Custom', seoDescription: 'Custom description' }, 'reading-notes', 'x', DEFAULT_SETTINGS)).toEqual({ title: 'Custom', description: 'Custom description' });
    expect(infoMeta(null, 'about', 'About', DEFAULT_SETTINGS).title).toBe('About — The Commonplace');
  });

  it('keep the built-in heading for About until its title is changed', () => {
    expect(pageHeading({ slug: 'about', title: 'About' }, 'The Commonplace')).toBe('About The Commonplace');
    expect(pageHeading({ slug: 'about', title: 'About this place' }, 'The Commonplace')).toBe('About this place');
    expect(pageHeading({ slug: 'privacy', title: 'Privacy' }, 'The Commonplace')).toBe('Privacy');
  });
});

describe('the database migration', () => {
  it('limits public reads to published, visible pages and leaves administrators their own policy', () => {
    expect(migration).toContain('drop policy pages_public_read on public.pages;');
    expect(migration).toContain('using (published and not hidden)');
    expect(migration).not.toMatch(/drop policy pages_admin_all/);
    expect(migration).not.toMatch(/disable row level security/i);
  });

  it('protects the address rules and the move function in the database, and special-cases no seeded page', () => {
    for (const part of ['pages_slug_format', 'pages_slug_reserved', 'check (not private.reserved_page_slug(slug::text))', 'revoke all on function public.admin_move_info_page(text, text) from public, anon', 'private.is_admin_authorized()', 'security invoker']) expect(migration, part).toContain(part);
    // No column, trigger rule or message singles out the four seeded pages.
    expect(migration).not.toMatch(/protected/i);
    expect(migration).not.toMatch(/cannot be deleted|cannot be changed|cannot be unpublished/);
    expect(migration).not.toMatch(/slug::text\s*(=|<>|in)\s*\(?'(about|contact|privacy|editorial-policy)'/);
    const reserved = /array\[([^\]]*)\]/.exec(migration.slice(migration.indexOf('reserved_page_slug')))?.[1] ?? '';
    for (const name of ['about', 'editorial-policy', 'privacy', 'contact']) expect(reserved).not.toContain(`'${name}'`);
  });

  it('fails fast instead of queueing page reads: a transaction-local lock timeout right after begin', () => {
    const statements = migration.split('\n').filter((line) => line.trim() && !line.trim().startsWith('--'));
    expect(statements.slice(0, 2)).toEqual(['begin;', "set local lock_timeout = '5s';"]);
    // Only the local form is used: a plain set or an alter role would outlive the transaction.
    expect(migration.match(/lock_timeout/g)).toHaveLength(1);
    expect(migration).not.toMatch(/alter (role|database|system)/i);
    expect(migration.indexOf("set local lock_timeout")).toBeLessThan(migration.indexOf('alter table'));
  });

  it('is prepared as a new file after the latest applied migration and tracked', () => {
    expect(migration).toContain("values ('20261206100110'");
    expect(migration.trim().startsWith('-- Informational pages')).toBe(true);
  });
});

// The four seeded pages are ordinary pages: every operation behaves exactly as it does for a page an administrator added.
const SEEDED = [
  { slug: 'about', title: 'About' },
  { slug: 'editorial-policy', title: 'Editorial policy' },
  { slug: 'privacy', title: 'Privacy' },
  { slug: 'contact', title: 'Contact' },
] as const;

describe.each(SEEDED)('the seeded page $slug', ({ slug, title }) => {
  const seeded: AdminPage = { id: `id-${slug}`, slug, title, body: '', seoTitle: '', seoDescription: '', published: true, hidden: false, position: 1, revision: 4 };

  it('has its title, address, text and search details edited like any page', async () => {
    const { client, calls } = fake([{ slug }]);
    const edited = { slug, title: `${title}, edited`, body: 'New text', seo_title: 'Search title', seo_description: 'Search description' };
    expect(await savePage(client, 'admin', seeded, 4, edited)).toEqual({ ok: true, audited: true, slug });
    expect(calls[0]).toEqual(['update', 'pages', { slug, title: `${title}, edited`, body: 'New text', seo_title: 'Search title', seo_description: 'Search description' }]);
    expect(calls).toContainEqual(['eq', 'revision', 4]);
  });

  it('can be renamed, and the new address is checked like any other', async () => {
    const renamed = fake([{ slug: 'new-address' }]);
    expect(await savePage(renamed.client, 'admin', seeded, 4, { slug: 'new-address', title, body: '', seo_title: '', seo_description: '' })).toEqual({ ok: true, audited: true, slug: 'new-address' });
    expect(renamed.calls[0]?.[2]).toMatchObject({ slug: 'new-address' });
    expect(renamed.calls.at(-1)?.[2]).toMatchObject({ action: 'page.saved', metadata: { slug: 'new-address', former: slug } });
    const reserved = fake([{ slug: 'search' }]);
    expect(await savePage(reserved.client, 'admin', seeded, 4, { slug: 'search', title, body: '', seo_title: '', seo_description: '' })).toMatchObject({ ok: false });
    expect(reserved.calls).toEqual([]);
  });

  it('can be unpublished, published, hidden and restored', async () => {
    for (const [state, patch] of [['unpublish', { published: false }], ['publish', { published: true }], ['hide', { hidden: true }], ['restore', { hidden: false }]] as const) {
      const { client, calls } = fake([{ slug }]);
      expect(await setPageState(client, 'admin', seeded, 4, state)).toMatchObject({ ok: true });
      expect(calls[0]).toEqual(['update', 'pages', patch]);
    }
  });

  it('can be moved and deleted', async () => {
    const moved = fake([]);
    expect(await movePage(moved.client, slug, 'down')).toMatchObject({ ok: true });
    expect(moved.calls).toEqual([['rpc', 'admin_move_info_page', { p_slug: slug, p_direction: 'down' }]]);
    const removed = fake([{ slug }]);
    expect(await deletePage(removed.client, 'admin', seeded, 4)).toEqual({ ok: true, audited: true, slug });
    expect(removed.calls.slice(0, 3)).toEqual([['delete', 'pages'], ['eq', 'id', `id-${slug}`], ['eq', 'revision', 4]]);
    expect(removed.calls.at(-1)?.[2]).toMatchObject({ action: 'page.deleted' });
  });

  it('is in the Utilities list while it is public, and gone from it when it is not', async () => {
    database.noClient = false; database.error = null; database.throws = false;
    database.rows = SEEDED.map((page) => ({ slug: page.slug, title: page.title }));
    expect((await loadUtilityPages(context())).map((page) => page.slug)).toContain(slug);
    // The database answers with the rows row-level security allows: an unpublished, hidden or deleted page is absent.
    database.rows = SEEDED.filter((page) => page.slug !== slug).map((page) => ({ slug: page.slug, title: page.title }));
    expect((await loadUtilityPages(context())).map((page) => page.slug)).not.toContain(slug);
  });

  it('is reachable at its address only while the database returns it', async () => {
    database.noClient = false; database.error = null; database.throws = false;
    database.rows = [{ slug, title, body: 'Text', seo_title: null, seo_description: null }];
    expect(await loadInfoPage(context(), slug)).toMatchObject({ status: 'ready' });
    database.rows = [];
    expect(await loadInfoPage(context(), slug)).toEqual({ status: 'missing' });
  });

  it('has a built-in title only until its row is read', () => {
    expect(builtInTitle(slug)).toBe(title);
  });
});

describe('the Contact page', () => {
  it('is indexed according to its content, not its publication: an address or text is needed', () => {
    expect(isIndexablePage('contact', '', null)).toBe(false);
    expect(isIndexablePage('contact', '   ', null)).toBe(false);
    expect(isIndexablePage('contact', '', 'editor@example.org')).toBe(true);
    expect(isIndexablePage('contact', 'Write to the editor.', null)).toBe(true);
    for (const other of ['about', 'privacy', 'editorial-policy', 'reading-notes']) expect(isIndexablePage(other, '', null), other).toBe(true);
  });

  it('is listed in Utilities from the database alone: no contact address is consulted', async () => {
    // From the database: no email is involved at all.
    database.noClient = false; database.error = null; database.throws = false;
    database.rows = [{ slug: 'about', title: 'About' }, { slug: 'contact', title: 'Contact' }];
    expect((await loadUtilityPages(context())).map((page) => page.slug)).toEqual(['about', 'contact']);
  });
});

describe('administrator settings when a seeded page was renamed or deleted', () => {
  it('load without the missing page instead of failing', async () => {
    const { loadAdminSettings } = await import('../src/server/site-settings-admin');
    const answer = (data: unknown) => ({ select: () => ({ eq: () => ({ single: () => Promise.resolve({ data, error: null }) }), then: (done: (value: unknown) => unknown) => Promise.resolve(done({ data: [{ slug: 'about', body: 'B', revision: 2 }], error: null })) }) });
    const client = { from: (table: string) => table === 'site_settings' ? answer({ brand: 'B', description: '', footer_text: '', contact_email: null, revision: 1 }) : answer(null) };
    const loaded = await loadAdminSettings(client as unknown as SupabaseClient<Database>);
    expect(Object.keys(loaded.pages)).toEqual(['about']);
    expect(loaded.pages.about).toEqual({ body: 'B', revision: 2 });
  });
});
