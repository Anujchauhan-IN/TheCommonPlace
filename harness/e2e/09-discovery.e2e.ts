/** Phase 06.1 on the running site with the configured database. Reads only, anonymous. */
import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { url } from './app.ts';
import { requireServer } from './session.ts';

let browser: Browser;
let page: Page;
const problems: string[] = [];
beforeAll(async () => {
  await requireServer();
  browser = await launchChromium();
  page = await (await browser.newContext({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true })).newPage();
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => { // The development toolbar is the one inline script expected to be refused; any other fails in open().
    if (/Content Security Policy|Refused to/.test(message.text()) && !message.text().startsWith('Refused to execute inline script')) problems.push(message.text()); });
});
afterAll(async () => { await browser?.close(); });

const open = async (path: string, status = 200) => {
  const response = await page.goto(url(path), { waitUntil: 'networkidle', timeout: 120_000 });
  expect(response?.status(), path).toBe(status);
  expect(await page.evaluate('document.documentElement.scrollWidth'), path).toBeLessThanOrEqual(320);
  expect(await page.locator('script:not([src]):not([type="application/ld+json"])').evaluateAll((nodes) => nodes.filter((node) => !(node.textContent ?? '').includes('__astro_dev_toolbar__')).length), path).toBe(0);
};
const links = (selector: string) => page.locator(selector).evaluateAll((found) => [...new Set(found.map((link) => link.getAttribute('href') ?? ''))]);
// Passage cards are covered by their own link.
const passages = () => links('main .passage-card__link');

describe('public discovery (read-only)', () => {
  it('serves the listing, search and directory routes from the database', async () => {
    for (const path of ['/', '/excerpts', '/search', '/authors', '/books', '/topics', '/excerpts?page=999999', '/excerpts?sort=oldest', '/excerpts?sort=author']) {
      await open(path);
      expect(await page.locator('[role="alert"]').count(), path).toBe(0);
    }
    await open('/search?q=zzzz-nothing-here');
    expect(await page.locator('.inline-empty h2').innerText()).toBe('No matching passages');
    await open('/search?from=-10000&to=-9999');
    expect(await page.locator('.directory-count').innerText()).toBe('0 passages');
    for (const kind of ['excerpts', 'authors', 'books', 'topics']) await open(`/${kind}/e2e-does-not-exist`, 404);
    expect(problems).toEqual([]);
  });

  it('finds a published passage by words, phrase, partial author and filter, and follows its sources', async () => {
    await open('/excerpts');
    const [first] = await passages();
    expect(first, 'no published passage to check').toBeTruthy();
    await open(first ?? '');
    const text = (await page.locator('.reading-passage').innerText()).replace(/\s+/g, ' ').trim();
    const phrase = /(?:^| )(\p{L}{3,} \p{L}{3,} \p{L}{3,})(?= |$)/u.exec(text)?.[1] ?? /\p{L}{4,}/u.exec(text)?.[0] ?? '';
    expect(phrase).not.toBe('');
    const detail = await links('.reading-view header a');
    // A passage with no recorded author or source has no source details at all.
    const authorName = detail.some((href) => href.startsWith('/authors/')) ? await page.locator('.source-details dd').first().innerText() : '';
    const includes = async (query: Record<string, string>) => {
      // Walks the result pages, so a common word cannot hide the passage.
      for (let number = 1; number <= 10; number += 1) {
        await open(`/search?${new URLSearchParams({ ...query, page: String(number) })}`);
        if ((await passages()).includes(first ?? '')) return true;
        if (!await page.locator('.pagination a', { hasText: 'Next' }).count()) return false;
      }
      return false;
    };
    expect(await includes({ q: `"${phrase}"` }), 'phrase').toBe(true);
    expect(await includes({ q: phrase.split(' ').reverse().join(' ') }), 'keywords in another order').toBe(true);
    const checked = ['phrase', 'keywords'];
    const author = detail.find((href) => href.startsWith('/authors/'));
    if (author) {
      const part = authorName.split(',')[0]?.split(' ').at(-1)?.slice(0, 4) ?? '';
      expect(await includes({ q: part }), 'partial author').toBe(true);
      expect(await includes({ author: author.split('/')[2] ?? '' }), 'author filter').toBe(true);
      checked.push('partial author', 'author filter');
    }
    for (const href of detail.filter((item) => /^\/(authors|books|topics)\//.test(item))) {
      await open(href);
      expect(await passages(), href).toContain(first);
      checked.push(href.split('/')[1] ?? '');
    }
    // The archive and directories state no totals.
    for (const path of ['/excerpts', '/authors', '/books', '/topics']) {
      await open(path);
      expect(await page.locator('.directory-count, .eyebrow').count(), path).toBe(0);
    }
    console.log(`checked: ${checked.join(', ')}`);
    expect(problems).toEqual([]);
  });
});
