import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import ExcerptEditor from '../src/components/admin/ExcerptEditor.astro';
import HistoryRestore from '../src/components/admin/HistoryRestore.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import { emptyExcerptValues } from '../src/server/excerpt-records';
import { openPage, startHarness, type Harness } from './support';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const ID = '40000000-0000-4000-8000-000000000001';
const locals = { showAdministration: true, administratorId: ADMIN } as App.Locals;
interface Call { method: string; path: string; body: Record<string, unknown> | null }
const server = { calls: [] as Call[], workingDraft: 7 as number | null, restore: 'ok' as 'ok' | 'conflict' };
let harness: Harness;

function api(path: string, text: string) {
  const body = text ? JSON.parse(text) as Record<string, unknown> : null;
  server.calls.push({ method: body ? 'POST' : 'GET', path, body });
  if (path.endsWith('/restore') && !body) return { status: 200, body: { base: 5, draft: server.workingDraft, snapshot: server.workingDraft === null ? null : { schema: 1, body: 'My unsaved working text', title: 'Mine', topic_ids: [] } } };
  if (path.endsWith('/restore')) return server.restore === 'ok' ? { status: 200, body: { ok: true, draft: 31 } } : { status: 409, body: { error: 'conflict', message: 'The excerpt changed after you opened this page. Nothing was changed.' } };
  return { status: 200, body: { base: 5, draft: 9 } };
}

beforeAll(async () => {
  const container = await AstroContainer.create();
  const options = { authors: [], books: [], editions: [], topics: [] };
  const layout = (path: string, content: string) => container.renderToString(AdminLayout, { props: { title: 'Harness', heading: 'Harness', csrf: 'x' }, slots: { default: content }, partial: false, locals, request: new Request(`http://harness${path}`) });
  const editor = async () => layout(`/admin/excerpts/${ID}/edit`, await container.renderToString(ExcerptEditor, { props: {
    csrf: 'x', options, id: ID, revision: 5, values: { ...emptyExcerptValues(), body: 'Committed', slug: 'the-slug' },
    draft: { adminId: ADMIN, excerptId: ID, base: 5, draft: null, committed: true, locked: false, isDraft: true, unsaved: false },
    publication: { state: 'draft', publishAt: null, slug: 'the-slug', base: 5, draft: null, changes: false },
  } }));
  const history = async (draft: string) => layout(`/admin/excerpts/${ID}/history`, `${await container.renderToString(HistoryRestore, { locals })}<ol class="history-list"><li><div class="history-list__summary"><strong>Version 3</strong></div><div class="history-list__actions"><button type="button" data-restore data-excerpt-id="${ID}" data-admin-id="${ADMIN}" data-csrf="tok" data-revision="3" data-base="5" data-draft="${draft}">Restore</button></div></li></ol>`);
  harness = await startHarness({
    [`/admin/excerpts/${ID}/edit`]: await editor(),
    [`/admin/excerpts/${ID}/history`]: await history('7'),
    '/admin/history-clean': await history(''),
  }, api);
});
afterAll(async () => { await harness?.close(); });
beforeEach(() => { Object.assign(server, { calls: [], workingDraft: 7, restore: 'ok' }); });

type Page = Awaited<ReturnType<typeof openPage>>['page'];
const posts = () => server.calls.filter((call) => call.method === 'POST');
const records = (page: Page) => page.evaluate(() => new Promise<Array<{ key: string; copy: boolean; snapshot: { body: string } }>>((resolve, reject) => {
  const open = indexedDB.open('commonplace-drafts', 1);
  open.onupgradeneeded = () => { open.result.createObjectStore('drafts', { keyPath: 'key' }); };
  open.onerror = () => reject(new Error('open failed'));
  open.onsuccess = () => { const all = open.result.transaction('drafts').objectStore('drafts').getAll(); all.onsuccess = () => { open.result.close(); resolve(all.result as never); }; };
}));

