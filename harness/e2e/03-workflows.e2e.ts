/**
 * Phase 04.4–04.7 workflows on records this run creates. Changes the database, and briefly publishes marked test text:
 * runs only with E2E_MUTATE=yes and E2E_RUN_ID. Steps share one excerpt and must run in order.
 */
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { anonymous, binRow, body, compose, createSource, draftStatus, publication, purge, recycleExcerpt, recycleSource, restoreFromBin, saveDraft, visit } from './app.ts';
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
    page.once('dialog', (prompt) => { void prompt.accept(); });
    await Promise.all([page.waitForURL(/\/edit\?restored=/, { timeout: 45_000 }), versions().last().getByRole('button', { name: 'Restore' }).click()]);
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
    page.once('dialog', (prompt) => { void prompt.accept(); });
    await Promise.all([page.waitForURL(/deleted=1/, { timeout: 45_000 }), page.locator('li', { has: page.locator(`a[href="/admin/excerpts/${second}"]`) }).locator('[data-recycle-draft] button').click()]);
    await restoreFromBin(page, 'excerpt', second, marker);
    await visit(page, `/admin/excerpts/${second}`);
    expect(await page.locator('.admin-record-state').innerText()).toMatch(/draft/i);
  });

  it('recycles, restores and permanently deletes a topic, only with the typed word', async () => {
    const { page } = session;
    const topic = await createSource(page, ledger, 'topic', 'topic');
    await recycleSource(page, ledger, 'topic', topic);
    await restoreFromBin(page, 'topic', topic, marker);
    await recycleSource(page, ledger, 'topic', topic);
    const row = await binRow(page, 'topic', topic, marker);
    await row.locator('.recycle-list__delete > summary').click();
    await row.locator('input[name="confirmation"]').fill('delete');
    await row.locator('.recycle-list__delete button[type="submit"]').click();
    expect(await (await binRow(page, 'topic', topic, marker)).count(), 'a wrong word deletes nothing').toBe(1);
    // Permanent deletion of every record from this run happens in cleanup, with the typed word.
  });

  it('cycles an author, book and edition through the bin and refuses while one is in use', async () => {
    const { page } = session;
    const author = await createSource(page, ledger, 'author', 'author');
    const book = await createSource(page, ledger, 'book', 'book');
    const edition = await createSource(page, ledger, 'edition', 'edition', async (form) => { await form.locator('select[name="book_id"]').selectOption(book); });
    await visit(page, `/admin/books/${book}`);
    expect(await page.getByRole('button', { name: 'Move to recycling bin' }).isDisabled(), 'a book with an edition cannot be recycled').toBe(true);
    for (const [type, id] of [['edition', edition], ['book', book], ['author', author]] as const) {
      await recycleSource(page, ledger, type, id);
      expect(await (await binRow(page, type, id, marker)).count(), type).toBe(1);
      await restoreFromBin(page, type, id, marker);
      await visit(page, `/admin/${type}s/${id}`);
      expect(await page.locator('.admin-record-state').innerText(), type).toMatch(/active/i);
      // A book stays protected while any edition of it exists, even a recycled one, so the edition is removed first.
      if (type === 'edition') {
        await recycleSource(page, ledger, type, id);
        await visit(page, `/admin/books/${book}`);
        expect(await page.getByRole('button', { name: 'Move to recycling bin' }).isDisabled(), 'a recycled edition still protects its book').toBe(true);
        await purge(page, ledger, type, id);
        ledger.forget(id);
      }
    }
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
