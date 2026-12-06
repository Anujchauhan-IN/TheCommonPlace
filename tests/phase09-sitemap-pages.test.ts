import type { APIContext } from 'astro';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSitemapRows, sitemapEntries } from '../src/lib/sitemap';

// Row-level security is what hides unpublished and hidden pages: the anonymous client is only ever given rows it may read.
const db = vi.hoisted(() => ({ pages: [] as { slug: string; body: string }[], email: null as string | null, pagesError: null as { code: string } | null, settingsError: false }));
vi.mock('../src/server/supabase', () => ({
  createPublicSupabaseClient: () => ({
    from(table: string) {
      const rows = table === 'pages' ? db.pages : [];
      const query: Record<string, unknown> = {};
      for (const name of ['select', 'order', 'eq', 'range']) query[name] = () => query;
      query.maybeSingle = () => Promise.resolve(table === 'site_settings'
        ? { data: db.settingsError ? null : { contact_email: db.email }, error: db.settingsError ? { code: 'X' } : null }
        : { data: null, error: null });
      query.then = (done: (value: unknown) => unknown) => Promise.resolve(done(table === 'pages' && db.pagesError
        ? { data: null, error: db.pagesError, count: null }
        : { data: rows, error: null, count: rows.length }));
      return query;
    },
  }),
}));

const context = {} as APIContext;
const pagePaths = async () => sitemapEntries(await loadSitemapRows(context)).map((entry) => entry.path);

beforeEach(() => { db.pages = []; db.email = null; db.pagesError = null; db.settingsError = false; });

describe('sitemap pages from the database', () => {
  it('lists the pages the database returns, in its order, and not the image tool or the functional utilities', async () => {
    db.pages = [{ slug: 'privacy', body: '' }, { slug: 'about', body: '' }, { slug: 'reading-notes', body: 'x' }];
    const paths = await pagePaths();
    expect(paths).toEqual(['/privacy', '/about', '/reading-notes']);
    for (const absent of ['/create-image', '/search', '/saved', '/random', '/appearance']) expect(paths).not.toContain(absent);
  });

  it('omits an unpublished, hidden or deleted page, because the database does not return it', async () => {
    db.pages = [{ slug: 'about', body: '' }];
    expect(await pagePaths()).toEqual(['/about']);
    db.pages = [];
    expect(await pagePaths()).toEqual([]);
  });

  it('lists Contact only when it has an address or text, and says nothing else about it', async () => {
    db.pages = [{ slug: 'about', body: '' }, { slug: 'contact', body: '' }];
    expect(await pagePaths()).toEqual(['/about']);
    db.email = 'editor@example.org';
    expect(await pagePaths()).toEqual(['/about', '/contact']);
    db.email = 'not-an-address';
    expect(await pagePaths()).toEqual(['/about']);
    db.email = null;
    db.pages = [{ slug: 'about', body: '' }, { slug: 'contact', body: 'Write to the editor.' }];
    expect(await pagePaths()).toEqual(['/about', '/contact']);
  });

  it('lists a renamed or restored Contact under its own rules, and a renamed one as an ordinary page', async () => {
    db.pages = [{ slug: 'get-in-touch', body: '' }];
    expect(await pagePaths()).toEqual(['/get-in-touch']);
  });

  it('falls back to the three built-in pages only before the migration, and fails on any other error', async () => {
    db.pagesError = { code: '42703' };
    expect(await pagePaths()).toEqual(['/about', '/editorial-policy', '/privacy']);
    db.pagesError = { code: 'XX000' };
    await expect(loadSitemapRows(context)).rejects.toThrow('Public content query failed');
    db.pagesError = null; db.settingsError = true;
    await expect(loadSitemapRows(context)).rejects.toThrow('Public content query failed');
  });
});