describe('version history in the browser', () => {
  for (const [name, options] of [['320px', { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true }], ['360px', { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }], ['1280px', { viewport: { width: 1280, height: 800 } }]] as const) {
    it(`shows a visible Version history button in the editor at ${name}, outside any menu`, async () => {
      const { page, errors, close } = await openPage(harness, `/admin/excerpts/${ID}/edit`, options);
      const link = page.getByRole('link', { name: 'Version history' });
      await link.waitFor();
      expect(await link.isVisible()).toBe(true);
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
      expect(await link.evaluate((node) => node.closest('details') === null && node.getAttribute('href') === location.pathname.replace(/edit$/, 'history'))).toBe(true);
      expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
      expect(errors).toEqual([]);
      await close();
    });
  }

  it('keeps the replaced working text on the device, verified, before restoring', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${ID}/history`);
    await page.getByRole('button', { name: 'Restore' }).tap();
    await page.locator('dialog.confirm-dialog[open] [data-confirm]').tap();
    await page.waitForURL(`**/admin/excerpts/${ID}/edit?restored=3`);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.body).toMatchObject({ admin_id: ADMIN, revision: 3, base: 5, draft: 7 });
    expect(posts()[0]?.body?.operation_id).toBeTruthy();
    const stored = await records(page);
    expect(stored.filter((record) => record.copy && record.snapshot.body === 'My unsaved working text')).toHaveLength(1);
    await close();
  });

  it('does not restore, and keeps the working copy, when device storage fails', async () => {
    const { page, context, close } = await openPage(harness, '/admin/history-clean');
    await close();
    const failing = await harness.browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    await failing.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: { open() { throw new Error('storage unavailable'); } } }); });
    const broken = await failing.newPage();
    void page; void context;
    await broken.goto(`${harness.url}/admin/excerpts/${ID}/history`, { waitUntil: 'networkidle' });
    await broken.getByRole('button', { name: 'Restore' }).tap();
    await broken.locator('dialog.confirm-dialog[open] [data-confirm]').tap();
    await broken.locator('[data-restore-message]', { hasText: 'could not be saved on this device' }).waitFor();
    expect(posts()).toHaveLength(0);
    expect(await broken.getByRole('button', { name: 'Restore' }).isEnabled()).toBe(true);
    await failing.close();
  });

  it('asks first, and sends nothing when the confirmation is declined', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${ID}/history`);
    await page.getByRole('button', { name: 'Restore' }).tap();
    await page.locator('dialog.confirm-dialog[open] [data-cancel]').tap();
    await page.waitForTimeout(300);
    expect(server.calls).toHaveLength(0);
    await close();
  });

  it('stops when the working copy changed after the page opened', async () => {
    const { page, close } = await openPage(harness, `/admin/excerpts/${ID}/history`);
    server.workingDraft = 8;
    await page.getByRole('button', { name: 'Restore' }).tap();
    await page.locator('dialog.confirm-dialog[open] [data-confirm]').tap();
    await page.locator('[data-restore-message]', { hasText: 'changed after this page opened' }).waitFor();
    expect(posts()).toHaveLength(0);
    expect(await records(page)).toEqual([]);
    await close();
  });

  it('restores without any copy when there is no working text, and reports a refusal', async () => {
    const clean = await openPage(harness, '/admin/history-clean');
    server.workingDraft = null; server.restore = 'conflict';
    await clean.page.getByRole('button', { name: 'Restore' }).tap();
    await clean.page.locator('dialog.confirm-dialog[open] [data-confirm]').tap();
    await clean.page.locator('[data-restore-message]', { hasText: 'Nothing was changed' }).waitFor();
    expect(posts()[0]?.body).toMatchObject({ draft: null });
    expect(server.calls.filter((call) => call.method === 'GET')).toHaveLength(0);
    expect(await records(clean.page)).toEqual([]);
    await clean.close();
  });
});
