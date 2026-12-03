import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import PlacementPage from '../src/pages/admin/excerpts/[id]/placement.astro';
import { openPage, startHarness, type Harness } from './support';

const { ids } = vi.hoisted(() => ({ ids: { excerpt: '50000000-0000-4000-8000-000000000000', author: '50000000-0000-4000-8000-0000000000aa', other: '50000000-0000-4000-8000-0000000000bb', full: [1, 2, 3, 4, 5, 6].map((n) => `50000000-0000-4000-8000-00000000000${n}`) } }));
vi.mock('../src/server/supabase', () => {
  const query = { select: () => query, eq: () => query, is: () => query, maybeSingle: () => Promise.resolve({ data: { title: 'unbroken'.repeat(14), body: 'Body', slug: 'chosen' }, error: null }) };
  return { createRequestSupabaseClient: () => ({ from: () => query }), createPublicSupabaseClient: () => null };
});
vi.mock('../src/lib/content-repository', () => {
  const authors = [{ id: ids.author, slug: 'writer', name: 'A Writer' }, { id: ids.other, slug: 'other', name: 'Another Writer' }];
  const excerpts = [ids.excerpt, ...ids.full].map((id) => ({ id, slug: id, title: `Passage ${id.slice(-1)}`, body: 'Body', authorSlug: 'writer', bookSlug: '', topicSlugs: [], publishedOrder: 1 }));
  return { loadPublicArchive: () => Promise.resolve({
    getExcerptById: (id: string) => excerpts.find((item) => item.id === id), getAuthor: (slug: string) => authors.find((item) => item.slug === slug),
    getBook: () => undefined, getAuthorById: (id: string) => authors.find((item) => item.id === id), getBookById: () => undefined,
  }) };
});
vi.mock('../src/server/homepage-editor', async (original) => {
  const actual = await original<typeof import('../src/server/homepage-editor')>();
  return { ...actual, loadSavedHomepage: () => Promise.resolve({ retiredIds: [], sections: actual.HOMEPAGE_KEYS.map((key) => ({
    key, id: key, heading: `Section ${key}`, itemCount: 10, revision: 7, enabled: true,
    entityId: key === 'author' ? ids.other : null, excerptIds: key === 'featured' ? ids.full : [],
  })) }) };
});

const PATH = '/admin/excerpts/placement';
const locals = { showAdministration: true, administratorId: ids.author } as App.Locals;
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  harness = await startHarness({ [PATH]: await container.renderToString(PlacementPage, { partial: false, locals, params: { id: ids.excerpt }, request: new Request(`http://harness/admin/excerpts/${ids.excerpt}/placement`) }) });
});
afterAll(async () => { await harness?.close(); });

const narrow = { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true };

describe('homepage placement page', () => {
  it('requires the replacement choice, then confirmation, before submitting', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, PATH, narrow);
    // The harness serves the page at its own path, so the form is pointed back at it.
    await page.evaluate("for (const form of document.querySelectorAll('[data-placement-form]')) form.setAttribute('action', location.pathname)");
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    const place = page.getByRole('button', { name: 'Place in Section featured' });
    const dialog = page.locator('dialog.confirm-dialog[open]');
    await place.tap();
    expect(await dialog.count(), 'nothing is asked or sent without a choice').toBe(0);
    await page.locator(`input[name="replace_id"][value="${ids.full[2]}"]`).check();
    await place.tap();
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    await place.tap();
    await submit(() => dialog.locator('[data-confirm]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ key: 'featured', action: 'place', replace_id: ids.full[2], confirmed: 'yes', revision_recent: '7' });
    expect(errors).toEqual([]);
    await close();
  });

  it('names the spotlight it would replace and offers no section it cannot fill', async () => {
    const { page, close } = await openPage(harness, PATH, narrow);
    expect(await page.locator('#section-author').innerText()).toContain('Replace Another Writer');
    expect(await page.locator('input[name="replace_spotlight"]').getAttribute('required')).not.toBeNull();
    expect(await page.locator('#section-bookshelf form').count()).toBe(0);
    await close();
  });
});
