import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import DraftRowActions from '../src/components/admin/DraftRowActions.astro';
import ExcerptEditor from '../src/components/admin/ExcerptEditor.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import { emptyExcerptValues } from '../src/server/excerpt-records';
import { openPage, startHarness, type Harness } from './support';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const DRAFT = '30000000-0000-4000-8000-000000000001';
const LIVE = '30000000-0000-4000-8000-000000000002';
const SCHEDULED = '30000000-0000-4000-8000-000000000003';
const UNPUBLISHED = '30000000-0000-4000-8000-000000000004';
const locals = { showAdministration: true, administratorId: ADMIN } as App.Locals;
const FUTURE = new Date(Date.now() + 5 * 86_400_000).toISOString();
const PAST = new Date(Date.now() - 5 * 86_400_000).toISOString();

interface Call { path: string; body: Record<string, unknown> }
type Mode = 'ok' | 'lose-once' | 'conflict' | 'offline-save';
const server = { mode: 'ok' as Mode, calls: [] as Call[], draft: 20 };
let harness: Harness;

function api(path: string, text: string) {
  if (path === '/api/admin/session') return { status: 200, body: { admin_id: ADMIN, csrf: 'fresh' } };
  const body = JSON.parse(text) as Record<string, unknown>;
  server.calls.push({ path, body });
  if (path.endsWith('/draft')) {
    if (server.mode === 'offline-save') return { status: 503, body: {} };
    return { status: 200, body: { base: (body.base as number | null) ?? 1, draft: ++server.draft } };
  }
  if (server.mode === 'lose-once') { server.mode = 'ok'; return null; }
  if (server.mode === 'conflict') return { status: 409, body: { error: 'state-changed', message: 'This excerpt’s publication state changed. Nothing was changed.' } };
  const action = body.action as string;
  const live = action === 'publish_now' || action === 'publish_changes';
  return { status: 200, body: { ok: true, action, state: live ? 'published' : action === 'unpublish' ? 'unpublished' : 'scheduled', publish_at: body.publish_at, revision: 9, slug: 'the-slug', public_path: live ? '/excerpts/the-slug' : null } };
}

beforeAll(async () => {
  const container = await AstroContainer.create();
  const options = { authors: [], books: [], editions: [], topics: [] };
  const inLayout = (path: string, content: string) => container.renderToString(AdminLayout, { props: { title: 'Harness', heading: 'Harness', csrf: 'x' }, slots: { default: content }, partial: false, locals, request: new Request(`http://harness${path}`) });
  const editor = async (id: string, state: 'draft' | 'scheduled' | 'published' | 'unpublished', base: number, changes = false) => inLayout(`/admin/excerpts/${id}/edit`, await container.renderToString(ExcerptEditor, { props: {
    csrf: 'x', options, values: { ...emptyExcerptValues(), body: 'Committed text', slug: 'the-slug' },
    draft: { adminId: ADMIN, excerptId: id, base, draft: changes ? 7 : null, committed: true, locked: state === 'published' || state === 'scheduled', unsaved: false },
    publication: { state, publishAt: state === 'published' ? PAST : state === 'scheduled' ? FUTURE : null, slug: 'the-slug', base, draft: changes ? 7 : null, changes },
  } }));
  const row = await inLayout('/admin/excerpts', `<ol class="admin-record-list excerpt-record-list"><li class="has-draft-actions"><a href="/admin/excerpts/${DRAFT}"><span><strong>A draft</strong></span></a>${await container.renderToString(DraftRowActions, { locals, props: { id: DRAFT, title: 'A draft', csrf: 'row-token', revision: 3, draftRevision: 8, summary: 'Saved working text' } })}</li></ol>`);
  harness = await startHarness({
    [`/admin/excerpts/${DRAFT}/edit`]: await editor(DRAFT, 'draft', 3),
    [`/admin/excerpts/${LIVE}/edit`]: await editor(LIVE, 'published', 5),
    '/admin/live-changes': await editor(LIVE, 'published', 5, true),
    [`/admin/excerpts/${SCHEDULED}/edit`]: await editor(SCHEDULED, 'scheduled', 4, true),
    [`/admin/excerpts/${UNPUBLISHED}/edit`]: await editor(UNPUBLISHED, 'unpublished', 6),
    '/admin/excerpts': row,
  }, api);
});
afterAll(async () => { await harness?.close(); });
beforeEach(() => { Object.assign(server, { mode: 'ok', calls: [], draft: 20 }); });

