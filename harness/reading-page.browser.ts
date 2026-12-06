import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import HomepageSections from '../src/components/HomepageSections.astro';
import PublicPassage from '../src/components/PublicPassage.astro';
import ReadingPage from '../src/pages/excerpts/[slug].astro';
import type { ExcerptFixture } from '../src/lib/public-content';
import { openPage, startHarness, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));

// Fictional passages: one with nothing recorded, one with only a standalone source title, one with an author and work.
const body = 'A fictional passage written for this check.\n\nIt has a second paragraph so that the reading view has something to show.';
const excerpt = (slug: string, extra: Partial<ExcerptFixture> = {}): ExcerptFixture => ({ id: '00000000-0000-4000-8000-000000000001', slug, body, authorSlug: '', authors: [], authorName: '', bookSlug: '', bookTitle: '', topicSlugs: [], publishedOrder: 1, ...extra });
const records: Record<string, ExcerptFixture> = {
  bare: excerpt('bare'),
  standalone: excerpt('standalone', { sourceTitle: 'An Invented Pamphlet', bookTitle: 'An Invented Pamphlet' }),
  full: excerpt('full', { title: 'An invented title', authorSlug: 'invented-author', authors: [{ slug: 'invented-author', name: 'Invented Author' }], bookSlug: 'invented-work', bookTitle: 'Invented Work' }),
  rich: excerpt('rich', { title: 'On keeping an invented notebook', authorSlug: 'invented-author', authors: [{ slug: 'invented-author', name: 'Invented Author' }], bookSlug: 'invented-work', bookTitle: 'The Invented Work of Many Evenings', topicSlugs: ['art', 'solitude'], chapter: 'Where the writer sat', pageReference: '41', translator: 'A. Translator' }),
};
const archive = {
  getExcerptAuthor: (item: ExcerptFixture) => item.authors?.[0] ?? { slug: '', name: '' },
  getExcerptBook: (item: ExcerptFixture) => item.bookSlug ? { slug: item.bookSlug, title: item.bookTitle, authorSlugs: [], workType: 'book', publicationLabel: item.slug === 'rich' ? '1854' : undefined } : { slug: '', title: item.bookTitle ?? '', authorSlugs: [], workType: 'other' },
  getTopic: (slug: string) => ({ slug, name: slug === 'art' ? 'Art' : 'Solitude and attention' }),
};
vi.mock('../src/lib/public-pages', () => ({
  isPublicAddress: () => Promise.resolve(false),
  loadReadingPage: (_context: unknown, slug: string) => Promise.resolve({ archive, excerpt: records[slug], details: {}, related: [{ excerpt: excerpt('other'), archive }] }),
}));

let harness: Harness;
beforeAll(async () => {
  const container = await AstroContainer.create();
  const pages: Record<string, string> = {};
  for (const slug of Object.keys(records)) pages[`/${slug}`] = await container.renderToString(ReadingPage, { partial: false, locals: { showAdministration: false } as App.Locals, params: { slug }, request: new Request(`http://harness/excerpts/${slug}`) });
  harness = await startHarness(pages);
}, 120_000);
afterAll(async () => { await harness?.close(); });

const narrow = (width = 360) => ({ viewport: { width, height: 740 }, hasTouch: true, isMobile: true });

