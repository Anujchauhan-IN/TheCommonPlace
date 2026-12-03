import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import BulkSelection from '../src/components/admin/BulkSelection.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import PurgeRecord from '../src/components/admin/PurgeRecord.astro';
import { openPage, startHarness, type Harness } from './support';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const id = (n: number) => `30000000-0000-4000-8000-00000000000${n}`;
const locals = { showAdministration: true, administratorId: ADMIN } as App.Locals;
const PATH = '/admin/excerpts';
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const request = new Request(`http://harness${PATH}?status=draft&select=page`);
  const rows = [1, 2].map((n) => ({ value: `excerpt:${id(n)}:1::draft`, id: id(n), label: `Draft number ${n} ${'long'.repeat(20)}` }));
  const content = await container.renderToString(BulkSelection, { locals, request, props: { action: 'recycle', mode: 'page', rows, total: 45, csrf: 'token', checked: false } });
  const inLayout = (slot: string) => container.renderToString(AdminLayout, { props: { title: 'Harness', heading: 'Drafts', csrf: 'x' }, slots: { default: slot }, partial: false, locals, request });
  const purge = await container.renderToString(PurgeRecord, { locals, props: { item: { type: 'topic', id: id(3), label: 'Old topic', revision: 4 }, csrf: 'token', query: '', filter: '' } });
  const binned = await container.renderToString(BulkSelection, { locals, request, props: { action: 'restore', mode: 'page', rows: [1, 2].map((n) => ({ value: `topic:${id(n)}:${n}::`, id: id(n), label: `Recycled ${n}` })), total: 2, csrf: 'token', checked: false } });
  harness = await startHarness({ [PATH]: await inLayout(content), '/admin/recycle': await inLayout(purge), '/admin/bin': await inLayout(binned) });
});
afterAll(async () => { await harness?.close(); });

const narrow = { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true };
const stored = (excerptId: string) => `new Promise((resolve, reject) => { const open = indexedDB.open('commonplace-drafts', 1); open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'key' }); open.onerror = () => reject(new Error('open failed')); open.onsuccess = () => { const write = open.result.transaction('drafts', 'readwrite'); write.objectStore('drafts').put({ key: 'k', adminId: '${ADMIN}', excerptId: '${excerptId}', copy: false }); write.oncomplete = () => { open.result.close(); resolve(true); }; }; })`;