type Page = Awaited<ReturnType<typeof openPage>>['page'];
const dialog = (page: Page) => page.locator('dialog.publication-dialog[open]');
const publications = () => server.calls.filter((call) => call.path.endsWith('/publication'));
const saves = () => server.calls.filter((call) => call.path.endsWith('/draft'));
const action = (page: Page, name: string) => page.locator(`[data-publication-action="${name}"]`);
const openMenu = (page: Page) => page.locator('.publication-menu > summary').tap();

describe('publication in the browser', () => {
  it('saves pending text first, shows exactly what will be published and sends the confirmed versions', async () => {
    const { page, errors, close } = await openPage(harness, `/admin/excerpts/${DRAFT}/edit`);
    await page.locator('textarea[name="body"]').fill('A new version of the passage');
    await action(page, 'publish_now').tap();
    await dialog(page).waitFor();
    // The edit reached the server before the confirmation opened, and the dialog shows that text.
    expect(saves().at(-1)?.body).toMatchObject({ snapshot: { body: 'A new version of the passage' } });
    expect(await dialog(page).textContent()).toContain('A new version of the passage');
    expect(publications()).toHaveLength(0);
    await dialog(page).getByRole('button', { name: 'Publish now' }).tap();
    await page.getByRole('link', { name: 'View public page' }).waitFor();
    expect(publications()).toHaveLength(1);
    expect(publications()[0]?.body).toMatchObject({ action: 'publish_now', admin_id: ADMIN, expected_state: 'draft', base: 3, draft: 21, publish_at: null });
    expect(await page.getByRole('link', { name: 'View public page' }).getAttribute('href')).toBe('/excerpts/the-slug');
    await page.getByRole('button', { name: 'Done' }).tap();
    await page.waitForURL(`**/admin/excerpts/${DRAFT}/edit`);
    expect(errors).toEqual([]);
    await close();
  });

  it('retries a lost response with the same operation identifier', async () => {
    server.mode = 'lose-once';
    const { page, close } = await openPage(harness, `/admin/excerpts/${DRAFT}/edit`);
    await action(page, 'publish_now').tap();
    await dialog(page).getByRole('button', { name: 'Publish now' }).tap();
    // Chrome may repeat a POST on a dropped keep-alive socket by itself; either way the identifier must not change.
    const failed = dialog(page).locator('.publication-dialog__message', { hasText: 'No connection' });
    const done = page.getByRole('button', { name: 'Done' });
    await expect.poll(async () => (await failed.count()) + (await done.count()), { timeout: 15_000 }).toBeGreaterThan(0);
    if (await failed.count()) await dialog(page).getByRole('button', { name: 'Publish now' }).tap();
    await done.waitFor();
    expect(publications().length).toBeGreaterThanOrEqual(2);
    expect(new Set(publications().map((call) => call.body.operation_id)).size).toBe(1);
    expect(publications()[0]?.body.operation_id).toBeTruthy();
    await close();
  });

  it('does not open a confirmation, or publish, when the latest text could not be saved', async () => {
    server.mode = 'offline-save';
    const { page, close } = await openPage(harness, `/admin/excerpts/${DRAFT}/edit`);
    await page.locator('textarea[name="body"]').fill('Unsaved on the server');
    await action(page, 'publish_now').tap();
    await page.locator('[data-draft-message]', { hasText: 'Not published' }).waitFor();
    expect(await dialog(page).count()).toBe(0);
    expect(publications()).toHaveLength(0);
    // Reconnecting never publishes.
    server.mode = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(600);
    expect(publications()).toHaveLength(0);
    await close();
  });

  it('cancels without any request and leaves the editor usable', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${DRAFT}/edit`);
    await action(page, 'publish_now').tap();
    await dialog(page).getByRole('button', { name: 'Cancel' }).tap();
    expect(await dialog(page).count()).toBe(0);
    expect(publications()).toHaveLength(0);
    await page.waitForFunction(() => !document.querySelector('.excerpt-editor__layout')?.hasAttribute('inert'));
    await page.locator('textarea[name="body"]').fill('Still editable');
    expect(await page.locator('textarea[name="body"]').inputValue()).toBe('Still editable');
    await close();
  });

  it('schedules in India Standard Time, rejects the past locally and sends UTC', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${DRAFT}/edit`);
    await openMenu(page);
    await action(page, 'schedule').tap();
    await dialog(page).waitFor();
    expect(await dialog(page).textContent()).toContain('India Standard Time (IST, UTC+05:30)');
    const time = dialog(page).locator('input[type="datetime-local"]');
    await time.fill('2020-01-01T09:00');
    await dialog(page).getByRole('button', { name: 'Schedule', exact: true }).tap();
    expect(publications()).toHaveLength(0);
    await time.fill('2099-03-04T09:00');
    await dialog(page).getByRole('button', { name: 'Schedule', exact: true }).tap();
    await page.getByRole('button', { name: 'Done' }).waitFor();
    expect(publications()[0]?.body).toMatchObject({ action: 'schedule', publish_at: '2099-03-04T03:30:00.000Z' });
    expect(await page.getByRole('link', { name: 'View public page' }).count()).toBe(0);
    await close();
  });

  it('shows only the approved actions for each state, on one compact row', async () => {
    const names = async (path: string) => {
      const { page, close } = await openPage(harness, path);
      const primary = await page.locator('.publication__actions > [data-publication-action]').textContent();
      const menu = await page.locator('.publication-menu button').allTextContents();
      const fits = await page.evaluate('document.documentElement.scrollWidth <= innerWidth');
      const height = await page.locator('.publication').evaluate((node) => node.getBoundingClientRect().height);
      await close();
      return { primary, menu, fits, height };
    };
    expect(await names(`/admin/excerpts/${DRAFT}/edit`)).toMatchObject({ primary: 'Publish now', menu: ['Schedule…'], fits: true });
    const scheduled = await names(`/admin/excerpts/${SCHEDULED}/edit`);
    expect(scheduled).toMatchObject({ primary: 'Publish now', menu: ['Reschedule…', 'Update scheduled content', 'Return to draft'] });
    const live = await names(`/admin/excerpts/${LIVE}/edit`);
    expect(live).toMatchObject({ primary: 'Publish changes', menu: ['Unpublish'] });
    expect(live.height).toBeLessThan(120);
    expect(await names(`/admin/excerpts/${UNPUBLISHED}/edit`)).toMatchObject({ primary: 'Publish now', menu: ['Schedule…', 'Return to draft'] });
  });

  it('keeps menu and dialog controls at least 44px and free of overflow on a phone', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${SCHEDULED}/edit`);
    await openMenu(page);
    for (const button of await page.locator('.publication-menu button, .publication-menu summary, .publication__actions > button').all()) expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    await action(page, 'reschedule').tap();
    await dialog(page).waitFor();
    for (const button of await dialog(page).locator('button, input[type="datetime-local"]').all()) expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
    await close();
  });

  it('explains when there are no unpublished changes instead of republishing', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${LIVE}/edit`);
    await action(page, 'publish_changes').tap();
    await page.locator('[data-draft-message]', { hasText: 'no unpublished changes' }).waitFor();
    expect(await dialog(page).count()).toBe(0);
    expect(publications()).toHaveLength(0);
    await close();
  });

  it('publishes pending changes to a live excerpt and offers its public link', async () => {
    const { page, close } = await openPage(harness, '/admin/live-changes');
    await action(page, 'publish_changes').tap();
    await dialog(page).getByRole('button', { name: 'Publish changes' }).tap();
    await dialog(page).getByRole('link', { name: 'View public page' }).waitFor();
    expect(publications()[0]?.body).toMatchObject({ action: 'publish_changes', expected_state: 'published', draft: 7, base: 5 });
    await close();
  });

  it('asks for confirmation before a state-only change and warns when the state moved', async () => {
    server.mode = 'conflict';
    const { page, close } = await openPage(harness, `/admin/excerpts/${LIVE}/edit`);
    await openMenu(page);
    await action(page, 'unpublish').tap();
    await dialog(page).waitFor();
    expect(publications()).toHaveLength(0);
    await dialog(page).getByRole('button', { name: 'Unpublish' }).tap();
    await dialog(page).locator('.publication-dialog__message', { hasText: 'state changed' }).waitFor();
    expect(await dialog(page).getByRole('button', { name: 'Reload' }).count()).toBe(1);
    expect(publications()).toHaveLength(1);
    await close();
  });

  it('publishes from the Drafts directory with confirmation, using the listed working versions', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/excerpts');
    const button = page.locator('.draft-row-actions__publish');
    expect((await button.boundingBox())?.width).toBeGreaterThanOrEqual(43.5);
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    await button.tap();
    await dialog(page).waitFor();
    expect(await dialog(page).textContent()).toContain('Saved working text');
    expect(await dialog(page).textContent()).toContain('only on this device is not included');
    await dialog(page).getByText('Schedule for later').tap();
    await dialog(page).locator('input[type="datetime-local"]').fill('2099-03-04T09:00');
    await dialog(page).getByRole('button', { name: 'Schedule', exact: true }).tap();
    await page.getByRole('button', { name: 'Done' }).waitFor();
    expect(publications()[0]?.body).toMatchObject({ action: 'schedule', expected_state: 'draft', base: 3, draft: 8 });
    expect(saves()).toHaveLength(0);
    expect(errors).toEqual([]);
    await close();
  });

  it('closes the action menu on outside tap, Escape, selection and a second toggle, restoring focus', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${SCHEDULED}/edit`);
    const menu = page.locator('details.publication-menu');
    const toggle = menu.locator('summary');
    const isOpen = () => menu.evaluate((node) => (node as HTMLDetailsElement).open);
    await toggle.tap();
    expect(await isOpen()).toBe(true);
    await toggle.tap();
    expect(await isOpen()).toBe(false);
    await toggle.tap();
    await page.locator('textarea[name="body"]').tap();
    expect(await isOpen()).toBe(false);
    await toggle.tap();
    await page.keyboard.press('Escape');
    expect(await isOpen()).toBe(false);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('SUMMARY');
    await toggle.tap();
    await action(page, 'return_to_draft').tap();
    expect(await isOpen()).toBe(false);
    await dialog(page).waitFor();
    await dialog(page).getByRole('button', { name: 'Cancel' }).tap();
    await page.waitForFunction(() => document.activeElement?.tagName === 'SUMMARY');
    expect(publications()).toHaveLength(0);
    await close();
  });

  it('opens the menu from the keyboard and closes it with Escape', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${SCHEDULED}/edit`, { viewport: { width: 1280, height: 800 } });
    await page.locator('details.publication-menu summary').focus();
    await page.keyboard.press('Enter');
    await action(page, 'reschedule').waitFor();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    expect(await page.locator('details.publication-menu').evaluate((node) => (node as HTMLDetailsElement).open)).toBe(false);
    await close();
  });

  for (const [name, options] of [['a phone', { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }], ['a small phone', { viewport: { width: 320, height: 480 }, hasTouch: true, isMobile: true }], ['a desktop', { viewport: { width: 1280, height: 800 } }]] as const) {
    it(`centres the dialog with margins and no overflow on ${name}`, async () => {
      const { page, close } = await openPage(harness, `/admin/excerpts/${DRAFT}/edit`, options);
      await action(page, 'publish_now').click();
      await dialog(page).waitFor();
      const box = await dialog(page).evaluate((node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: innerWidth - r.right, top: r.top, bottom: innerHeight - r.bottom, height: r.height, scroll: node.scrollWidth <= node.clientWidth, page: document.documentElement.scrollWidth <= innerWidth }; });
      expect(Math.abs(box.left - box.right)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.top - box.bottom)).toBeLessThanOrEqual(1);
      expect(box.left).toBeGreaterThanOrEqual(11);
      expect(box.top).toBeGreaterThanOrEqual(11);
      expect(box.scroll && box.page).toBe(true);
      await close();
    });
  }

  it('scrolls inside the dialog when the viewport is too short', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${DRAFT}/edit`, { viewport: { width: 360, height: 260 }, hasTouch: true, isMobile: true });
    await action(page, 'publish_now').tap();
    await dialog(page).waitFor();
    await dialog(page).getByText('Schedule for later').tap();
    const fit = await dialog(page).evaluate((node) => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: innerHeight - r.bottom, scrollable: node.scrollHeight > node.clientHeight }; });
    expect(fit.top).toBeGreaterThanOrEqual(11);
    expect(fit.bottom).toBeGreaterThanOrEqual(11);
    expect(fit.scrollable).toBe(true);
    await close();
  });
});