describe('reading view', () => {
  it('puts compact icon actions after the passage, with names, order and 44px targets', async () => {
    const { page, errors, close } = await openPage(harness, '/full', narrow());
    expect(await page.evaluate(() => Boolean(document.querySelector('.reading-passage')!.compareDocumentPosition(document.querySelector('.reading-tools')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    const passage = (await page.locator('.reading-passage').boundingBox())!;
    expect((await page.locator('.reading-tools').boundingBox())!.y).toBeGreaterThanOrEqual(passage.y + passage.height);
    const buttons = page.locator('.reading-tools__actions button');
    expect(await buttons.evaluateAll((nodes) => nodes.map((node) => [node.getAttribute('aria-label'), node.getAttribute('title'), node.textContent?.trim(), Boolean(node.querySelector('svg[aria-hidden="true"]'))]))).toEqual(
      ['Copy', 'Save', 'Share', 'Create image'].map((name) => [name, name, '', true]),
    );
    for (const button of await page.locator('.reading-tools button').all()) {
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5);
    }
    await page.locator('[data-copy]').focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => [document.activeElement?.getAttribute('aria-label'), getComputedStyle(document.activeElement!).outlineStyle !== 'none'])).toEqual(['Save', true]);
    expect(errors).toEqual([]);
    await close();
  });

  it('heads the passage compactly: one line of author, work and small topics, each still easy to press', async () => {
    mkdirSync('.verification/previews', { recursive: true });
    for (const [width, height, most] of [[320, 640, 270], [360, 740, 215], [740, 360, 150], [1280, 800, 150]] as const) {
      const { page, errors, close } = await openPage(harness, '/rich', { viewport: { width, height }, hasTouch: width < 760, isMobile: width < 760 });
      const header = page.locator('.reading-view > header');
      expect((await header.boundingBox())!.height, `${width}`).toBeLessThanOrEqual(most);
      expect(await header.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(['/authors/invented-author', '/books/invented-work', '/topics/art', '/topics/solitude']);
      for (const pill of await header.locator('.topic-label').all()) {
        const box = (await pill.boundingBox())!;
        expect([box.height <= 28, await pill.evaluate((element) => parseFloat(getComputedStyle(element).fontSize) <= 12)], `${width}`).toEqual([true, true]);
      }
      if (width >= 360) {
        const [by, of] = [(await header.locator('.reading-view__author').boundingBox())!, (await header.locator('.reading-meta > cite').boundingBox())!];
        expect([of.x > by.x + by.width, Math.abs((of.y + of.height / 2) - (by.y + by.height / 2)) <= 2], `${width} beside`).toEqual([true, true]);
      }
      // 44px around each link answers to that link and no other.
      const missed = await header.locator('a').evaluateAll((links) => links.flatMap((link) => {
        link.scrollIntoView({ block: 'center', behavior: 'instant' });
        const box = link.getBoundingClientRect();
        return [-21, 0, 21].filter((dy) => document.elementFromPoint(box.left + Math.min(box.width, link.getClientRects()[0]!.width) / 2, box.top + box.height / 2 + dy)?.closest('a') !== link).map((dy) => `${link.getAttribute('href')} ${dy}`);
      }));
      expect(missed, `${width}`).toEqual([]);
      if (width >= 740) {
        // The width is used: author, work and topics share one row, and the facts run across.
        const tops = await header.locator('.reading-view__author, .reading-meta > cite, .reading-topics').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
        expect(new Set(tops).size, `${width}`).toBe(1);
        expect(new Set(await header.locator('.reading-facts > div').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)))).size, `${width}`).toBe(1);
      }
      const [title, passage, measure] = [await header.locator('h1').evaluate((element) => getComputedStyle(element).color), await page.locator('.reading-passage').evaluate((element) => getComputedStyle(element).color), (await page.locator('.reading-passage').boundingBox())!.width];
      expect(title).toBe(passage);
      expect(measure).toBeLessThanOrEqual(760);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `.verification/previews/header-after-${width}.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}`).toBe(0);
      await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
      // Only the passage view is judged here: with doubled text the desktop navigation is a known, separate overflow from 640px.
      expect(await page.evaluate(() => [...document.querySelectorAll('.reading-view *')].filter((node) => node.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).length), `${width} 200%`).toBe(0);
      expect(errors).toEqual([]);
      await close();
    }
  });

  it('keeps the size button under the finger when the passage above it grows', async () => {
    const { page, close } = await openPage(harness, '/full', { viewport: { width: 360, height: 420 } });
    const larger = page.getByLabel('Larger text');
    await larger.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 80));
    const before = (await larger.boundingBox())!.y;
    await larger.click();
    expect(Math.abs((await larger.boundingBox())!.y - before)).toBeLessThanOrEqual(2);
    await close();
  });

  it('renders nothing for a missing author or source, anywhere on the page', async () => {
    const { page, close } = await openPage(harness, '/bare', narrow());
    expect(await page.content()).not.toMatch(/Unknown (author|source)/);
    for (const selector of ['.reading-view__author', '.reading-view header cite', '.reading-facts', '.reading-topics', '.source-details', '.public-passage__meta span', '.public-passage__meta cite']) expect(await page.locator(selector).count(), selector).toBe(0);
    expect(await page.locator('h1').textContent()).toBe('Passage');
    expect(await page.locator('[data-image]').getAttribute('data-authors')).toBe('[]');
    expect(await page.locator('.reading-view > header').evaluate((element) => [getComputedStyle(element).borderBottomWidth, element.getBoundingClientRect().height < 2])).toEqual(['0px', true]);
    await close();
  });

  it('puts source details beside the passage on wide screens and below it otherwise', async () => {
    for (const [width, height, beside] of [[360, 740, false], [740, 360, false], [1023, 800, false], [1024, 768, true], [1280, 800, true]] as const) {
      const { page, errors, close } = await openPage(harness, '/rich', { viewport: { width, height } });
      const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
      const [article, header, passage, tools, source] = [await box('.reading-view'), await box('.reading-view > header'), await box('.reading-passage'), await box('.reading-view .reading-tools'), await box('.source-details')];
      expect(passage.width, `${width}`).toBeLessThanOrEqual(760);
      // The main column keeps its own spacing, however tall the details are.
      expect(passage.y - (header.y + header.height), `${width} head`).toBeLessThanOrEqual(32);
      expect(tools.y - (passage.y + passage.height), `${width} tools`).toBeLessThanOrEqual(24);
      if (beside) {
        expect([source.x >= passage.x + passage.width, Math.abs(source.y - header.y) <= 1], `${width}`).toEqual([true, true]);
        expect(Math.abs(article.x + article.width - (source.x + source.width)), `${width} right edge`).toBeLessThanOrEqual(1);
      } else {
        expect([source.x === passage.x, source.y >= tools.y + tools.height], `${width}`).toEqual([true, true]);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}`).toBe(0);
      await page.screenshot({ path: `.verification/previews/source-${width}.png`, fullPage: true });
      expect(errors).toEqual([]);
      await close();
    }
  });

  it('shows a recorded source without inventing an author', async () => {
    const { page, close } = await openPage(harness, '/standalone', narrow());
    expect(await page.locator('.reading-view header cite').textContent()).toBe('An Invented Pamphlet');
    expect(await page.locator('.source-details dt').allTextContents()).toEqual(['Work']);
    expect(await page.locator('.reading-view__author').count()).toBe(0);
    await close();
  });

  it('keeps the passage dominant and fits narrow screens, both themes and doubled text', async () => {
    mkdirSync('.verification/review-reading', { recursive: true });
    for (const width of [320, 360, 430, 768, 1280]) {
      for (const theme of ['light', 'dark']) {
        const { page, errors, close } = await openPage(harness, '/full', { viewport: { width, height: 800 } });
        await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
        const sizes = await page.evaluate(() => ['.reading-passage', '.reading-view h1', '.reading-view__author', '.reading-view header cite', '.source-details dl', '.breadcrumbs'].map((selector) => parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize)));
        for (const other of sizes.slice(1)) expect(other).toBeLessThan(sizes[0]!);
        expect(await page.locator('.related-passages .public-passage__body').first().evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeLessThan(sizes[0]!);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width} ${theme}`).toBe(0);
        if (width === 360 || width === 1280) await page.screenshot({ path: `.verification/review-reading/full-${width}-${theme}.png`, fullPage: true });
        await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width} ${theme} 200%`).toBe(0);
        expect(errors).toEqual([]);
        await close();
      }
    }
    const { page, close } = await openPage(harness, '/bare', narrow());
    await page.screenshot({ path: '.verification/review-reading/bare-360.png', fullPage: true });
    await close();
  }, 120_000);
});

describe('missing attribution in listings and on the homepage', () => {
  it('renders no label, placeholder or empty element', async () => {
    const container = await AstroContainer.create();
    const card = await container.renderToString(PublicPassage, { props: { excerpt: excerpt('bare') } });
    expect(card).not.toMatch(/Unknown|public-passage__meta|<cite|<span><\/span>/);
    // No label: the link is named by the passage it shows, so a screen reader reads the passage.
    expect(card).not.toContain('aria-label=');
    expect(card).toContain('aria-labelledby="passage-bare"');
    expect(card).toContain('A fictional passage written for this check.');
    const passage = { slug: 'p', body: 'A fictional passage.', author: '', work: '' };
    const home = await container.renderToString(HomepageSections, { props: { content: [
      { key: 'featured', heading: 'Featured passage', passages: [passage] },
      { key: 'long-reading', heading: 'A longer reading', passages: [passage] },
      { key: 'bookshelf', heading: 'From the bookshelf', book: { title: 'Invented Work', slug: 'w', author: '' }, passages: [passage] },
      { key: 'recent', heading: 'Recently added', passages: [passage], hasMore: false },
    ] } });
    // The empty live region for "load more" is meant to be there.
    expect(home.replace(/<p[^>]*data-load-status[^>]*><\/p>/, '')).not.toMatch(/Unknown|passage-link__author|class="attribution|<p[^>]*>\s*<\/p>/);
  });

  it('is not invented by the content mapper either', () => {
    const source = readFileSync('src/lib/content-repository.ts', 'utf8') + readFileSync('src/lib/homepage-repository.ts', 'utf8') + readFileSync('src/components/PublicPassage.astro', 'utf8');
    expect(source).not.toMatch(/Unknown (author|source)/);
  });
});
