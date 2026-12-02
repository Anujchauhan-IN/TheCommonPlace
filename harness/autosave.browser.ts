import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import DeviceDrafts from '../src/components/admin/DeviceDrafts.astro';
import DraftRowActions from '../src/components/admin/DraftRowActions.astro';
import ExcerptEditor from '../src/components/admin/ExcerptEditor.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import { emptyExcerptValues } from '../src/server/excerpt-records';
import { openPage, startHarness, type Harness } from './support';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const NEW = '20000000-0000-4000-8000-000000000001';
const SAVED = '20000000-0000-4000-8000-000000000002';
const LIVE = '20000000-0000-4000-8000-000000000003';
const DRAFT = '20000000-0000-4000-8000-000000000004';
const TIME = 'aaaaaaaa-1111-4222-8333-444444444444';
// Only these values are read; the adapter adds further request locals at run time.
const locals = { showAdministration: true, administratorId: ADMIN } as App.Locals;
interface Save { action: string; admin_id: string; mutation_id: string; base: number | null; draft: number | null; snapshot: { body: string; slug: string; topic_ids: string[] } }

type Mode = 'ok' | 'upstream' | 'offline' | 'lose-once' | 'signed-out' | 'conflict';
const server = { mode: 'ok' as Mode, admin: ADMIN, requests: [] as Save[], revision: 0, seen: new Map<string, number>() };
let harness: Harness;

function api(path: string, text: string) {
  if (server.mode === 'upstream') return { status: 503, body: { error: 'upstream', message: 'The server cannot reach the sign-in service.' } };
  if (path === '/api/admin/session') return server.mode === 'signed-out' ? { status: 401, body: { error: 'unauthorized' } } : { status: 200, body: { admin_id: server.admin, csrf: 'fresh' } };
  const request = JSON.parse(text) as Save;
  server.requests.push(request);
  if (server.mode === 'offline') return { status: 503, body: {} };
  if (server.mode === 'signed-out') return { status: 401, body: { error: 'unauthorized' } };
  if (server.mode === 'conflict') return { status: 409, body: { error: 'conflict', message: 'The saved version changed elsewhere.' } };
  let draft = server.seen.get(request.mutation_id);
  if (draft === undefined) { draft = ++server.revision; server.seen.set(request.mutation_id, draft); }
  if (server.mode === 'lose-once') { server.mode = 'ok'; return null; }
  return { status: 200, body: { base: request.base ?? 1, draft } };
}

beforeAll(async () => {
  const container = await AstroContainer.create();
  const options = { authors: [], books: [], editions: [], topics: [{ id: TIME, label: 'Time' }] };
  const inLayout = async (path: string, content: string) => container.renderToString(AdminLayout, {
    props: { title: 'Harness', heading: 'Harness', csrf: 'x' }, slots: { default: content }, partial: false, locals, request: new Request(`http://harness${path}`),
  });
  const editor = async (excerptId: string, context: { base: number | null; committed: boolean; locked: boolean; isDraft?: boolean }, body: string) => {
    const content = await container.renderToString(ExcerptEditor, { props: {
      csrf: 'x', options, values: { ...emptyExcerptValues(), body, slug: context.committed ? 'saved-slug' : '' },
      draft: { adminId: ADMIN, excerptId, draft: null, unsaved: false, ...context },
    } });
    return inLayout(`/admin/excerpts/${excerptId}/edit`, content);
  };
  const fresh = await editor(NEW, { base: null, committed: false, locked: false }, '');
  harness = await startHarness({
    '/admin/excerpts/new': fresh,
    [`/admin/excerpts/${NEW}/edit`]: await editor(NEW, { base: 1, committed: false, locked: false }, ''),
    [`/admin/excerpts/${SAVED}/edit`]: await editor(SAVED, { base: 3, committed: true, locked: false }, 'Committed text'),
    [`/admin/excerpts/${DRAFT}/edit`]: await editor(DRAFT, { base: 4, committed: true, locked: false, isDraft: true }, 'Saved draft'),
    [`/admin/excerpts/${LIVE}/edit`]: await editor(LIVE, { base: 5, committed: true, locked: true }, 'Live text'),
    '/admin/rows': await inLayout('/admin/excerpts', `<ol class="admin-record-list excerpt-record-list"><li class="has-draft-actions"><a href="/admin/excerpts/${SAVED}"><span><strong>A draft with a deliberately long title that must wrap</strong><small>${'Unbroken summary text '.repeat(6)}</small></span></a>${await container.renderToString(DraftRowActions, { locals, props: { id: SAVED, title: 'A draft', csrf: 'x', revision: 3, draftRevision: 8 } })}</li></ol>`),
    '/admin/excerpts': await inLayout('/admin/excerpts', await container.renderToString(DeviceDrafts, { locals })),
  }, api);
});
afterAll(async () => { await harness?.close(); });
beforeEach(() => { Object.assign(server, { mode: 'ok', admin: ADMIN, requests: [], revision: 0, seen: new Map() }); });

