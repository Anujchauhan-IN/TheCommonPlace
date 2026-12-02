/**
 * Phase 04.4–04.7 workflows on records this run creates. Changes the database, and briefly publishes marked test text:
 * runs only with E2E_MUTATE=yes and E2E_RUN_ID. Steps share one excerpt and must run in order.
 */
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { accept, anonymous, binRow, body, bulk, compose, createSource, draftStatus, publication, purge, recycleExcerpt, recycleSource, refusedBulk, restoreFromBin, saveDraft, select, visit } from './app.ts';
import { isoToIstInput } from '../../src/lib/publication/state.ts';
import { cleanup } from './cleanup.ts';
import { mutationOptIn } from './config.ts';
import { Ledger } from './ledger.ts';
import { openAuthenticated, requireServer, type Authenticated } from './session.ts';

/** Bodies of the device copies, read in the page. */
const storedCopies = `new Promise((resolve, reject) => { const open = indexedDB.open('commonplace-drafts', 1); open.onerror = () => reject(new Error('open failed')); open.onsuccess = () => { const all = open.result.transaction('drafts').objectStore('drafts').getAll(); all.onsuccess = () => { open.result.close(); resolve(all.result.filter((record) => record.copy).map((record) => record.snapshot.body)); }; }; })`;

const mutation = mutationOptIn();
if (!mutation) console.log('Database-changing workflows are SKIPPED. They need E2E_MUTATE=yes and E2E_RUN_ID.');

