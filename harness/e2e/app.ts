/** Interactions through the application interface only: no direct database or API writes. */
import type { Browser, Locator, Page } from '@playwright/test';
import { targetOrigin } from './config.ts';
import { sectionFor, type Ledger, type RecordType, type SourceType } from './ledger.ts';
import { VIEWPORT } from './session.ts';

export const url = (path: string) => `${targetOrigin()}${path}`;
export const visit = async (page: Page, path: string) => {
  const response = await page.goto(url(path), { waitUntil: 'networkidle' });
  if (new URL(page.url()).pathname.startsWith('/admin/login')) throw new Error('The administrator session ended during the run.');
  return response;
};

export const body = (page: Page) => page.locator('textarea[name="body"]');
export const draftStatus = (page: Page, text: string) => page.locator('[data-draft-status]', { hasText: new RegExp(`^${text}$`) }).waitFor({ timeout: 45_000 });

/** Composes a new excerpt. Its identifier is recorded before anything is typed. */
export async function compose(page: Page, ledger: Ledger, name: string, text: string): Promise<string> {
  await visit(page, '/admin/excerpts/new');
  const id = await page.locator('input[name="excerpt_id"]').inputValue();
  ledger.add('excerpt', id);
  await page.locator('input[name="title"]').fill(`${ledger.marker} ${name}`);
  await body(page).fill(`${ledger.marker} ${text}`);
  await draftStatus(page, 'Saved');
  return id;
}

export async function saveDraft(page: Page): Promise<void> {
  try {
    await Promise.all([
      page.waitForURL((address) => address.pathname === '/admin/excerpts' && address.searchParams.get('status') === 'draft', { timeout: 180_000 }),
      // A save can take longer than the default action timeout on this device; the click waits as long as the redirect.
      page.locator('.excerpt-editor__toolbar button[value="save"]').click({ timeout: 180_000 }),
    ]);
  } catch (error) {
    // Says whether the save was refused or only slow.
    const notices = await page.locator('.admin-inline-notice, [data-draft-status]').allInnerTexts().catch(() => []);
    throw new Error(`Save draft did not return to Drafts. The page says: ${notices.join(' | ') || 'nothing'}`, { cause: error });
  }
}

/** Presses the confirm button of the application's modal. */
export const accept = (page: Page) => page.locator('dialog.confirm-dialog[open] [data-confirm]').click({ timeout: 60_000 });

const dialog = (page: Page) => page.locator('dialog.publication-dialog[open]');
/** Chooses a publication action, confirms it and waits for success. `time` is IST `YYYY-MM-DDTHH:mm`. Returns the public link, if offered. */
export async function publication(page: Page, action: string, time?: string): Promise<string | null> {
  const button = page.locator(`.publication [data-publication-action="${action}"]`);
  if (!await button.isVisible()) await page.locator('.publication-menu > summary').click();
  await button.click();
  await dialog(page).waitFor({ timeout: 45_000 });
  if (time) await dialog(page).locator('input[type="datetime-local"]').fill(time);
  await dialog(page).locator('button[type="submit"]').click();
  const done = dialog(page).getByRole('button', { name: 'Done' });
  await done.waitFor({ timeout: 45_000 });
  const link = dialog(page).locator('.publication-dialog__link');
  const href = await link.count() ? await link.getAttribute('href') : null;
  await Promise.all([page.waitForEvent('load', { timeout: 45_000 }), done.click()]);
  await page.waitForLoadState('networkidle');
  return href;
}

/** What an anonymous visitor receives, in a context that holds no session. */
export async function anonymous(browser: Browser, path: string): Promise<{ status: number; text: string }> {
  const context = await browser.newContext(VIEWPORT);
  try {
    const page = await context.newPage();
    const response = await page.goto(url(path), { waitUntil: 'domcontentloaded' });
    return { status: response?.status() ?? 0, text: await page.locator('body').innerText() };
  } finally { await context.close(); }
}

/** The recycle-bin row for exactly this identifier, found by the run marker. */
export async function binRow(page: Page, type: RecordType, id: string, marker: string): Promise<Locator> {
  await visit(page, `/admin/recycle?${new URLSearchParams({ type, q: marker })}`);
  return page.locator('.recycle-list > li').filter({ has: page.locator(`input[name="id"][value="${id}"]`) });
}
export async function restoreFromBin(page: Page, type: RecordType, id: string, marker: string): Promise<void> {
  const row = await binRow(page, type, id, marker);
  await Promise.all([page.waitForURL((address) => address.searchParams.has('done'), { timeout: 45_000 }), row.getByRole('button', { name: /^Restore / }).click()]);
}