describe('bulk selection in the browser', () => {
  it('counts the selection, asks for confirmation and posts exactly the chosen records', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, PATH, narrow);
    const count = page.locator('[data-bulk-count]');
    const go = page.getByRole('button', { name: 'Move to recycle bin' });
    expect(await count.innerText()).toBe('0 selected');
    expect(await go.isDisabled()).toBe(true);
    expect(await page.locator('main').innerText()).toContain('This page lists 2 of 45 matching records.');
    expect(await page.getByRole('link', { name: 'Select all 45 matching' }).count()).toBe(1);
    await page.getByRole('button', { name: 'Select this page' }).tap();
    expect(await count.innerText()).toBe('2 selected');
    await page.getByRole('button', { name: 'Deselect all' }).tap();
    expect(await count.innerText()).toBe('0 selected');
    await page.locator('input[name="item"]').first().check();
    const dialog = page.locator('dialog.confirm-dialog[open]');
    await go.focus();
    await page.keyboard.press('Enter');
    expect(await dialog.innerText()).toContain('Move 1 record to the recycle bin?');
    const box = (await dialog.boundingBox())!;
    expect(box.x >= 0 && box.x + box.width <= 320 && Math.abs(box.x - (320 - box.x - box.width)) <= 1).toBe(true);
    for (const control of await dialog.locator('button').all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // The safe choice has focus; Escape declines and focus returns to what opened the modal.
    const focused = () => page.evaluate('document.activeElement.textContent');
    expect(await focused()).toBe('Cancel');
    await page.keyboard.press('Escape');
    await expect.poll(() => dialog.count()).toBe(0);
    expect(await focused()).toBe('Move to recycle bin');
    await go.tap();
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    await go.tap();
    await submit(() => dialog.locator('[data-confirm]').tap());
    expect(posts[0]?.getAll('item')).toEqual([`excerpt:${id(1)}:1::draft`]);
    expect(posts[0]?.get('confirmed')).toBe('yes');
    expect(errors).toEqual([]);
    await close();
  });

  it('refuses to recycle a draft with unsent text on this device', async () => {
    const { page, posts, close } = await openPage(harness, PATH, narrow);
    await page.evaluate(stored(id(2)));
    await page.getByRole('button', { name: 'Select this page' }).tap();
    await page.getByRole('button', { name: 'Move to recycle bin' }).tap();
    await expect.poll(() => page.locator('[data-bulk-message]').innerText()).toContain('Unsaved text on this device for: Draft number 2');
    expect(posts).toHaveLength(0);
    await close();
  });

  it('deletes the selection only after the count and typed word, and submits once', async () => {
    const { page, errors, posts, close } = await openPage(harness, '/admin/bin', narrow);
    // An empty reply leaves the page as it is, which is how it looks while the deletion is in progress.
    await page.route('**/admin/bin', (route) => route.request().method() === 'POST' ? route.fulfill({ status: 204 }) : route.fallback());
    const remove = page.getByRole('button', { name: 'Delete selected permanently' });
    const restore = page.getByRole('button', { name: 'Restore selected' });
    const dialog = page.locator('dialog.confirm-dialog[open]');
    expect(await remove.isDisabled()).toBe(true);
    await page.getByRole('button', { name: 'Select this page' }).tap();
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await remove.tap();
    expect(await dialog.innerText()).toContain('Delete 2 records permanently?');
    await dialog.locator('input').fill('delete');
    expect(await dialog.locator('[data-confirm]').isDisabled()).toBe(true);
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    await remove.tap();
    await dialog.locator('input').fill('DELETE');
    const sent = page.waitForRequest((request) => request.method() === 'POST');
    await dialog.locator('[data-confirm]').click({ noWaitAfter: true });
    await sent;
    expect(await remove.isDisabled()).toBe(true);
    expect(await restore.isDisabled()).toBe(true);
    // Neither changing the selection nor forcing a second submit sends anything more.
    await page.evaluate("const form = document.querySelector('.bulk-select'); form.dispatchEvent(new Event('change', { bubbles: true })); form.requestSubmit();");
    expect(await remove.isDisabled()).toBe(true);
    expect(await dialog.count()).toBe(0);
    expect(posts).toHaveLength(1);
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ bulk: 'purge', confirmation: 'DELETE', confirmed: 'yes' });
    expect(posts[0]?.getAll('item')).toHaveLength(2);
    expect(errors).toEqual([]);
    await close();
  });

  it('still restores the selection without the typed word', async () => {
    const { page, posts, submit, close } = await openPage(harness, '/admin/bin', narrow);
    await page.getByRole('button', { name: 'Select this page' }).tap();
    await page.getByRole('button', { name: 'Restore selected' }).tap();
    await submit(() => page.locator('dialog.confirm-dialog[open] [data-confirm]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ bulk: 'restore', confirmation: '' });
    await close();
  });

  it('deletes permanently only after the typed word, and returns focus on cancel', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/recycle', narrow);
    const open = page.getByRole('button', { name: 'Delete permanently: Old topic' });
    const dialog = page.locator('dialog.confirm-dialog[open]');
    const confirm = dialog.locator('[data-confirm]');
    await open.focus();
    await page.keyboard.press('Enter');
    await dialog.locator('input').fill('delete');
    expect(await confirm.isDisabled()).toBe(true);
    await page.keyboard.press('Enter');
    expect(posts).toHaveLength(0);
    await page.keyboard.press('Escape');
    await expect.poll(() => dialog.count()).toBe(0);
    expect(await page.evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Delete permanently: Old topic');
    await open.tap();
    await dialog.locator('input').fill('DELETE');
    await submit(() => confirm.tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ action: 'purge', confirmation: 'DELETE', id: id(3), revision: '4' });
    expect(errors).toEqual([]);
    await close();
  });
});