type Page = Awaited<ReturnType<typeof openPage>>['page'];
const body = (page: Page) => page.locator('textarea[name="body"]');
const status = (page: Page, text: string) => page.locator('[data-draft-status]', { hasText: new RegExp(`^${text}$`) }).waitFor({ timeout: 15_000 });
const save = (page: Page) => page.locator('.excerpt-editor__toolbar button[value="save"]');
const records = (page: Page) => page.evaluate(() => new Promise<Array<{ key: string; copy: boolean; snapshot: { body: string } }>>((resolve, reject) => {
  const open = indexedDB.open('commonplace-drafts', 1);
  open.onupgradeneeded = () => { open.result.createObjectStore('drafts', { keyPath: 'key' }); };
  open.onerror = () => reject(new Error('open failed'));
  open.onsuccess = () => { const all = open.result.transaction('drafts').objectStore('drafts').getAll(); all.onsuccess = () => { open.result.close(); resolve(all.result as never); }; };
}));
const edit = (id: string) => `/admin/excerpts/${id}/edit`;
/** Runs an interaction and returns the form submission it causes (autosave requests are JSON). */
async function formPost(page: Page, interaction: () => Promise<void>): Promise<URLSearchParams> {
  const [request] = await Promise.all([page.waitForRequest((item) => item.method() === 'POST' && (item.postData()?.includes('mutation_id=') ?? false), { timeout: 10_000 }), interaction()]);
  return new URLSearchParams(request.postData() ?? '');
}