describe.skipIf(!mutation)('editorial workflows (creates and removes records)', () => {
  const ledger = new Ledger(mutation ?? { runId: 'unused', marker: 'unused' });
  const { marker } = ledger;
  let browser: Browser;
  let session: Authenticated;
  let id = '';
  let publicPath = '';
  const edit = () => `/admin/excerpts/${id}/edit`;
  const versions = () => session.page.locator('.history-list > li');
  const history = () => visit(session.page, `/admin/excerpts/${id}/history`);
  const nextYear = new Date().getFullYear() + 1;

  beforeAll(async () => { await requireServer(); browser = await launchChromium(); session = await openAuthenticated(browser); });
  afterAll(async () => {
    try {
      if (!session) return;
      const left = await cleanup(session.page, ledger);
      if (left.length) throw new Error(`Cleanup incomplete: ${left.join(', ')}. Run \`npm run e2e:cleanup\` with the same E2E_RUN_ID.`);
    } finally { await session?.close(); await browser?.close(); }
  });

  it('autosaves without history, survives a reload, and Save draft returns to Drafts', async () => {
    const { page } = session;
    id = await compose(page, ledger, 'main', 'first passage');
    await history();
    expect(await versions().count()).toBe(0);
    await visit(page, edit());
    expect(await body(page).inputValue()).toBe(`${marker} first passage`);
    await saveDraft(page);
    expect(await page.locator('.admin-inline-notice').innerText()).toContain('Draft saved');
    await history();
    expect(await versions().count()).toBe(1);
    expect(await versions().first().innerText()).toContain('Created');
    await visit(page, edit());
    await saveDraft(page);
    await history();
    expect(await versions().count(), 'an identical save creates no version').toBe(1);
  });

  it('keeps text on the device while offline and resumes by itself', async () => {
    const { page, context } = session;
    await visit(page, edit());
    await context.setOffline(true);
    try {
      await body(page).fill(`${marker} second passage`);
      await draftStatus(page, 'Saved on this device');
    } finally { await context.setOffline(false); }
    await draftStatus(page, 'Saved');
  });

  it('publishes, keeps edits private until published, unpublishes, schedules and returns to draft', async () => {
    const { page } = session;
    await visit(page, edit());
    publicPath = (await publication(page, 'publish_now')) ?? '';
    expect(publicPath).toMatch(/^\/excerpts\//);
    expect((await anonymous(browser, publicPath)).text).toContain(`${marker} second passage`);
    await body(page).fill(`${marker} third passage`);
    await draftStatus(page, 'Saved');
    expect((await anonymous(browser, publicPath)).text).not.toContain('third passage');
    await publication(page, 'publish_changes');
    expect((await anonymous(browser, publicPath)).text).toContain(`${marker} third passage`);
    await publication(page, 'unpublish');
    expect((await anonymous(browser, publicPath)).status).toBe(404);
    await publication(page, 'schedule', `${nextYear}-06-01T09:00`);
    expect(await page.locator('.publication__status').innerText()).toContain('Scheduled for');
    expect((await anonymous(browser, publicPath)).status).toBe(404);
    await publication(page, 'reschedule', `${nextYear}-07-01T09:00`);
    expect(await page.locator('.publication__status').innerText()).toContain('Jul');
    await publication(page, 'return_to_draft');
    expect(await page.locator('.publication__status').innerText()).toContain('Draft');
  });

  it('compares and restores a version into a private copy, keeping the replaced text', async () => {
    const { page } = session;
    await visit(page, edit());
    await body(page).fill(`${marker} unpublished edit`);
    await draftStatus(page, 'Saved');
    await history();
    await versions().last().getByRole('link', { name: 'Compare with current' }).click();
    await page.waitForURL(/\/compare\?/);
    expect(await page.locator('.history-diff').first().innerText()).toContain('first passage');
    await history();
    await versions().last().getByRole('button', { name: 'Restore' }).click();
    await Promise.all([page.waitForURL(/\/edit\?restored=/, { timeout: 45_000 }), accept(page)]);
    await page.waitForLoadState('networkidle');
    expect(await body(page).inputValue()).toBe(`${marker} first passage`);
    await page.locator('[data-draft-copies] li', { hasText: 'kept copy' }).waitFor();
    // The list shows the title; the replaced passage itself is read from the stored copy.
    expect(await page.evaluate(storedCopies)).toContain(`${marker} unpublished edit`);
    expect((await anonymous(browser, publicPath)).status).toBe(404);
  });

  it('recycles a published excerpt and restores it without publishing', async () => {
    const { page } = session;
    await visit(page, edit());
    publicPath = (await publication(page, 'publish_now')) ?? publicPath;
    expect((await anonymous(browser, publicPath)).status).toBe(200);
    await recycleExcerpt(page, ledger, id);
    expect((await anonymous(browser, publicPath)).status).toBe(404);
    expect(await (await binRow(page, 'excerpt', id, marker)).count()).toBe(1);
    await restoreFromBin(page, 'excerpt', id, marker);
    await visit(page, `/admin/excerpts/${id}`);
    expect(await page.locator('.admin-record-state').innerText()).toMatch(/unpublished/i);
    expect((await anonymous(browser, publicPath)).status).toBe(404);
  });

  it('recycles a scheduled excerpt, cancelling the schedule', async () => {
    const { page } = session;
    await visit(page, edit());
    await publication(page, 'schedule', `${nextYear}-06-01T09:00`);
    await recycleExcerpt(page, ledger, id);
    await restoreFromBin(page, 'excerpt', id, marker);
    await visit(page, `/admin/excerpts/${id}`);
    expect(await page.locator('.admin-record-state').innerText()).toMatch(/unpublished/i);
  });

  it('deletes a draft from the Drafts directory and restores it as a draft', async () => {
    const { page } = session;
    const second = await compose(page, ledger, 'row', 'row passage');
    await saveDraft(page);
    await visit(page, `/admin/excerpts?${new URLSearchParams({ status: 'draft', q: marker })}`);
    await page.locator('li', { has: page.locator(`a[href="/admin/excerpts/${second}"]`) }).locator('[data-recycle-draft] button').click();
    await Promise.all([page.waitForURL(/deleted=1/, { timeout: 45_000 }), accept(page)]);
    await restoreFromBin(page, 'excerpt', second, marker);
    await visit(page, `/admin/excerpts/${second}`);
    expect(await page.locator('.admin-record-state').innerText()).toMatch(/draft/i);
  });

  it('recycles two drafts together and restores them together as drafts', async () => {
    const { page } = session;
    const saved = await compose(page, ledger, 'bulk-saved', 'bulk saved passage');
    await saveDraft(page);
    const unsaved = await compose(page, ledger, 'bulk-new', 'bulk never saved passage');
    // Leave the editor first, so its acknowledged device buffer is settled.
    await visit(page, '/admin');
    await bulk(page, ledger, `/admin/excerpts?${new URLSearchParams({ status: 'draft', q: marker, select: 'page' })}`, [saved, unsaved]);
    for (const draft of [saved, unsaved]) expect(await (await binRow(page, 'excerpt', draft, marker)).count()).toBe(1);
    await bulk(page, ledger, `/admin/recycle?${new URLSearchParams({ type: 'excerpt', q: marker, select: 'page' })}`, [saved, unsaved]);
    for (const draft of [saved, unsaved]) {
      await visit(page, `/admin/excerpts/${draft}`);
      expect(await page.locator('.admin-record-state').innerText()).toMatch(/draft/i);
    }
  });

  it('bulk recycles sources from their directory', async () => {
    const { page } = session;
    const first = await createSource(page, ledger, 'topic', 'bulk-topic-a');
    const other = await createSource(page, ledger, 'topic', 'bulk-topic-b');
    await bulk(page, ledger, `/admin/topics?${new URLSearchParams({ q: marker, select: 'page' })}`, [first, other]);
    for (const topic of [first, other]) expect(await (await binRow(page, 'topic', topic, marker)).count()).toBe(1);
  });

  it('refuses a stale bulk recycle and restore whole, keeping the selection', async () => {
    const { page, context } = session;
    const kept = await compose(page, ledger, 'stale-kept', 'stale kept passage');
    await saveDraft(page);
    const changed = await compose(page, ledger, 'stale-changed', 'stale changed passage');
    await saveDraft(page);
    const both = [kept, changed].sort();
    const inBin = async (draft: string) => (await binRow(other, 'excerpt', draft, marker)).count();
    await visit(page, `/admin/excerpts?${new URLSearchParams({ status: 'draft', q: marker, select: 'page' })}`);
    await select(page, ledger, both);
    const other = await context.newPage();
    try {
      // The draft changes elsewhere after the selection page was loaded.
      await visit(other, `/admin/excerpts/${changed}/edit`);
      await body(other).fill(`${marker} changed elsewhere`);
      await draftStatus(other, 'Saved');
      await visit(other, '/admin');
      const recycle = await refusedBulk(page);
      expect(recycle.message).toContain('stale-changed');
      expect(recycle.checked).toEqual(both);
      for (const draft of both) expect(await inBin(draft), 'nothing was recycled').toBe(0);

      await bulk(page, ledger, `/admin/excerpts?${new URLSearchParams({ status: 'draft', q: marker, select: 'page' })}`, both);
      await visit(page, `/admin/recycle?${new URLSearchParams({ type: 'excerpt', q: marker, select: 'page' })}`);
      await select(page, ledger, both);
      await restoreFromBin(other, 'excerpt', changed, marker);
      const restore = await refusedBulk(page);
      // The record that is no longer in the bin cannot be listed again; the other stays selected.
      expect(restore.checked).toEqual([kept]);
      expect(await inBin(kept), 'nothing was restored').toBe(1);
    } finally { await other.close(); }
  });

  it('refuses a bulk recycle that includes a referenced source, keeping the selection', async () => {
    const { page } = session;
    const used = await createSource(page, ledger, 'book', 'bulk-used');
    const free = await createSource(page, ledger, 'book', 'bulk-free');
    await createSource(page, ledger, 'edition', 'bulk-edition', async (form) => { await form.locator('select[name="book_id"]').selectOption(used); });
    await visit(page, `/admin/books?${new URLSearchParams({ q: marker, select: 'page' })}`);
    await select(page, ledger, [used, free]);
    const refusal = await refusedBulk(page);
    expect(refusal.message).toContain('bulk-used');
    expect(refusal.checked).toEqual([used, free].sort());
    for (const book of [used, free]) expect(await (await binRow(page, 'book', book, marker)).count(), 'nothing was recycled').toBe(0);
  });

  it('recycles, restores and permanently deletes a topic, only with the typed word', async () => {
    const { page } = session;
    const topic = await createSource(page, ledger, 'topic', 'topic');
    await recycleSource(page, ledger, 'topic', topic);
    await restoreFromBin(page, 'topic', topic, marker);
    await recycleSource(page, ledger, 'topic', topic);
    const row = await binRow(page, 'topic', topic, marker);
    await row.locator('button.recycle-list__delete').click();
    await page.locator('dialog.confirm-dialog[open] input[name="typed"]').fill('delete');
    expect(await page.locator('dialog.confirm-dialog[open] [data-confirm]').isDisabled()).toBe(true);
    await page.keyboard.press('Escape');
    expect(await (await binRow(page, 'topic', topic, marker)).count(), 'a wrong word deletes nothing').toBe(1);
    // Permanent deletion of every record from this run happens in cleanup, with the typed word.
  });

  it('cycles an author, book and edition through the bin and refuses while one is in use', async () => {
    const { page } = session;
    const author = await createSource(page, ledger, 'author', 'author');
    const book = await createSource(page, ledger, 'book', 'book');
    const edition = await createSource(page, ledger, 'edition', 'edition', async (form) => { await form.locator('select[name="book_id"]').selectOption(book); });
    // The related counts in the directories come from the database, so they are read on records known to exist.
    for (const [section, expected] of [['authors', /0 books · 0 excerpts · Updated \d/], ['books', /0 excerpts · Updated \d/]] as const) {
      await visit(page, `/admin/${section}?${new URLSearchParams({ q: marker })}`);
      expect(await page.locator('.admin-record-list li > a').first().innerText(), section).toMatch(expected);
    }
    await visit(page, `/admin/books/${book}`);
    expect(await page.getByRole('button', { name: 'Move to recycle bin' }).isDisabled(), 'a book with an edition cannot be recycled').toBe(true);
    for (const [type, id] of [['edition', edition], ['book', book], ['author', author]] as const) {
      await recycleSource(page, ledger, type, id);
      // An edition returns to its book; other sources return to their directory.
      expect(new URL(page.url()).pathname, type).toBe(type === 'edition' ? `/admin/books/${book}/edit` : `/admin/${type}s`);
      expect(await (await binRow(page, type, id, marker)).count(), type).toBe(1);
      await restoreFromBin(page, type, id, marker);
      await visit(page, `/admin/${type}s/${id}`);
      expect(await page.locator('.admin-record-state').innerText(), type).toMatch(/active/i);
      // A book stays protected while any edition of it exists, even a recycled one, so the edition is removed first.
      if (type === 'edition') {
        await recycleSource(page, ledger, type, id);
        await visit(page, `/admin/books/${book}`);
        expect(await page.getByRole('button', { name: 'Move to recycle bin' }).isDisabled(), 'a recycled edition still protects its book').toBe(true);
        await purge(page, ledger, type, id);
        ledger.forget(id);
      }
    }
  });

  it('manages editions on the book editing page and returns edition pages to the book', async () => {
    const { page } = session;
    const book = await createSource(page, ledger, 'book', 'editions-book');
    const bookPath = `/admin/books/${book}/edit`;
    const name = `${marker} managed-edition`;
    const returned = async (saved: string, act: () => Promise<unknown>) => {
      await Promise.all([page.waitForURL((address) => address.pathname === bookPath && address.searchParams.get('saved') === saved && address.hash === '#editions', { timeout: 60_000 }), act()]);
      await page.waitForLoadState('networkidle');
    };
    await visit(page, bookPath);
    await page.locator('.book-editions__new > summary').click();
    await page.locator('.book-editions__new input[name="title"]').fill(name);
    await returned('created', () => page.getByRole('button', { name: 'Create edition' }).click({ timeout: 60_000 }));
    const row = page.locator('#editions li[data-edition-id]', { hasText: name });
    const edition = (await row.getAttribute('data-edition-id')) ?? '';
    ledger.add('edition', edition);

    await row.locator('details > summary').click();
    await row.locator('input[name="translator"]').fill('Marked translator');
    await returned('updated', () => row.getByRole('button', { name: 'Save edition' }).click({ timeout: 60_000 }));
    expect(await row.locator('.book-editions__summary').innerText()).toContain('Marked translator');

    await row.getByRole('button', { name: /^Move to recycle bin/ }).click({ timeout: 60_000 });
    await returned('recycled', () => accept(page));
    await page.locator('#editions summary', { hasText: 'Recycled editions' }).click();
    await returned('restored', () => page.getByRole('button', { name: `Restore edition: ${name}` }).click({ timeout: 60_000 }));

    // The standalone edition pages stay usable and lead back to the book.
    await visit(page, `/admin/editions/${edition}/edit`);
    await returned('updated', () => page.getByRole('button', { name: 'Save changes' }).click({ timeout: 60_000 }));
    await visit(page, `/admin/editions/${edition}`);
    await page.getByRole('button', { name: 'Move to recycle bin' }).click({ timeout: 60_000 });
    await returned('recycled', () => accept(page));
    await visit(page, `/admin/editions/${edition}`);
    await page.getByRole('button', { name: 'Restore record' }).click({ timeout: 60_000 });
    await returned('restored', () => accept(page));
  });

  it('recovers text typed offline after the page is closed', async () => {
    const { page, context } = session;
    const third = await compose(page, ledger, 'recover', 'saved before going offline');
    await saveDraft(page);
    const writing = await context.newPage();
    await visit(writing, `/admin/excerpts/${third}/edit`);
    await writing.locator('[data-excerpt-editor][data-autosave]').waitFor();
    await context.setOffline(true);
    try {
      await body(writing).fill(`${marker} typed with no connection`);
      await draftStatus(writing, 'Saved on this device');
      await writing.close();
    } finally { await context.setOffline(false); }
    const reopened = await context.newPage();
    await visit(reopened, `/admin/excerpts/${third}/edit`);
    await reopened.locator('[data-draft-restore]').click();
    await draftStatus(reopened, 'Saved');
    expect(await body(reopened).inputValue()).toBe(`${marker} typed with no connection`);
    await reopened.close();
  });

  it('shows a schedule that has come due as live, with no job', async () => {
    const { page } = session;
    await compose(page, ledger, 'due', 'due passage');
    // The next whole minute at least 90 seconds ahead.
    const due = Math.ceil((Date.now() + 90_000) / 60_000) * 60_000;
    await publication(page, 'schedule', isoToIstInput(new Date(due).toISOString()));
    const slugPage = await page.locator('input[name="slug"]').inputValue();
    expect((await anonymous(browser, `/excerpts/${slugPage}`)).status).toBe(404);
    await new Promise((resolve) => setTimeout(resolve, due - Date.now() + 5_000));
    expect((await anonymous(browser, `/excerpts/${slugPage}`)).status).toBe(200);
    await page.reload({ waitUntil: 'networkidle' });
    expect(await page.locator('.publication__status').innerText()).toContain('Live since');
    expect(await page.locator('[data-publication-action="reschedule"]').count()).toBe(0);
  });
});
