import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import HomepageSections from '../src/components/HomepageSections.astro';
import type { HomepageContent } from '../src/lib/homepage-repository';
import { openPage, startHarness, type Harness } from './support';

const LONG = Array.from({ length: 4 }, (_, index) => `Paragraph ${index + 1}: ${'the quick brown fox jumps over the lazy dog and keeps on running. '.repeat(4)}`).join('\n\n');
const passage = (slug: string, body: string) => ({ slug, body, author: 'A Writer', work: '' });
const content: HomepageContent = [
  { key: 'featured', heading: 'Featured', passages: [passage('f-long', LONG), passage('f-short', 'Brief.')] },
  { key: 'long-reading', heading: 'A longer reading', passages: [passage('l-long', LONG), passage('l-short', 'Brief.')] },
  { key: 'author', heading: 'Author spotlight', author: { slug: 'writer', name: 'A Writer' }, passages: [passage('a-long', LONG), passage('a-short', 'Brief.')] },
  { key: 'bookshelf', heading: 'Bookshelf', book: { slug: 'book', title: 'A Book', author: 'A Writer' }, passages: [passage('b-long', LONG), passage('b-short', 'Brief.')] },
  { key: 'recent', heading: 'Recently added', passages: [passage('r-long', LONG), passage('r-short', 'Brief.')], hasMore: true, next: 'cursor' },
];
const LONG_SLUGS = ['f-long', 'l-long', 'a-long', 'b-long', 'r-long'];
const SHORT_SLUGS = ['f-short', 'l-short', 'a-short', 'b-short', 'r-short'];
/** Exactly three lines fit; a fourth, however short, must be offered. */
const breaks = (lines: number) => Array.from({ length: lines }, (_, index) => `gypsy ${index + 1}`).join('\n');

let harness: Harness;
let batch = '';

beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (sections: HomepageContent) => container.renderToString(HomepageSections, { props: { content: sections, loadMore: true } });
  const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main class="page-shell">${body}</main></body></html>`;
  batch = page(`<div data-recent-batch>${(await render([{ key: 'recent', heading: 'Recently added', passages: [passage('later-long', LONG)], hasMore: false }])).replace(/<script[\s\S]*?<\/script>/g, '')}</div>`);
  const home = page(await render(content));
  const stubs = Object.fromEntries([...LONG_SLUGS, ...SHORT_SLUGS, 'later-long'].map((slug) => [`/excerpts/${slug}`, page('passage page')]));
  harness = await startHarness({ '/': home, ...stubs });
});
afterAll(async () => { await harness?.close(); });

type Opened = Awaited<ReturnType<typeof openPage>>['page'];
const card = (page: Opened, slug: string) => page.locator('[data-passage-card]', { has: page.locator(`a[href="/excerpts/${slug}"]`) });
const toggle = (page: Opened, slug: string) => card(page, slug).locator('button');
const state = async (page: Opened, slug: string) => (await toggle(page, slug).innerText()).replace('… ', '');
/** Lines of passage text currently shown, and the text itself. */
const shown = (page: Opened, slug: string) => card(page, slug).locator('.passage-text').evaluate((element) => ({
  lines: Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element.querySelector('p')!).lineHeight)),
  paragraphs: [...element.querySelectorAll('p')].map((p) => [...p.childNodes].filter((node) => node.nodeName !== 'BUTTON').map((node) => node.textContent).join('')).join('\n\n'),
}));

describe('homepage passage previews', () => {
  for (const [width, height, theme] of [[320, 640, 'light'], [360, 740, 'dark'], [768, 900, 'light'], [1280, 800, 'light']] as const) {
    it(`shows previews and opens each card on its own at ${width}px ${theme}`, async () => {
      const mobile = width < 640;
      const { page, errors, close } = await openPage(harness, '/', { viewport: { width, height }, colorScheme: theme, hasTouch: mobile, isMobile: mobile });
      const press = (slug: string) => mobile ? toggle(page, slug).tap() : toggle(page, slug).click();
      await toggle(page, 'f-long').waitFor();
      await page.screenshot({ path: `.verification/previews/home-${width}.png`, fullPage: true });
      for (const slug of LONG_SLUGS) {
        expect(await toggle(page, slug).isVisible(), slug).toBe(true);
        expect(await state(page, slug), slug).toBe('See more');
        expect((await shown(page, slug)).lines, slug).toBe(3);
        // At the end of the third line, above the attribution, with a finger-sized target around it.
        const place = await card(page, slug).evaluate((element) => {
          const text = element.querySelector('.passage-text')!.getBoundingClientRect();
          const button = element.querySelector('button')!;
          const box = button.getBoundingClientRect();
          const by = element.querySelector('.passage-link__author, .attribution')!.getBoundingClientRect();
          const line = parseFloat(getComputedStyle(element.querySelector('p')!).lineHeight);
          button.scrollIntoView({ block: 'center' });
          const now = button.getBoundingClientRect();
          const hit = (dy: number) => document.elementFromPoint(now.left + now.width / 2, now.top + now.height / 2 + dy)?.closest('button') === button;
          // The second line keeps the full width: the control starts no higher than the third.
          return { onThirdLine: box.top >= text.top + 2 * line && box.top < text.top + 2.5 * line, atRight: text.right - box.right < 3, beforeAuthor: box.bottom <= by.top + 1, target: hit(-20) && hit(20) };
        });
        expect(place, slug).toEqual({ onThirdLine: true, atRight: true, beforeAuthor: true, target: true });
      }
      for (const slug of SHORT_SLUGS) expect(await toggle(page, slug).isVisible(), slug).toBe(false);
      expect(await page.locator('a button, button a').count()).toBe(0);
      for (const slug of LONG_SLUGS) {
        const before = await card(page, slug).boundingBox();
        await press(slug);
        const open = await shown(page, slug);
        expect([await state(page, slug), await toggle(page, slug).getAttribute('aria-expanded'), new URL(page.url()).pathname], slug).toEqual(['See less', 'true', '/']);
        // Open, the control follows the last word and the attribution stays below it.
        expect(await card(page, slug).evaluate((element) => element.querySelector('p:last-child')!.lastElementChild?.tagName), slug).toBe('BUTTON');
        expect(open.lines, slug).toBeGreaterThan(8);
        expect(open.paragraphs, slug).toBe(LONG);
        for (const other of LONG_SLUGS.filter((item) => item !== slug)) expect(await toggle(page, other).getAttribute('aria-expanded'), `${slug} opened ${other}`).toBe('false');
        await press(slug);
        expect([await state(page, slug), (await shown(page, slug)).lines], slug).toEqual(['See more', 3]);
        expect(Math.abs((await card(page, slug).boundingBox())!.height - before!.height), slug).toBeLessThan(1);
      }
      // Two cards stay open together.
      await press('f-long');
      await press('r-long');
      expect(await page.locator('[aria-expanded="true"]').count()).toBe(2);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBe(0);
      expect(errors).toEqual([]);
      await close();
    });
  }

  it('opens the passage page from anywhere on the card, by touch', async () => {
    const { page, close } = await openPage(harness, '/', { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    await toggle(page, 'f-long').waitFor();
    for (const slug of [...LONG_SLUGS, ...SHORT_SLUGS]) {
      // The text, the card's lower corner (beside the toggle) and its author line or top edge.
      for (const spot of ['text', 'corner', 'top'] as const) {
        await page.goto(`${harness.url}/`);
        if (LONG_SLUGS.includes(slug)) await toggle(page, slug).waitFor();
        const target = spot === 'text' ? card(page, slug).locator('.passage-text') : card(page, slug);
        await target.scrollIntoViewIfNeeded();
        const box = (await target.boundingBox())!;
        const point = spot === 'text' ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : spot === 'corner' ? { x: box.x + box.width - 40, y: box.y + box.height - 10 } : { x: box.x + 40, y: box.y + 8 };
        await page.evaluate(([y]) => window.scrollBy(0, y! - window.innerHeight / 2), [point.y]);
        const after = (await target.boundingBox())!;
        await Promise.all([page.waitForURL(new RegExp(`/excerpts/${slug}$`), { timeout: 5000 }), page.touchscreen.tap(point.x, point.y + after.y - box.y)]).catch(() => { throw new Error(`${slug} ${spot} did not open`); });
      }
    }
    await close();
  }, 120_000);

  it('works from the keyboard', async () => {
    const { page, errors, close } = await openPage(harness, '/', { viewport: { width: 1280, height: 800 } });
    await toggle(page, 'f-long').waitFor();
    await card(page, 'f-long').locator('a').focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate('document.activeElement.getAttribute("aria-controls")')).toBe('featured-f-long');
    await page.keyboard.press('Enter');
    expect(await toggle(page, 'f-long').getAttribute('aria-expanded')).toBe('true');
    await page.keyboard.press('Space');
    expect([await toggle(page, 'f-long').getAttribute('aria-expanded'), new URL(page.url()).pathname]).toEqual(['false', '/']);
    await page.keyboard.press('Shift+Tab');
    await Promise.all([page.waitForURL(/\/excerpts\/f-long$/), page.keyboard.press('Enter')]);
    expect(errors).toEqual([]);
    await close();
  });

  it('offers the control on passages loaded later', async () => {
    const { page, errors, close } = await openPage(harness, '/', { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    await page.route('**/?before=*', (route) => route.fulfill({ contentType: 'text/html', body: batch }));
    await page.getByRole('link', { name: 'Load more' }).tap();
    await toggle(page, 'later-long').waitFor();
    await toggle(page, 'later-long').tap();
    expect([await state(page, 'later-long'), new URL(page.url()).pathname]).toEqual(['See less', '/']);
    expect(errors).toEqual([]);
    await close();
  });
});

describe('the three-line boundary', () => {
  it('offers the control for a fourth line and not for three, in every section style', async () => {
    const container = await AstroContainer.create();
    const sections = content.map((section) => ({ ...section, passages: [passage(`three-${section.key}`, breaks(3)), passage(`four-${section.key}`, breaks(4))] })) as HomepageContent;
    const html = await container.renderToString(HomepageSections, { props: { content: sections } });
    const own = await startHarness({ '/': `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main>${html}</main></body></html>` });
    for (const width of [320, 1280]) {
      const { page, close } = await openPage(own, '/', { viewport: { width, height: 800 } });
      await toggle(page, 'four-featured').waitFor();
      for (const section of content) {
        expect(await toggle(page, `three-${section.key}`).isVisible(), `three ${section.key} ${width}`).toBe(false);
        expect(await toggle(page, `four-${section.key}`).isVisible(), `four ${section.key} ${width}`).toBe(true);
      }
      await close();
    }
    await own.close();
  });
});