/** Refuses anything the run did not create or that does not carry its marker. */
export function guard(ledger: Ledger, id: string, shown: string): void {
  if (!ledger.includes(id) || !shown.includes(ledger.marker)) throw new Error('Refusing to remove a record this run did not create.');
}

export async function purge(page: Page, ledger: Ledger, type: RecordType, id: string): Promise<void> {
  const row = await binRow(page, type, id, ledger.marker);
  guard(ledger, id, await row.innerText());
  await row.locator('button.recycle-list__delete').click();
  await page.locator('dialog.confirm-dialog[open] input[name="typed"]').fill('DELETE');
  await Promise.all([page.waitForURL((address) => address.searchParams.has('done'), { timeout: 45_000 }), accept(page)]);
}

/** Moves an active excerpt to the bin with whichever control its state offers. */
export async function recycleExcerpt(page: Page, ledger: Ledger, id: string): Promise<void> {
  await visit(page, `/admin/excerpts/${id}`);
  guard(ledger, id, await page.locator('main').innerText());
  const offer = page.locator('details.excerpt-recycle');
  if (await offer.count()) {
    await offer.locator('summary').click();
    await offer.locator('input[name="confirmed"]').check();
    await Promise.all([page.waitForURL((address) => address.pathname === '/admin/excerpts' && address.searchParams.has('recycled'), { timeout: 45_000 }), offer.locator('button[type="submit"]').click()]);
    return;
  }
  await page.locator('[data-recycle-draft] button').click({ timeout: 60_000 });
  await Promise.all([page.waitForURL((address) => address.searchParams.has('deleted'), { timeout: 60_000 }), accept(page)]);
}

export async function recycleSource(page: Page, ledger: Ledger, type: SourceType, id: string): Promise<void> {
  await visit(page, `/admin/${sectionFor(type)}/${id}`);
  guard(ledger, id, await page.locator('main').innerText());
  await page.getByRole('button', { name: 'Move to recycle bin' }).click({ timeout: 60_000 });
  await Promise.all([page.waitForURL((address) => address.searchParams.get('saved') === 'recycled', { timeout: 60_000 }), accept(page)]);
}

/** Creates a source through its form and records the identifier of exactly the record carrying this name. */
export async function createSource(page: Page, ledger: Ledger, type: SourceType, label: string, fill?: (page: Page) => Promise<void>): Promise<string> {
  const name = `${ledger.marker} ${label}`;
  const section = sectionFor(type);
  await visit(page, `/admin/${section}/new`);
  await page.locator(`main input[name="${type === 'book' || type === 'edition' ? 'title' : 'name'}"]`).first().fill(name);
  await fill?.(page);
  await Promise.all([page.waitForURL(/saved=created/, { timeout: 60_000 }), page.getByRole('button', { name: `Create ${type}` }).click({ timeout: 60_000 })]);
  await visit(page, `/admin/${section}?${new URLSearchParams({ q: ledger.marker })}`);
  const href = await page.locator(`main a[href^="/admin/${section}/"]`, { hasText: name }).first().getAttribute('href');
  const id = href?.split('/')[3] ?? '';
  ledger.add(type, id);
  return id;
}

/** Selects exactly these records in a directory's selection mode and confirms the bulk action. */
export async function bulk(page: Page, ledger: Ledger, path: string, ids: string[]): Promise<void> {
  await visit(page, path);
  await select(page, ledger, ids);
  // Moving to the bin and restoring need no confirmation; the page answers with a notice and a list read again.
  await page.locator('.bulk-select__submit:not([data-purge-selected])').click({ timeout: 60_000 });
  await page.locator('.admin-inline-notice', { hasText: /moved to the recycle bin|restored/ }).waitFor({ timeout: 60_000 });
}

/** Checks exactly these records on the selection page already open. */
export async function select(page: Page, ledger: Ledger, ids: string[]): Promise<void> {
  for (const id of ids) {
    const box = page.locator(`input[name="item"][data-record="${id}"]`);
    guard(ledger, id, await page.locator('.bulk-select li', { has: box }).innerText());
    await box.check();
  }
}

/** Runs a bulk action in which some record is skipped; returns the notice and the identifiers still checked. */
export async function refusedBulk(page: Page): Promise<{ message: string; checked: string[] }> {
  await page.locator('.bulk-select__submit:not([data-purge-selected])').click({ timeout: 60_000 });
  const notice = page.locator('.admin-inline-notice', { hasText: /skipped/ });
  await notice.waitFor({ timeout: 60_000 });
  const checked = await page.locator('input[name="item"]:checked').evaluateAll((boxes) => boxes.map((box) => box.getAttribute('data-record') ?? ''));
  return { message: await notice.innerText(), checked: checked.sort() };
}
