/**
 * Phase 09 checks no earlier suite covers: populated detail pages, SEO overrides, exclusion of hidden content,
 * a slug change in canonical and sitemap, direct-only attribution in the author spotlight, and bulk actions on authors and on
 * published and scheduled excerpts. Changes the database and briefly publishes marked test text.
 */
import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { isoToIstInput } from '../../src/lib/publication/state.ts';
import { binRow, bulk, compose, createSource, draftStatus, publication, recycleExcerpt, saveDraft, url, visit } from './app.ts';
import { cleanup } from './cleanup.ts';
import { mutationOptIn, writePrivate } from './config.ts';
import { addPassage, chooseEntity, keepSnapshot, openEditor, publishHomepage, restoreHomepage } from './homepage.ts';
import { Ledger } from './ledger.ts';
import { openAuthenticated, requireServer, type Authenticated } from './session.ts';

const mutation = mutationOptIn();
const SLOW = 1_800_000;

describe.skipIf(!mutation)('phase 09 populated pages, visibility and bulk actions', { timeout: SLOW }, () => {
  const runId = mutation?.runId ?? 'unused';
  const ledger = new Ledger(mutation ?? { runId: 'unused', marker: 'unused' });
  const { marker } = ledger;
  const nextYear = new Date().getFullYear() + 1;
  let browser: Browser;
  let session: Authenticated;
  const ids = { first: '', second: '', hiddenAuthor: '', spareA: '', spareB: '', book: '', topic: '', main: '', draft: '', scheduled: '', unpublished: '', recycled: '' };
  const slugs: Record<string, string> = {};

  const raw = async (path: string) => {
    const reply = await fetch(url(path), { redirect: 'manual', signal: AbortSignal.timeout(120_000) });
    return { status: reply.status, location: reply.headers.get('location'), html: await reply.text() };
  };
  const load = async (path: string, selector: string) => {
    const { page } = session;
    for (let attempt = 1; attempt <= 4; attempt++) {
      await visit(page, path).catch((error: unknown) => { if (attempt === 4) throw error; });
      if (await page.locator(selector).count()) return;
      await page.waitForTimeout(5_000);
    }
    throw new Error(`${path} did not load.`);
  };
  const pick = async (page: Page, kind: string, value: string) => {
    await page.locator(`[data-source-picker="${kind}"] [data-selector-toggle]`).first().click({ timeout: 60_000 });
    await page.locator(`[data-source-picker="${kind}"] label:has(input[value="${value}"])`).first().click({ timeout: 60_000 });
  };
  const act = async (id: string, action: string, time?: string) => {
    await load(`/admin/excerpts/${id}/edit`, '.publication__status');
    await publication(session.page, action, time);
  };
  const write = async (name: string, relate?: (page: Page) => Promise<void>) => {
    const { page } = session;
    const id = await compose(page, ledger, name, `${name} passage`);
    if (relate) { await relate(page); await draftStatus(page, 'Saved'); }
    for (let attempt = 1; ; attempt++) {
      try { await saveDraft(page); break; }
      catch (error) { if (attempt === 3) throw error; await load(`/admin/excerpts/${id}/edit`, '.publication__status'); }
    }
    return id;
  };
  const excerptSlug = async (id: string) => {
    await load(`/admin/excerpts/${id}/edit`, 'input[data-slug]');
    return session.page.locator('input[data-slug]').inputValue();
  };
  const sourceSlug = async (section: string, id: string) => {
    await load(`/admin/${section}/${id}/edit`, 'input[name="slug"]');
    return session.page.locator('input[name="slug"]').inputValue();
  };

  beforeAll(async () => {
    await requireServer();
    browser = await launchChromium();
    session = await openAuthenticated(browser);
    const original = await keepSnapshot(session.page, runId);
    for (const section of original) if (section.entity || section.items.length > 3) throw new Error(`The saved ${section.key} section leaves no room for test choices; nothing was changed.`);
    const { page } = session;
    ids.first = await createSource(page, ledger, 'author', 'first-author', async (form) => { await form.locator('textarea[name="biography"]').fill(`${marker} invented biography`); });
    ids.second = await createSource(page, ledger, 'author', 'second-author');
    ids.hiddenAuthor = await createSource(page, ledger, 'author', 'hidden-author');
    ids.spareA = await createSource(page, ledger, 'author', 'spare-a');
    ids.spareB = await createSource(page, ledger, 'author', 'spare-b');
    ids.book = await createSource(page, ledger, 'book', 'coauthored', async (form) => {
      for (const author of [ids.first, ids.second]) {
        await pick(form, 'author', author);
        await form.getByRole('button', { name: 'Add author' }).click();
      }
      await form.locator('input[name="publication_year"]').fill('-350');
    });
    ids.topic = await createSource(page, ledger, 'topic', 'subject');
    ids.main = await write('main', async (editor) => {
      // Only the second co-author is named by the passage itself; the first merely co-wrote the book.
      await pick(editor, 'author', ids.second);
      await pick(editor, 'book', ids.book);
      await pick(editor, 'topic', ids.topic);
      await editor.keyboard.press('Escape');
      await editor.locator('details.excerpt-metadata-group:has([name="seo_title"]) > summary').click();
      await editor.locator('[name="seo_title"]').fill(`${marker} chosen search title`);
      await editor.locator('[name="seo_description"]').fill(`${marker} chosen search description`);
    });
    await act(ids.main, 'publish_now');
    const hidden = (editor: Page) => pick(editor, 'author', ids.hiddenAuthor);
    ids.draft = await write('draft-only', hidden);
    ids.scheduled = await write('scheduled-only', hidden);
    await act(ids.scheduled, 'schedule', isoToIstInput(`${nextYear}-06-01T06:00:00.000Z`));
    ids.unpublished = await write('unpublished-only', hidden);
    await act(ids.unpublished, 'publish_now');
    for (const [key, id] of [['unpublished', ids.unpublished]] as const) slugs[key] = await excerptSlug(id);
    await act(ids.unpublished, 'unpublish');
    ids.recycled = await write('recycled-only', hidden);
    await act(ids.recycled, 'publish_now');
    slugs.recycled = await excerptSlug(ids.recycled);
    await recycleExcerpt(page, ledger, ids.recycled);
    for (const key of ['main', 'draft', 'scheduled'] as const) slugs[key] = await excerptSlug(ids[key]);
    slugs.first = await sourceSlug('authors', ids.first);
    slugs.second = await sourceSlug('authors', ids.second);
    slugs.hiddenAuthor = await sourceSlug('authors', ids.hiddenAuthor);
    slugs.book = await sourceSlug('books', ids.book);
    slugs.topic = await sourceSlug('topics', ids.topic);
  }, SLOW);

  afterAll(async () => {
    try {
      if (!session) return;
      await restoreHomepage(session.page, ledger, runId);
      const left = await cleanup(session.page, ledger);
      if (left.length) throw new Error(`Cleanup incomplete: ${left.join(', ')}. Run \`npm run e2e:cleanup\` with the same E2E_RUN_ID.`);
    } finally { await session?.close(); await browser?.close(); }
  }, SLOW);

  it('shows populated author, book and topic pages with saved SEO overrides and only the passage\'s own author', async () => {
    const main = await raw(`/excerpts/${slugs.main}`);
    expect(main.status).toBe(200);
    expect(main.html).toContain(`<title>${marker} chosen search title`);
    expect(main.html).toContain(`content="${marker} chosen search description"`);
    expect(main.html).toMatch(new RegExp(`rel="canonical" href="[^"]*/excerpts/${slugs.main}"`));
    const data = [...main.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => match[1]).join(' ');
    expect(data).toContain(`${marker} second-author`);
    expect(data).not.toContain(`${marker} first-author`);
    // A co-author keeps a public page, without the passage; the book still names both.
    const coauthor = await raw(`/authors/${slugs.first}`);
    expect(coauthor.status).toBe(200);
    expect(coauthor.html).toContain(`${marker} invented biography`);
    expect(coauthor.html).not.toContain(`${marker} main passage`);
    const work = (await raw(`/books/${slugs.book}`)).html;
    for (const name of ['first-author', 'second-author']) expect(work).toContain(`${marker} ${name}`);
    for (const [path, expected] of [[`/authors/${slugs.second}`, `${marker} main passage`], [`/books/${slugs.book}`, '350 BCE'], [`/topics/${slugs.topic}`, `${marker} main passage`]] as const) {
      const shown = await raw(path);
      expect(shown.status, path).toBe(200);
      expect(shown.html, path).toContain(expected);
      expect(shown.html, path).toContain(`${marker} main passage`);
      expect(shown.html, path).toMatch(new RegExp(`rel="canonical" href="[^"]*${path}"`));
    }
  });

  it('keeps draft, scheduled, unpublished and recycled content out of pages, search and sitemap', async () => {
    for (const key of ['draft', 'scheduled', 'unpublished', 'recycled']) expect((await raw(`/excerpts/${slugs[key]}`)).status, key).toBe(404);
    expect((await raw(`/authors/${slugs.hiddenAuthor}`)).status, 'an author used only by hidden content').toBe(404);
    const search = await raw(`/search?${new URLSearchParams({ q: marker })}`);
    const sitemap = await raw('/sitemap.xml');
    expect(sitemap.status).toBe(200);
    const listings = [search.html, (await raw('/excerpts')).html, (await raw(`/authors?${new URLSearchParams({ q: marker })}`)).html, (await raw('/')).html];
    expect(search.html).toContain(slugs.main);
    for (const path of [`/excerpts/${slugs.main}`, `/authors/${slugs.second}`, `/books/${slugs.book}`, `/topics/${slugs.topic}`]) expect(sitemap.html, path).toContain(`${path}</loc>`);
    expect(sitemap.html, 'a co-author no passage names').not.toContain(`/authors/${slugs.first}</loc>`);
    for (const hidden of [slugs.draft, slugs.scheduled, slugs.unpublished, slugs.recycled, slugs.hiddenAuthor]) {
      expect(sitemap.html, hidden).not.toContain(`/${hidden}<`);
      for (const html of listings) expect(html, hidden).not.toContain(`/${hidden}"`);
    }
  });

  it('moves canonical and sitemap to a changed address and redirects the old one', async () => {
    const { page } = session;
    const next = `${slugs.topic}-moved`;
    await load(`/admin/topics/${ids.topic}/edit`, 'input[name="slug"]');
    await page.locator('details:has(input[name="slug"]) > summary').first().click();
    await page.locator('input[name="slug"]').fill(next);
    await Promise.all([page.waitForResponse((reply) => reply.request().method() === 'POST', { timeout: 120_000 }), page.getByRole('button', { name: 'Save changes' }).click({ timeout: 60_000 })]);
    expect(await sourceSlug('topics', ids.topic)).toBe(next);
    const old = await raw(`/topics/${slugs.topic}`);
    expect([old.status, old.location]).toEqual([301, `/topics/${next}`]);
    expect((await raw(`/topics/${next}`)).html).toMatch(new RegExp(`rel="canonical" href="[^"]*/topics/${next}"`));
    const sitemap = (await raw('/sitemap.xml')).html;
    expect(sitemap).toContain(`/topics/${next}</loc>`);
    expect(sitemap).not.toContain(`/topics/${slugs.topic}</loc>`);
    // The redirect row has no interface for removal; its address is recorded for the operator.
    writePrivate(`.verification/e2e/redirect-paths-${runId}.json`, [`/topics/${slugs.topic}`]);
    slugs.topic = next;
  });

  it('offers the author spotlight only to an author the passage names, and shows it publicly', async () => {
    const { page } = session;
    await openEditor(page);
    const offered = (id: string) => page.locator(`#section-author input[name="entity_author"][value="${id}"]`).count();
    expect(await offered(ids.first), 'a co-author of the book only').toBe(0);
    expect(await offered(ids.second)).toBe(1);
    await chooseEntity(page, 'author', ids.second);
    await addPassage(page, 'author', ids.main);
    await publishHomepage(page);
    // Looked at inside the spotlight: the same names also appear under the passage in Recently added.
    const spotlight = async () => (await raw('/')).html.split('class="home-section author-section"')[1]?.split('</section>')[0] ?? '';
    const shown = await spotlight();
    // The development server adds source attributes to tags.
    expect(shown).toMatch(new RegExp(`<strong[^>]*>${marker} second-author</strong>`));
    expect(shown).toContain(`/authors/${slugs.second}`);
    expect(shown).toContain(`${marker} main passage`);
    await restoreHomepage(page, ledger, runId);
    expect(await spotlight()).toBe('');
  });

  it('bulk recycles and restores authors from their directory', async () => {
    const { page } = session;
    const spare = [ids.spareA, ids.spareB];
    await bulk(page, ledger, `/admin/authors?${new URLSearchParams({ q: `${marker} spare`, select: 'all' })}`, spare);
    for (const id of spare) expect(await (await binRow(page, 'author', id, marker)).count()).toBe(1);
    await bulk(page, ledger, `/admin/recycle?${new URLSearchParams({ type: 'author', q: marker, select: 'all' })}`, spare);
    for (const id of spare) expect(await (await binRow(page, 'author', id, marker)).count()).toBe(0);
  });

  it('bulk recycles published and scheduled excerpts and restores them without publishing or rescheduling', async () => {
    const { page } = session;
    const both = [ids.main, ids.scheduled];
    await bulk(page, ledger, `/admin/excerpts?${new URLSearchParams({ q: marker, select: 'page' })}`, both);
    expect((await raw(`/excerpts/${slugs.main}`)).status).toBe(404);
    await bulk(page, ledger, `/admin/recycle?${new URLSearchParams({ type: 'excerpt', q: marker, select: 'page' })}`, both);
    for (const [key, id] of [['main', ids.main], ['scheduled', ids.scheduled]] as const) {
      await load(`/admin/excerpts/${id}/edit`, '.publication__status');
      expect(await page.locator('.publication__status').innerText(), key).toMatch(/^\s*Unpublished/);
      expect((await raw(`/excerpts/${slugs[key]}`)).status, key).toBe(404);
    }
  });
});
