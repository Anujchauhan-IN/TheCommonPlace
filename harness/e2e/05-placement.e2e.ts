/**
 * Phase 05.2 homepage placement shortcuts. Changes the saved homepage, then restores it and removes its records.
 * Runs only with E2E_MUTATE=yes and E2E_RUN_ID. Steps run in order.
 */
import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { accept, anonymous, compose, createSource, draftStatus, publication, saveDraft, url, visit } from './app.ts';
import { cleanup } from './cleanup.ts';
import { mutationOptIn } from './config.ts';
import { keepSnapshot, openEditor, readEditor, restoreHomepage } from './homepage.ts';
import { Ledger } from './ledger.ts';
import { openAuthenticated, requireServer, type Authenticated } from './session.ts';

const mutation = mutationOptIn();
const SLOW = 1_800_000;

describe.skipIf(!mutation)('homepage placement shortcuts (changes the saved homepage, then restores it)', { timeout: SLOW }, () => {
  const runId = mutation?.runId ?? 'unused';
  const ledger = new Ledger(mutation ?? { runId: 'unused', marker: 'unused' });
  const { marker } = ledger;
  let browser: Browser;
  let session: Authenticated;
  const authors = { a: '', b: '' };
  const excerpts: string[] = [];
  const one = (index: number) => excerpts[index] ?? '';

  /** Loads a page until the expected element is there; this device sometimes gets the "Connection problem" page. */
  const load = async (path: string, selector: string) => {
    const { page } = session;
    for (let attempt = 1; attempt <= 4; attempt++) {
      await visit(page, path).catch((error: unknown) => { if (attempt === 4) throw error; });
      if (await page.locator(selector).count()) return;
      await page.waitForTimeout(5_000);
    }
    throw new Error(`${path} did not load.`);
  };
  const setState = async (id: string, action: 'publish_now' | 'unpublish') => {
    const { page } = session;
    const wanted = action === 'publish_now' ? /^\s*Published/ : /^\s*Unpublished/;
    for (let attempt = 1; ; attempt++) {
      await load(`/admin/excerpts/${id}/edit`, '.publication__status');
      if (wanted.test(await page.locator('.publication__status').innerText())) return;
      try { await publication(page, action); return; }
      catch (error) { if (attempt === 3) throw error; }
    }
  };
  const write = async (name: string, authorId?: string) => {
    const { page } = session;
    const id = await compose(page, ledger, name, `${name} passage`);
    if (authorId) {
      await page.locator('[data-source-picker="author"] [data-selector-toggle]').click({ timeout: 60_000 });
      await page.locator(`[data-source-picker="author"] label:has(input[value="${authorId}"])`).click({ timeout: 60_000 });
      await draftStatus(page, 'Saved');
    }
    for (let attempt = 1; ; attempt++) {
      try { await saveDraft(page); break; }
      catch (error) { if (attempt === 3) throw error; await load(`/admin/excerpts/${id}/edit`, '.publication__status'); }
    }
    await setState(id, 'publish_now');
    return id;
  };

  const placementPath = (id: string) => `/admin/excerpts/${id}/placement`;
  const openPlacement = (id: string) => load(placementPath(id), '.placement-targets');
  const card = (page: Page, key: string) => page.locator(`.placement-targets #section-${key}`);
  const submitButton = (key: string) => card(session.page, key).locator('form button[type="submit"]');
  const dialog = () => session.page.locator('dialog.confirm-dialog[open]');
  /** Presses the section's button, confirms and waits for the result. */
  const confirmChange = async (key: string) => {
    await submitButton(key).click({ timeout: 60_000 });
    await Promise.all([session.page.waitForURL((address) => address.searchParams.has('done'), { timeout: 180_000 }), accept(session.page)]);
    await session.page.waitForLoadState('networkidle');
  };
  /** A press without its required decision asks nothing and sends nothing. */
  const refusesWithoutChoice = async (key: string) => {
    await submitButton(key).click({ timeout: 60_000 });
    expect(await dialog().count(), `${key} needs an explicit choice`).toBe(0);
  };
  const placements = async () => {
    await openEditor(session.page);
    return Object.fromEntries((await readEditor(session.page)).map((section) => [section.key, section])) as Record<string, { entity: string; items: string[] }>;
  };
  const status = () => session.page.locator('.homepage-placement').innerText();
  const stillPublic = async (id: string) => {
    await load(`/admin/excerpts/${id}/edit`, 'input[data-slug]');
    const slug = await session.page.locator('input[data-slug]').inputValue();
    return (await anonymous(browser, `/excerpts/${slug}`)).status;
  };

  beforeAll(async () => {
    await requireServer();
    browser = await launchChromium();
    session = await openAuthenticated(browser);
    const original = await keepSnapshot(session.page, runId);
    // Only empty sections are used, so no saved choice can be moved or replaced.
    for (const section of original) {
      if (section.entity || section.items.length) throw new Error(`The saved ${section.key} section is in use; nothing was changed.`);
    }
    authors.a = await createSource(session.page, ledger, 'author', 'author-a');
    authors.b = await createSource(session.page, ledger, 'author', 'author-b');
    for (let index = 0; index < 7; index++) excerpts.push(await write(`p${index}`, index === 2 ? authors.a : index === 6 ? authors.b : undefined));
  }, SLOW);

  afterAll(async () => {
    try {
      if (!session) return;
      await restoreHomepage(session.page, ledger, runId);
      const left = await cleanup(session.page, ledger);
      if (left.length) throw new Error(`Cleanup incomplete: ${left.join(', ')}. Run \`npm run e2e:cleanup\` with the same E2E_RUN_ID.`);
    } finally { await session?.close(); await browser?.close(); }
  }, SLOW);

  it('adds only after confirmation and shows the placement on the excerpt pages', async () => {
    const { page } = session;
    await openPlacement(one(0));
    await submitButton('featured').click({ timeout: 60_000 });
    await dialog().locator('[data-cancel]').click();
    expect((await placements()).featured?.items, 'cancelling changes nothing').toEqual([]);
    await openPlacement(one(0));
    await confirmChange('featured');
    expect((await placements()).featured?.items).toEqual([one(0)]);
    for (const path of [`/admin/excerpts/${one(0)}`, `/admin/excerpts/${one(0)}/edit`]) {
      await load(path, '.homepage-placement');
      expect(await status(), path).toContain('Featured passage');
    }
    await openPlacement(one(0));
    await load(await page.getByRole('link', { name: 'View public page' }).getAttribute('href') ?? '', '.homepage-placement');
    expect(await status()).toContain('Featured passage');
    await page.locator('.homepage-placement a').click();
    await page.waitForURL((address) => address.pathname === placementPath(one(0)), { timeout: 60_000 });
  });

  it('replaces a passage in a full section only when it is chosen', async () => {
    for (let index = 1; index < 6; index++) {
      await openPlacement(one(index));
      await confirmChange('featured');
    }
    expect((await placements()).featured?.items).toEqual(excerpts.slice(0, 6));
    await openPlacement(one(6));
    await refusesWithoutChoice('featured');
    await card(session.page, 'featured').locator(`input[name="replace_id"][value="${one(2)}"]`).check();
    await confirmChange('featured');
    expect((await placements()).featured?.items).toEqual([one(0), one(1), one(6), one(3), one(4), one(5)]);
    expect(await stillPublic(one(2)), 'a replaced excerpt stays published').toBe(200);
  });

  it('moves a placement only when asked, keeping one placement', async () => {
    await openPlacement(one(6));
    await refusesWithoutChoice('long-reading');
    await card(session.page, 'long-reading').locator('input[name="move"]').check();
    await confirmChange('long-reading');
    const now = await placements();
    expect(now['long-reading']?.items).toEqual([one(6)]);
    expect(now.featured?.items).toEqual([one(0), one(1), one(3), one(4), one(5)]);
  });

  it('replaces a spotlight only when asked, naming what it removes', async () => {
    await openPlacement(one(2));
    await confirmChange('author');
    expect((await placements()).author).toMatchObject({ entity: authors.a, items: [one(2)] });
    await openPlacement(one(6));
    expect(await card(session.page, 'author').innerText()).toContain(`${marker} author-a`);
    await card(session.page, 'author').locator('input[name="move"]').check();
    await refusesWithoutChoice('author');
    await card(session.page, 'author').locator('input[name="replace_spotlight"]').check();
    await confirmChange('author');
    const now = await placements();
    expect(now.author).toMatchObject({ entity: authors.b, items: [one(6)] });
    expect(now['long-reading']?.items).toEqual([]);
    expect(await stillPublic(one(2))).toBe(200);
  });

  it('removes placements, including an unpublished one, without touching the excerpts', async () => {
    await openPlacement(one(6));
    await confirmChange('author');
    expect((await placements()).author?.items).toEqual([]);
    expect(await stillPublic(one(6))).toBe(200);
    await load(`/admin/excerpts/${one(6)}`, '.homepage-placement');
    expect(await status()).toContain('not placed');

    await setState(one(1), 'unpublish');
    await openPlacement(one(1));
    expect(await card(session.page, 'long-reading').locator('form').count(), 'an unpublished excerpt cannot be newly placed').toBe(0);
    await confirmChange('featured');
    expect((await placements()).featured?.items).toEqual([one(0), one(3), one(4), one(5)]);
    await load(`/admin/excerpts/${one(1)}`, '.homepage-placement');
    expect(await status()).toContain('can be placed once published');
    expect((await fetch(url('/'), { signal: AbortSignal.timeout(90_000) })).status).toBe(200);
  });
});
