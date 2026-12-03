/**
 * Bulk permanent deletion. Creates its own records, recycles them and deletes only those.
 * A referenced source cannot be recycled, so the interface never puts a record and its dependency in the bin together;
 * dependency refusal and mid-batch rollback are covered by supabase/tests/phase05_bulk_purge.sql instead.
 * Runs only with E2E_MUTATE=yes and E2E_RUN_ID. Steps run in order.
 */
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { accept, compose, createSource, recycleExcerpt, recycleSource, restoreFromBin, saveDraft, select, visit } from './app.ts';
import { cleanup } from './cleanup.ts';
import { mutationOptIn } from './config.ts';
import { Ledger, sectionFor, type RecordType } from './ledger.ts';
import { openAuthenticated, requireServer, type Authenticated } from './session.ts';

const mutation = mutationOptIn();
const SLOW = 1_800_000;

describe.skipIf(!mutation)('bulk permanent deletion (creates and deletes its own records)', { timeout: SLOW }, () => {
  const ledger = new Ledger(mutation ?? { runId: 'unused', marker: 'unused' });
  const { marker } = ledger;
  const ids = { author: '', book: '', edition: '', topic: '', spare: '', excerpt: '' };
  /** Stays active: it only holds the edition, because an edition needs a book. */
  let parent = '';
  const types: Record<keyof typeof ids, RecordType> = { author: 'author', book: 'book', edition: 'edition', topic: 'topic', spare: 'topic', excerpt: 'excerpt' };
  let browser: Browser;
  let session: Authenticated;

  /** The bin filtered to this run, in selection mode. Nothing else may ever be listed. */
  const openBin = async (mode: 'page' | 'all' = 'page') => {
    await visit(session.page, `/admin/recycle?${new URLSearchParams({ q: marker, select: mode })}`);
    for (const id of await listed()) expect(ledger.includes(id), 'only records of this run are listed').toBe(true);
  };
  const listed = () => session.page.locator('input[name="item"]').evaluateAll((boxes) => boxes.map((box) => box.getAttribute('data-record') ?? '').sort());
  const checked = () => session.page.locator('input[name="item"]:checked').evaluateAll((boxes) => boxes.map((box) => box.getAttribute('data-record') ?? '').sort());
  const sorted = (...keys: (keyof typeof ids)[]) => keys.map((key) => ids[key]).sort();
  const everything = () => sorted('author', 'book', 'edition', 'topic', 'spare', 'excerpt');
  const dialog = () => session.page.locator('dialog.confirm-dialog[open]');
  const remove = () => session.page.getByRole('button', { name: 'Delete selected permanently' });
  /** Confirms deletion only when exactly the expected records of this run are checked. */
  const confirmDeletion = async (...keys: (keyof typeof ids)[]) => {
    expect(await checked()).toEqual(sorted(...keys));
    for (const id of await checked()) expect(ledger.includes(id)).toBe(true);
    await remove().click({ timeout: 60_000 });
    expect(await dialog().innerText()).toContain(`Delete ${keys.length} ${keys.length === 1 ? 'record' : 'records'} permanently?`);
    await dialog().locator('input[name="typed"]').fill('DELETE');
    await Promise.all([session.page.waitForResponse((reply) => reply.request().method() === 'POST', { timeout: 120_000 }), accept(session.page)]);
    await session.page.waitForLoadState('networkidle');
  };
  const refusal = async () => {
    const notice = session.page.locator('.admin-inline-notice[role="alert"]');
    await notice.waitFor({ timeout: 120_000 });
    return notice.innerText();
  };
  beforeAll(async () => {
    await requireServer();
    browser = await launchChromium();
    session = await openAuthenticated(browser);
    const { page } = session;
    ids.author = await createSource(page, ledger, 'author', 'author');
    ids.book = await createSource(page, ledger, 'book', 'book');
    parent = await createSource(page, ledger, 'book', 'parent');
    ids.edition = await createSource(page, ledger, 'edition', 'edition', async (form) => { await form.locator('select[name="book_id"]').selectOption(parent); });
    ids.topic = await createSource(page, ledger, 'topic', 'topic');
    ids.spare = await createSource(page, ledger, 'topic', 'spare');
    ids.excerpt = await compose(page, ledger, 'excerpt', 'passage');
    await saveDraft(page);
    await recycleExcerpt(page, ledger, ids.excerpt);
    for (const key of ['spare', 'topic', 'edition', 'book', 'author'] as const) await recycleSource(page, ledger, types[key] as Exclude<RecordType, 'excerpt'>, ids[key]);
  }, SLOW);

  afterAll(async () => {
    try {
      if (!session) return;
      const left = await cleanup(session.page, ledger);
      if (left.length) throw new Error(`Cleanup incomplete: ${left.join(', ')}. Run \`npm run e2e:cleanup\` with the same E2E_RUN_ID.`);
    } finally { await session?.close(); await browser?.close(); }
  }, SLOW);

  it('selects, deselects and cancels without deleting anything', async () => {
    const { page } = session;
    await openBin('all');
    expect(await listed()).toEqual(everything());
    await openBin();
    expect(await listed()).toEqual(everything());
    expect(await remove().isDisabled()).toBe(true);
    await page.getByRole('button', { name: 'Select this page' }).click();
    expect(await page.locator('[data-bulk-count]').innerText()).toBe('6 selected');
    await page.getByRole('button', { name: 'Deselect all' }).click();
    expect(await remove().isDisabled()).toBe(true);
    await select(page, ledger, [ids.spare, ids.topic]);
    await remove().click();
    await dialog().locator('input[name="typed"]').fill('delete');
    expect(await dialog().locator('[data-confirm]').isDisabled()).toBe(true);
    await dialog().locator('[data-cancel]').click();
    expect(await checked()).toEqual(sorted('spare', 'topic'));
    await page.getByRole('link', { name: 'Cancel selection' }).click();
    await page.waitForURL((address) => !address.searchParams.has('select'));
    expect(await page.locator('input[name="item"]').count()).toBe(0);
    await openBin();
    expect(await listed()).toEqual(everything());
  });

  it('refuses the whole selection when one record was restored meanwhile', async () => {
    const { page, context } = session;
    await openBin();
    await select(page, ledger, [ids.excerpt, ids.spare]);
    const other = await context.newPage();
    try { await restoreFromBin(other, 'topic', ids.spare, marker); } finally { await other.close(); }
    await confirmDeletion('excerpt', 'spare');
    expect(await refusal()).toContain('nothing was deleted');
    expect((await visit(page, `/admin/excerpts/${ids.excerpt}`))?.status()).toBe(200);
    await recycleSource(page, ledger, 'topic', ids.spare);
  });

  it('deletes all five record types together, then shows a refreshed list with nothing selected', async () => {
    const { page } = session;
    await openBin();
    await page.getByRole('button', { name: 'Select this page' }).click();
    await confirmDeletion('author', 'book', 'edition', 'topic', 'spare', 'excerpt');
    await page.waitForURL((address) => address.searchParams.has('done'), { timeout: 120_000 });
    expect(new URL(page.url()).searchParams.has('select')).toBe(false);
    expect(await page.locator('.admin-inline-notice').innerText()).toBe('6 records deleted permanently.');
    expect(await page.locator('input[name="item"]').count()).toBe(0);
    await visit(page, `/admin/recycle?${new URLSearchParams({ q: marker })}`);
    expect(await page.locator('.recycle-list > li').count()).toBe(0);
    for (const key of Object.keys(ids) as (keyof typeof ids)[]) {
      expect((await visit(page, `/admin/${sectionFor(types[key])}/${ids[key]}`))?.status(), key).toBe(404);
      ledger.forget(ids[key]);
    }
    expect((await visit(page, `/admin/books/${parent}`))?.status(), 'a record outside the selection is untouched').toBe(200);
  });
});
