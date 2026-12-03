/**
 * Phase 05.1 homepage management and slug redirects. Changes the saved homepage and briefly publishes marked test text,
 * then restores the homepage and removes its records. Runs only with E2E_MUTATE=yes and E2E_RUN_ID. Steps run in order.
 */
import type { Browser, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { accept, anonymous, compose, createSource, draftStatus, publication, saveDraft, url, visit } from './app.ts';
import { cleanup } from './cleanup.ts';
import { mutationOptIn, writePrivate } from './config.ts';
import { addPassage, chooseEntity, excerptOption, keepSnapshot, openEditor, press, publishHomepage, readEditor, restoreHomepage, setVisible } from './homepage.ts';
import { Ledger } from './ledger.ts';
import { openAuthenticated, policyProblems, requireServer, type Authenticated } from './session.ts';

const mutation = mutationOptIn();
/** Creating the records takes well over the suite's default on a loaded Android device. */
const SLOW = 1_800_000;

describe.skipIf(!mutation)('homepage management and redirects (changes the saved homepage, then restores it)', { timeout: SLOW }, () => {
  const runId = mutation?.runId ?? 'unused';
  const ledger = new Ledger(mutation ?? { runId: 'unused', marker: 'unused' });
  const { marker } = ledger;
  const slug = marker.toLowerCase();
  let browser: Browser;
  let session: Authenticated;
  const ids: Record<'author' | 'book' | 'topic' | 'one' | 'two' | 'long' | 'byAuthor' | 'fromBook' | 'draft', string> = { author: '', book: '', topic: '', one: '', two: '', long: '', byAuthor: '', fromBook: '', draft: '' };
  const text = (name: string) => `${marker} ${name} passage`;

  /** A response as an anonymous visitor receives it, without following a redirect. */
  const raw = async (path: string) => {
    const reply = await fetch(url(path), { redirect: 'manual', signal: AbortSignal.timeout(90_000) });
    return { status: reply.status, location: reply.headers.get('location'), html: await reply.text() };
  };
  const home = async () => (await anonymous(browser, '/')).text;
  const featuredHtml = async () => (await raw('/')).html.split('class="home-section featured"')[1]?.split('</section>')[0] ?? '';
  const choose = async (page: Page, kind: string, value: string) => {
    await page.locator(`[data-source-picker="${kind}"] [data-selector-toggle]`).click({ timeout: 60_000 });
    await page.locator(`[data-source-picker="${kind}"] label:has(input[value="${value}"])`).click({ timeout: 60_000 });
  };
  const write = async (name: string, relate?: (page: Page) => Promise<void>, publish = true) => {
    const { page } = session;
    const id = await compose(page, ledger, name, `${name} passage`);
    if (relate) { await relate(page); await draftStatus(page, 'Saved'); }
    // This device's DNS lookups fail now and then. A save that did not reach the database is pressed again.
    for (let attempt = 1; ; attempt++) {
      try { await saveDraft(page); break; }
      catch (error) {
        if (attempt === 3) throw error;
        console.log(`Save draft for ${name} failed; retrying.`);
        await visit(page, `/admin/excerpts/${id}/edit`);
      }
    }
    if (publish) { await visit(page, `/admin/excerpts/${id}/edit`); await publication(page, 'publish_now'); }
    return id;
  };
  /** Loads a page until the expected element is there; the device sometimes gets the "Connection problem" page. */
  const load = async (path: string, selector: string) => {
    const { page } = session;
    for (let attempt = 1; attempt <= 4; attempt++) {
      await visit(page, path).catch((error: unknown) => { if (attempt === 4) throw error; });
      if (await page.locator(selector).count()) return;
      console.log(`Reloading ${path}: ${(await page.locator('h1').allInnerTexts()).join(' ')}`);
      await page.waitForTimeout(5_000);
    }
    throw new Error(`${path} did not load.`);
  };
  /** Publishes or unpublishes, retrying only while the excerpt is not yet in the wanted state. */
  const setState = async (id: string, action: 'publish_now' | 'unpublish') => {
    const { page } = session;
    const wanted = action === 'publish_now' ? /^\s*Published/ : /^\s*Unpublished/;
    for (let attempt = 1; ; attempt++) {
      await load(`/admin/excerpts/${id}/edit`, '.publication__status');
      if (wanted.test(await page.locator('.publication__status').innerText())) return;
      try { await publication(page, action); return; }
      catch (error) {
        if (attempt === 3) throw error;
        console.log(`${action} did not finish; checking again.`);
      }
    }
  };
  const excerptSlug = async (id: string) => {
    await load(`/admin/excerpts/${id}/edit`, 'input[data-slug]');
    return session.page.locator('input[data-slug]').inputValue();
  };
  /** The address changes when the excerpt is published again, as an unpublished excerpt's edits stay in its working copy. */
  const republishAs = async (id: string, next: string) => {
    const { page } = session;
    await setState(id, 'unpublish');
    await load(`/admin/excerpts/${id}/edit`, 'input[data-slug]');
    await page.locator('details.excerpt-metadata-group:has(input[data-slug]) > summary').click();
    await page.locator('input[data-slug]').fill(next);
    await draftStatus(page, 'Saved');
    await setState(id, 'publish_now');
    expect(await excerptSlug(id)).toBe(next);
  };
  const sourceSlug = async (section: 'authors' | 'books' | 'topics', id: string) => {
    await load(`/admin/${section}/${id}/edit`, 'input[name="slug"]');
    return session.page.locator('input[name="slug"]').inputValue();
  };
  /** `expected` false: one attempt that the application should refuse. */
  const renameSource = async (section: 'authors' | 'books' | 'topics', id: string, next: string, expected = true): Promise<void> => {
    const { page } = session;
    for (let attempt = 1; attempt <= (expected ? 3 : 1); attempt++) {
      if (await sourceSlug(section, id) === next) return;
      await page.locator('details:has(input[name="slug"]) > summary').first().click();
      await page.locator('input[name="slug"]').fill(next);
      await Promise.all([page.waitForResponse((reply) => reply.request().method() === 'POST', { timeout: 90_000 }), page.getByRole('button', { name: 'Save changes' }).click({ timeout: 60_000 })]);
      await page.waitForLoadState('networkidle');
      if (!expected) return;
    }
    expect(await sourceSlug(section, id)).toBe(next);
  };

  beforeAll(async () => {
    await requireServer();
    browser = await launchChromium();
    session = await openAuthenticated(browser);
    const original = await keepSnapshot(session.page, runId);
    // Existing choices are never removed or replaced, so there has to be room beside them.
    for (const section of original) {
      if (section.entity || (section.items.length > 3)) throw new Error(`The saved ${section.key} section leaves no room for test choices; nothing was changed.`);
    }
    ids.author = await createSource(session.page, ledger, 'author', 'author');
    ids.book = await createSource(session.page, ledger, 'book', 'book');
    ids.topic = await createSource(session.page, ledger, 'topic', 'topic');
    ids.one = await write('one');
    ids.two = await write('two');
    ids.long = await write('long');
    ids.byAuthor = await write('by-author', async (page) => {
      await choose(page, 'author', ids.author);
      await choose(page, 'topic', ids.topic);
      await page.keyboard.press('Escape');
    });
    ids.fromBook = await write('from-book', (page) => choose(page, 'book', ids.book));
    ids.draft = await write('unpublished-draft', undefined, false);
  }, SLOW);

  afterAll(async () => {
    try {
      if (!session) return;
      // The homepage first: a placed excerpt cannot be recycled.
      await restoreHomepage(session.page, ledger, runId);
      const left = await cleanup(session.page, ledger);
      if (left.length) throw new Error(`Cleanup incomplete: ${left.join(', ')}. Run \`npm run e2e:cleanup\` with the same E2E_RUN_ID.`);
    } finally { await session?.close(); await browser?.close(); }
  }, SLOW);

  it('previews unsaved changes without storing or showing them, and resets to the saved homepage', async () => {
    const { page, errors } = session;
    await openEditor(page);
    const saved = await readEditor(page);
    errors.length = 0;
    expect(await excerptOption(page, 'featured', ids.draft).count(), 'an unpublished excerpt is not offered').toBe(0);
    await addPassage(page, 'featured', ids.one);
    errors.length = 0;
    await press(page, 'preview');
    expect(await page.locator('#preview').innerText()).toContain(text('one'));
    expect(await featuredHtml(), 'a preview is not public').not.toContain(text('one'));
    expect(await policyProblems(page, errors)).toEqual([]);
    await page.getByRole('button', { name: 'Reset to saved homepage' }).click({ timeout: 60_000 });
    await Promise.all([page.waitForLoadState('load'), accept(page)]);
    await page.waitForLoadState('networkidle');
    await openEditor(page);
    expect(await readEditor(page)).toEqual(saved);
  });

  it('publishes chosen passages in order, refusing duplicates and stale saves', async () => {
    const { page, context } = session;
    await openEditor(page);
    const other = await context.newPage();
    try {
      await openEditor(other);
      await addPassage(page, 'featured', ids.one);
      await addPassage(page, 'featured', ids.two);
      await press(page, `move:featured:${ids.two}:up`);
      expect(await excerptOption(page, 'long-reading', ids.one).isDisabled(), 'a placed excerpt cannot be chosen again').toBe(true);
      // Forced past the disabled option, the server still refuses.
      await excerptOption(page, 'long-reading', ids.one).evaluate((input: HTMLInputElement) => { input.disabled = false; input.checked = true; });
      await press(page, 'add:long-reading');
      expect(await page.locator('.admin-inline-notice[role="alert"]').innerText()).toContain('already placed');
      await addPassage(page, 'long-reading', ids.long);
      await chooseEntity(page, 'author', ids.author);
      await addPassage(page, 'author', ids.byAuthor);
      await chooseEntity(page, 'bookshelf', ids.book);
      await addPassage(page, 'bookshelf', ids.fromBook);
      for (const key of ['featured', 'long-reading', 'author', 'bookshelf', 'recent']) await setVisible(page, key, true);
      expect(await featuredHtml(), 'nothing is public before publishing').not.toContain(text('one'));
      await publishHomepage(page);

      await addPassage(other, 'long-reading', ids.two);
      await other.locator('.homepage-editor button[value="publish"]').click({ timeout: 60_000 });
      await accept(other);
      await other.locator('.admin-inline-notice', { hasText: 'changed elsewhere' }).waitFor({ timeout: 90_000 });
    } finally { await other.close(); }
    const shown = await home();
    expect(shown.indexOf(text('two'))).toBeGreaterThan(-1);
    expect(shown.indexOf(text('two'))).toBeLessThan(shown.indexOf(text('one')));
    // Cards carry no titles, and a placed passage is not repeated under Recently added.
    for (const name of ['one', 'two', 'long', 'by-author', 'from-book']) {
      expect(shown.split(text(name)).length - 1, name).toBe(1);
      expect(shown.split(`${marker} ${name}`).length - 1, `${name} title`).toBe(1);
    }
    expect(shown).not.toContain(text('unpublished-draft'));
  });

  it('follows saved section order and visibility', async () => {
    const { page } = session;
    await openEditor(page);
    const keys = async () => (await readEditor(page)).map((section) => section.key);
    while ((await keys()).indexOf('long-reading') > (await keys()).indexOf('featured')) await press(page, 'section:long-reading:up');
    await publishHomepage(page);
    let shown = await home();
    expect(shown.indexOf(text('long'))).toBeLessThan(shown.indexOf(text('two')));
    await openEditor(page);
    await setVisible(page, 'long-reading', false);
    await publishHomepage(page);
    shown = await home();
    // Its passage is no longer a visible placement, so Recently added lists it again, after the featured pair.
    expect(shown.indexOf(text('long'))).toBeGreaterThan(shown.indexOf(text('one')));
    await openEditor(page);
    await setVisible(page, 'long-reading', true);
    await publishHomepage(page);
  });

  it('keeps and flags a placement whose excerpt is unpublished, hidden from readers', async () => {
    const { page } = session;
    await setState(ids.one, 'unpublish');
    expect(await home()).not.toContain(text('one'));
    await openEditor(page);
    expect(await page.locator(`#section-featured li:has(input[value="${ids.one}"]) .homepage-editor__warning`).innerText()).toContain('Not published');
    await publishHomepage(page);
    expect((await readEditor(page)).find((section) => section.key === 'featured')?.items).toContain(ids.one);
    await setState(ids.one, 'publish_now');
    expect(await home()).toContain(text('one'));
  });

  it('redirects previously public excerpts without chains or loops, and only to public targets', async () => {
    const original = await excerptSlug(ids.two);
    const moved = `${slug}-moved`;
    const again = `${slug}-moved-again`;
    await republishAs(ids.two, moved);
    await setState(ids.two, 'unpublish');
    expect((await raw(`/excerpts/${original}`)).status, 'no redirect while the target is hidden').toBe(404);
    await setState(ids.two, 'publish_now');
    expect(await raw(`/excerpts/${original}`)).toMatchObject({ status: 301, location: `/excerpts/${moved}` });
    await republishAs(ids.two, again);
    for (const former of [original, moved]) expect(await raw(`/excerpts/${former}`)).toMatchObject({ status: 301, location: `/excerpts/${again}` });
    await republishAs(ids.two, original);
    expect((await raw(`/excerpts/${original}`)).status).toBe(200);
    for (const former of [moved, again]) expect(await raw(`/excerpts/${former}`)).toMatchObject({ status: 301, location: `/excerpts/${original}` });
  });

  it('redirects previously public authors, books and topics and protects their former addresses', async () => {
    for (const [section, id] of [['authors', ids.author], ['books', ids.book], ['topics', ids.topic]] as const) {
      const original = await sourceSlug(section, id);
      const moved = `${original}-moved`;
      await renameSource(section, id, moved);
      expect(await raw(`/${section}/${original}`), section).toMatchObject({ status: 301, location: `/${section}/${moved}` });
      expect((await raw(`/${section}/${moved}`)).status, section).toBe(200);
      await renameSource(section, id, original);
      expect((await raw(`/${section}/${original}`)).status, section).toBe(200);
      expect(await raw(`/${section}/${moved}`), section).toMatchObject({ status: 301, location: `/${section}/${original}` });
    }
    // Another record may not take an address that still redirects.
    const intruder = await createSource(session.page, ledger, 'topic', 'intruder');
    const held = `${await sourceSlug('topics', ids.topic)}-moved`;
    await renameSource('topics', intruder, held, false);
    expect(await sourceSlug('topics', intruder)).not.toBe(held);
  });

  /** Redirect rows have no interface; their exact identifiers are listed for removal in the SQL editor. */
  afterAll(async () => {
    const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((line) => line.startsWith('PUBLIC_SUPABASE_')).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));
    const key = env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.PUBLIC_SUPABASE_ANON_KEY;
    if (!env.PUBLIC_SUPABASE_URL || !key) return;
    const reply = await fetch(`${env.PUBLIC_SUPABASE_URL}/rest/v1/redirects?select=id,old_path,new_path&or=(old_path.like.*${slug}*,new_path.like.*${slug}*)`, { headers: { apikey: key } });
    const rows = await reply.json<{ id: string; old_path: string; new_path: string }[]>();
    if (!reply.ok || !rows.length) return;
    writePrivate(`.verification/e2e/redirects-${runId}.json`, rows);
    console.log(`${rows.length} test redirect rows remain; identifiers are in .verification/e2e/redirects-${runId}.json`);
  });
});
