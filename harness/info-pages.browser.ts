import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import PageManager from '../src/pages/admin/pages.astro';
import PublicPage from '../src/pages/[slug].astro';
import { openPage, startHarness, type Harness } from './support';

// A page an administrator added, shown to visitors with the Utilities menu built from the database, and the manager.
const database = vi.hoisted(() => ({
  public: [
    { id: 'a', slug: 'about', title: 'About', body: 'About text', seo_title: null, seo_description: null },
    { id: 'n', slug: 'reading-notes', title: 'Reading notes', body: 'How I keep notes.\n\nSecond paragraph.', seo_title: 'Notes — The Commonplace', seo_description: 'About my notes.' },
    { id: 'p', slug: 'privacy', title: 'Privacy', body: 'Privacy text', seo_title: null, seo_description: null },
  ] as Record<string, unknown>[],
  admin: [
    { id: 'a', slug: 'about', title: 'About', body: '', seoTitle: '', seoDescription: '', published: true, hidden: false, position: 1, revision: 4 },
    { id: 'n', slug: 'reading-notes', title: 'Reading notes', body: 'x', seoTitle: '', seoDescription: '', published: false, hidden: false, position: 5, revision: 2 },
    { id: 'h', slug: 'old-notes', title: 'Old notes', body: 'x', seoTitle: '', seoDescription: '', published: true, hidden: true, position: 6, revision: 7 },
  ],
}));

vi.mock('../src/server/supabase', () => {
  const publicClient = () => {
    const query: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'neq', 'order']) query[name] = () => query;
    query.maybeSingle = () => Promise.resolve({ data: database.public.find((row) => row.slug === 'reading-notes') ?? null, error: null });
    query.then = (resolve: (value: unknown) => unknown) => resolve({ data: database.public, error: null });
    return { from: () => query };
  };
  return { createPublicSupabaseClient: publicClient, createRequestSupabaseClient: () => ({}) };
});
vi.mock('../src/server/info-pages-admin', async (original) => ({
  ...await original<typeof import('../src/server/info-pages-admin')>(),
  loadAdminPages: () => Promise.resolve(database.admin),
}));

const admin = { showAdministration: true, administratorId: '60000000-0000-4000-8000-000000000000' } as App.Locals;
let harness: Harness;
beforeAll(async () => {
  const container = await AstroContainer.create();
  harness = await startHarness({
    '/reading-notes': await container.renderToString(PublicPage, { partial: false, params: { slug: 'reading-notes' }, locals: { showAdministration: false } as App.Locals, request: new Request('http://harness/reading-notes') }),
    '/admin/pages': await container.renderToString(PageManager, { partial: false, locals: admin, request: new Request('http://harness/admin/pages') }),
  });
}, 120_000);
afterAll(async () => { await harness?.close(); });

describe('an added informational page', () => {
  it('shows its text and search metadata, and joins the Utilities menu in order after the fixed features', async () => {
    const { page, errors, close } = await openPage(harness, '/reading-notes', { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true });
    expect(await page.title()).toBe('Notes — The Commonplace');
    expect(await page.locator('meta[name="description"]').getAttribute('content')).toBe('About my notes.');
    expect(await page.locator('main h1').innerText()).toBe('Reading notes');
    expect(await page.locator('main .prose-page__body p').allInnerTexts()).toEqual(['How I keep notes.', 'Second paragraph.']);
    // No canonical or social tags without a configured origin: the page is not claiming an address.
    await page.locator('[data-menu-toggle]').tap();
    const labels = await page.locator('.menu-secondary a').allInnerTexts();
    expect(labels.map((label) => label.trim())).toEqual(['Search', 'My Commonplace', 'Random passage', 'About', 'Reading notes', 'Privacy']);
    expect(await page.locator('.menu-secondary a[href="/reading-notes"]').getAttribute('aria-current')).toBe('page');
    // Appearance stays in the menu and is not a page.
    expect(await page.locator('.menu-theme').innerText()).toContain('Appearance');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    for (const link of await page.locator('.menu-secondary a').all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await close();
  });
});

describe('the page manager', () => {
  const phone = { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true };
  const open = async () => {
    const opened = await openPage(harness, '/admin/pages', phone);
    await opened.page.evaluate("document.querySelectorAll('form[data-page-row]').forEach((form) => form.setAttribute('action', location.pathname))");
    return opened;
  };

  it('lists every page with its state and offers every page the same actions, the seeded About page included', async () => {
    const { page, errors, close } = await open();
    const rows = page.locator('ol.recycle-list > li');
    expect(await rows.count()).toBe(3);
    expect(await rows.nth(0).locator('.recycle-list__type').textContent()).toContain('Published');
    expect(await rows.nth(1).locator('.recycle-list__type').textContent()).toContain('Unpublished');
    expect(await rows.nth(2).locator('.recycle-list__type').textContent()).toContain('Hidden');
    for (let index = 0; index < 3; index++) expect(await rows.nth(index).locator('button[value="delete"]').count(), `row ${index}`).toBe(1);
    expect(await rows.nth(1).locator('button[value="delete"]').count()).toBe(1);
    expect((await rows.nth(1).locator('button[type="submit"]').allInnerTexts()).slice(0, 2)).toEqual(['Publish', 'Hide']);
    expect((await rows.nth(2).locator('button[type="submit"]').allInnerTexts()).slice(0, 2)).toEqual(['Unpublish', 'Restore']);
    expect(await rows.nth(0).locator('button[value="up"]').isDisabled()).toBe(true);
    expect(await rows.nth(2).locator('button[value="down"]').isDisabled()).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    for (const button of await page.locator('ol.recycle-list button:not([disabled])').all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await close();
  });

  it('sends a state change at once, with the revision it showed', async () => {
    const { page, posts, submit, close } = await open();
    await submit(() => page.locator('ol.recycle-list > li').nth(1).locator('button[value="publish"]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ op: 'publish', slug: 'reading-notes', revision: '2' });
    await close();
  });

  it('deletes only after the word DELETE is typed, and declining sends nothing', async () => {
    const { page, posts, submit, close } = await open();
    const remove = page.locator('ol.recycle-list > li').nth(1).locator('button[value="delete"]');
    const dialog = page.locator('dialog.confirm-dialog[open]');
    await remove.tap();
    expect(await dialog.innerText()).toContain('Reading notes');
    expect(await dialog.locator('[data-confirm]').isDisabled()).toBe(true);
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    await remove.tap();
    await dialog.locator('input').fill('delete');
    expect(await dialog.locator('[data-confirm]').isDisabled()).toBe(true);
    await dialog.locator('input').fill('DELETE');
    await submit(() => dialog.locator('[data-confirm]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ op: 'delete', confirmed: 'yes', slug: 'reading-notes', revision: '2' });
    await close();
  });
});
