/** Phase 06.2 on the running site. Reads only; the only writes are to this test browser's own storage. */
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
  const context = await browser.newContext({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  page = await context.newPage();
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => { if (/Content Security Policy|Refused to/.test(message.text()) && !message.text().startsWith('Refused to execute inline script')) problems.push(message.text()); });
});
afterAll(async () => { await browser?.close(); });

const open = async (path: string) => {
  expect((await page.goto(url(path), { waitUntil: 'networkidle', timeout: 120_000 }))?.status(), path).toBe(200);
  expect(await page.evaluate('document.documentElement.scrollWidth'), path).toBeLessThanOrEqual(320);
};

describe('reader utilities (read-only)', () => {
  it('moves between random passages without an immediate repeat', async () => {
    await open('/');
    expect(await page.locator('main a[href^="/excerpts/"]').count(), 'homepage passages').toBeGreaterThan(0);
    await open('/random');
    const seen = [new URL(page.url()).pathname];
    for (let step = 0; step < 3; step += 1) {
      await page.getByLabel('Open menu').click();
      await page.getByRole('link', { name: 'Random passage' }).click();
      await page.waitForURL((address) => address.pathname !== seen.at(-1), { timeout: 120_000 });
      await page.waitForLoadState('networkidle');
      seen.push(new URL(page.url()).pathname);
    }
    for (const path of seen) expect(path).toMatch(/^\/excerpts\/[^/]+$/);
  });

  it('saves, lists, copies and removes a real passage and keeps the reading size', async () => {
    await open('/excerpts');
    const path = await page.locator('main .public-passage__open').first().getAttribute('href') ?? '';
    await open(path);
    const copy = await page.locator('[data-copy-text]').inputValue();
    expect(copy).not.toContain('Unknown');
    expect(copy.trim().endsWith(path)).toBe(true);
    await page.locator('[data-copy]').click();
    await page.getByText('Copied with attribution.').waitFor();
    await page.getByLabel('Larger text').click();
    await page.locator('[data-save]').click();
    await page.getByText('Saved on this device.').waitFor();
    await open(path);
    expect(await page.locator('.reading-passage').evaluate((element) => getComputedStyle(element).fontSize)).toBe('20px');
    expect(await page.locator('[data-save]').innerText()).toBe('Saved');
    await open('/saved');
    await page.locator('.saved__item').first().waitFor({ timeout: 120_000 });
    expect(await page.locator('.saved__item .public-passage__open').getAttribute('href')).toBe(path);
    // An identifier that names nothing public is counted, kept until removed on request.
    await page.evaluate("localStorage.setItem('commonplace:v1:bookmarks', JSON.stringify([...JSON.parse(localStorage.getItem('commonplace:v1:bookmarks')), '00000000-0000-4000-8000-00000000dead']))");
    await open('/saved');
    await page.getByText('1 saved passage is not currently available.').waitFor({ timeout: 120_000 });
    await page.getByRole('button', { name: 'Remove unavailable' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.locator('[data-saved-empty]').waitFor({ timeout: 120_000 });
    expect((await page.request.get(url('/saved/passages?ids=nonsense'))).status()).toBe(400);
    await open('/privacy');
    expect(await page.locator('main').innerText()).toContain('saved passages');
    expect(problems).toEqual([]);
  });
});