describe('autosave in the browser', () => {
  it('submits Save draft on a real tap when nothing is waiting to be autosaved', async () => {
    const { page, errors, close } = await openPage(harness, edit(DRAFT));
    await page.locator('[data-excerpt-editor][data-autosave]').waitFor();
    const submitted = await formPost(page, () => save(page).tap());
    expect(submitted.get('action')).toBe('save');
    expect(errors).toEqual([]);
    await close();
  });

  it('creates a new draft, clears the acknowledged buffer and moves to its editing address', async () => {
    const { page, errors, posts, close } = await openPage(harness, '/admin/excerpts/new');
    await body(page).fill('A new passage');
    await status(page, 'Saved');
    expect(server.requests.at(-1)).toMatchObject({ action: 'save', admin_id: ADMIN, base: null, draft: null, snapshot: { body: 'A new passage', slug: '' } });
    expect(new URL(page.url()).pathname).toBe(edit(NEW));
    await expect.poll(() => records(page)).toEqual([]);
    expect(posts.every((post) => !post.has('body'))).toBe(true);
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
    expect(errors).toEqual([]);
    await close();
  });

  it('lists and recovers a new excerpt that never reached the server, including topics', async () => {
    server.mode = 'offline';
    const { page, context, errors, close } = await openPage(harness, '/admin/excerpts/new');
    await body(page).fill('Written without a connection');
    await page.locator('[data-source-picker="topic"] [data-selector-search]').tap();
    await page.locator('[data-source-picker="topic"] [data-selector-option]', { hasText: 'Time' }).tap();
    await status(page, 'Saved on this device');
    await page.close();
    const list = await context.newPage();
    list.on('pageerror', (error) => errors.push(error.message));
    await list.goto(`${harness.url}/admin/excerpts`);
    await list.locator('[data-device-drafts] li', { hasText: 'Written without a connection' }).waitFor();
    expect(await list.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(`/admin/excerpts/new?draft=${NEW}`);
    await list.getByRole('link', { name: 'Open' }).tap();
    await expect.poll(() => body(list).inputValue()).toBe('Written without a connection');
    expect(await list.locator(`input[name="topic_ids"][value="${TIME}"]`).isChecked()).toBe(true);
    server.mode = 'ok';
    await list.evaluate(() => window.dispatchEvent(new Event('online')));
    await status(list, 'Saved');
    expect(server.requests.at(-1)?.snapshot.topic_ids).toEqual([TIME]);
    await expect.poll(() => records(list)).toEqual([]);
    expect(errors).toEqual([]);
    await close();
  });

  it('retries a lost response with the same identifier', async () => {
    server.mode = 'lose-once';
    const { page, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Changed once');
    await status(page, 'Saved');
    expect(server.requests.length).toBeGreaterThanOrEqual(2);
    expect(new Set(server.requests.map((request) => request.mutation_id)).size).toBe(1);
    expect(server.revision).toBe(1);
    await close();
  });

  it('offers device changes after a reload instead of applying them silently', async () => {
    server.mode = 'offline';
    const { page, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Unsent change');
    await status(page, 'Saved on this device');
    page.on('dialog', (dialog) => { void dialog.accept(); });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-draft-recovery]').waitFor();
    expect(await body(page).inputValue()).toBe('Committed text');
    server.mode = 'ok';
    await page.locator('[data-draft-restore]').tap();
    await status(page, 'Saved');
    expect(await body(page).inputValue()).toBe('Unsent change');
    await close();
  });

  it('reports an unreachable service as saved on this device and resumes by itself', async () => {
    server.mode = 'upstream';
    const { page, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Typed while the service is unreachable');
    await status(page, 'Saved on this device');
    expect(await page.locator('[data-draft-signin]').isVisible()).toBe(false);
    expect((await records(page)).map((record) => record.snapshot.body)).toEqual(['Typed while the service is unreachable']);
    server.mode = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await status(page, 'Saved');
    await close();
  });

  it('resumes after a real sign-in expiry once the connection returns with a valid session', async () => {
    server.mode = 'signed-out';
    const { page, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Expired');
    await status(page, 'Sign in required');
    server.mode = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await status(page, 'Saved');
    await close();
  });

  it('never claims a device copy when storage fails during a connection failure', async () => {
    const { context, close } = await openPage(harness, '/admin/excerpts');
    await context.addInitScript('indexedDB.open = () => { throw new DOMException("blocked", "SecurityError"); };');
    server.mode = 'offline';
    const editor = await context.newPage();
    await editor.goto(`${harness.url}${edit(SAVED)}`);
    await body(editor).fill('Nowhere to keep this');
    await status(editor, 'Not saved');
    await close();
  });

  it('recovers a saved excerpt after the page is closed offline and reopened', async () => {
    server.mode = 'offline';
    const { page, context, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Closed before reconnecting');
    await status(page, 'Saved on this device');
    await page.close({ runBeforeUnload: false });
    server.mode = 'ok';
    const reopened = await context.newPage();
    await reopened.goto(`${harness.url}/admin/excerpts`);
    await reopened.getByRole('link', { name: 'Open' }).tap();
    await reopened.locator('[data-draft-restore]').tap();
    await status(reopened, 'Saved');
    expect(server.requests.at(-1)?.snapshot.body).toBe('Closed before reconnecting');
    await close();
  });

  for (const [kind, field] of [['author', 'inline_author_name'], ['book', 'inline_book_title'], ['topic', 'inline_topic_name']] as const) {
    it(`creates a ${kind} from its selector without a passage or a search query`, async () => {
      const { page, errors, close } = await openPage(harness, '/admin/excerpts/new');
      await page.locator('input[name="title"]').fill('Keep this title');
      await page.locator(`[data-source-picker="${kind}"] [data-selector-toggle]`).tap();
      await page.locator(`[data-source-picker="${kind}"] [data-selector-create]`).tap();
      await page.locator(`input[name="${field}"]`).fill('Created inline');
      const submitted = await formPost(page, () => page.locator(`input[name="${field}"]`).press('Enter'));
      expect(Object.fromEntries(submitted)).toMatchObject({ action: `add_${kind}`, [field]: 'Created inline', title: 'Keep this title' });
      expect(errors).toEqual([]);
      await close();
    });
  }

  it('offers touch-sized draft actions that need confirmation', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/rows', { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true });
    const remove = page.getByRole('button', { name: 'Move to recycle bin: A draft' });
    for (const control of [remove, page.getByRole('link', { name: 'Edit draft: A draft' })]) {
      const box = await control.boundingBox();
      expect([box!.width >= 44, box!.height >= 44, box!.x + box!.width <= 320]).toEqual([true, true, true]);
    }
    await remove.tap();
    await page.locator('dialog.confirm-dialog[open] [data-cancel]').tap();
    expect(posts).toEqual([]);
    await remove.tap();
    await submit(() => page.locator('dialog.confirm-dialog[open] [data-confirm]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ confirmed: 'yes', excerpt_id: SAVED, revision: '3', draft_revision: '8', admin_id: ADMIN });
    expect(errors).toEqual([]);
    await close();
  });

  it('recycles a saved draft from the editor with its current versions', async () => {
    const { page, close } = await openPage(harness, edit(DRAFT));
    await page.locator('[data-draft-delete]').tap();
    await page.locator('dialog.confirm-dialog[open] [data-confirm]').tap();
    await expect.poll(() => server.requests.at(-1)).toMatchObject({ action: 'recycle', base: 4, draft: null });
    await close();
  });

  it('allows only one editing tab', async () => {
    const { page, context, close } = await openPage(harness, edit(SAVED));
    const second = await context.newPage();
    await second.goto(`${harness.url}${edit(SAVED)}`);
    await status(second, 'Open in another tab');
    expect(await second.locator('.excerpt-editor__layout').getAttribute('inert')).not.toBeNull();
    await page.close();
    await second.locator('[data-draft-reload]').tap();
    await expect.poll(() => second.locator('.excerpt-editor__layout').getAttribute('inert')).toBeNull();
    await close();
  });

  it('pauses on expiry and resumes only for the same administrator', async () => {
    server.mode = 'signed-out';
    const { page, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Typed after expiry');
    await status(page, 'Sign in required');
    expect(await records(page)).toHaveLength(1);
    server.mode = 'ok';
    server.admin = '10000000-0000-4000-8000-0000000000a2';
    await page.locator('[data-draft-resume]').tap();
    await status(page, 'Saving paused');
    expect(server.requests).toHaveLength(1);
    server.admin = ADMIN;
    await page.locator('[data-draft-resume]').tap();
    await status(page, 'Saved');
    expect(server.requests[1]).toEqual(server.requests[0]);
    await close();
  });

  it('keeps both versions on conflict and moves the local one to a new draft', async () => {
    server.mode = 'conflict';
    const { page, errors, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('My competing text');
    await status(page, 'Conflict');
    page.on('dialog', (dialog) => { void dialog.accept(); });
    await page.locator('[data-draft-saved-version]').tap();
    await page.locator('[data-draft-copies] li', { hasText: 'My competing text' }).waitFor();
    expect(await body(page).inputValue()).toBe('Committed text');
    expect((await records(page)).map((record) => record.copy)).toEqual([true]);
    server.mode = 'offline';
    await page.getByRole('button', { name: 'Save as new draft' }).tap();
    await page.waitForURL(/\/new\?draft=/);
    // The harness serves one fixed new-excerpt page, so the moved record is checked in storage.
    expect((await records(page)).map((record) => [record.copy, record.snapshot.body])).toEqual([[false, 'My competing text']]);
    expect(errors.filter((error) => !error.includes('503'))).toEqual([]);
    await close();
  });

  for (const [name, script, warning] of [
    ['unavailable', 'indexedDB.open = () => { throw new DOMException("blocked", "SecurityError"); };', 'Device backup is unavailable'],
    ['full', 'IDBObjectStore.prototype.put = () => { throw new DOMException("full", "QuotaExceededError"); };', 'Device storage is full'],
  ] as const) {
    it(`warns visibly when device storage is ${name}`, async () => {
      const { page, context, close } = await openPage(harness, '/admin/excerpts');
      await context.addInitScript(script);
      const editor = await context.newPage();
      await editor.goto(`${harness.url}${edit(SAVED)}`);
      await body(editor).fill('Still saved to the server');
      await editor.locator('[data-draft-storage]', { hasText: warning }).waitFor();
      await status(editor, 'Saved');
      expect(await editor.locator('[data-draft-storage]').isVisible()).toBe(true);
      void page;
      await close();
    });
  }

  it('flushes the pending autosave before an explicit save', async () => {
    const { page, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Commit this');
    const commit = await formPost(page, () => save(page).tap());
    expect(server.requests.map((request) => request.snapshot.body)).toEqual(['Commit this']);
    expect(Object.fromEntries(commit)).toMatchObject({ action: 'save', revision: '3', draft_revision: '1', excerpt_id: SAVED, admin_id: ADMIN, slug: 'saved-slug' });
    expect(commit.get('mutation_id')).not.toBe(server.requests[0]?.mutation_id);
    await close();
  });

  it('flushes before inline source creation and does not submit while saving fails', async () => {
    server.mode = 'offline';
    const { page, posts, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Before adding a topic');
    await page.locator('[data-source-picker="topic"] [data-selector-search]').fill('New');
    await page.locator('[data-inline-create="topic"] > summary').evaluate((node: HTMLElement) => node.click());
    await page.locator('input[name="inline_topic_name"]').fill('New topic');
    await page.locator('button[value="add_topic"]').evaluate((node: HTMLElement) => node.click());
    await page.locator('[data-draft-message]', { hasText: 'Not submitted' }).waitFor();
    expect(posts.some((post) => post.has('inline_topic_name'))).toBe(false);
    server.mode = 'ok';
    const submitted = await formPost(page, () => page.locator('button[value="add_topic"]').evaluate((node: HTMLElement) => node.click()));
    expect(Object.fromEntries(submitted)).toMatchObject({ action: 'add_topic', inline_topic_name: 'New topic', draft_revision: '1', body: 'Before adding a topic' });
    expect(server.requests.at(-1)?.snapshot.body).toBe('Before adding a topic');
    await close();
  });

  it('saves only a working draft for live content', async () => {
    const { page, posts, close } = await openPage(harness, edit(LIVE));
    await body(page).fill('Private revision of live text');
    await save(page).tap();
    await page.locator('[data-draft-message]', { hasText: 'live version is unchanged' }).waitFor();
    expect(posts.some((post) => post.has('mutation_id'))).toBe(false);
    expect(server.requests.every((request) => request.action === 'save')).toBe(true);
    await close();
  });

  it('discards working changes only after confirmation', async () => {
    const { page, close } = await openPage(harness, edit(SAVED));
    await body(page).fill('Temporary');
    await status(page, 'Saved');
    await page.locator('[data-draft-discard]').tap();
    await page.locator('dialog.confirm-dialog[open] [data-cancel]').tap();
    expect(server.requests.some((request) => request.action === 'discard')).toBe(false);
    expect(await page.locator('[data-draft-delete]').isVisible()).toBe(false);
    await page.locator('[data-draft-discard]').tap();
    await page.locator('dialog.confirm-dialog[open] [data-confirm]').tap();
    await expect.poll(() => server.requests.at(-1)?.action).toBe('discard');
    expect(server.requests.at(-1)?.draft).toBe(1);
    await close();
  });
});
