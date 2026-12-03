/** Phase 05.4 on the running site. Reads only: anonymous browsing, plus the signed-in Compose position. */
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { url, visit } from './app.ts';
import { openAuthenticated, policyProblems, requireServer, VIEWPORT } from './session.ts';

let browser: Browser;
beforeAll(async () => { await requireServer(); browser = await launchChromium(); });
afterAll(async () => { await browser?.close(); });

const narrow = { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true };

describe('public navigation (read-only)', () => {
  it('shows the bar with the right section on every public route and its detail pages', async () => {
    const context = await browser.newContext(narrow);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const check = async (path: string, current: string | null) => {
      await visit(page, path);
      expect(await page.locator('.mobile-tabbar').isVisible(), path).toBe(true);
      const marked = page.locator('.mobile-tabbar a[aria-current="page"]');
      expect(await marked.count() ? await marked.innerText() : null, path).toBe(current);
      expect(await page.evaluate('document.documentElement.scrollWidth'), path).toBeLessThanOrEqual(320);
    };
    const details: string[] = [];
    for (const [path, label] of [['/', 'Home'], ['/excerpts', 'Excerpts'], ['/authors', 'Authors'], ['/books', 'Books'], ['/topics', 'Topics']] as const) {
      await check(path, label);
      // An empty archive has no detail page to follow; the component test covers that state.
      const detail = path === '/' ? null : await page.locator(`main a[href^="${path}/"]`).evaluateAll((links) => links[0]?.getAttribute('href') ?? null);
      if (detail) { await check(detail, label); details.push(detail.split('/')[1] ?? ''); }
    }
    console.log(`detail pages checked: ${details.join(', ') || 'none (nothing published)'}`);
    for (const path of ['/about', '/contact', '/privacy', '/editorial-policy']) await check(path, null);
    await page.getByLabel('Open menu').click();
    const menu = page.locator('.site-menu__panel');
    for (const name of ['My Commonplace', 'About', 'Editorial policy', 'Privacy']) expect(await menu.getByRole('link', { name, exact: true }).isVisible(), name).toBe(true);
    for (const name of ['Excerpts', 'Authors', 'Editorial desk']) expect(await menu.getByRole('link', { name }).count(), name).toBe(0);
    await page.goto(url('/admin/login'), { waitUntil: 'networkidle', timeout: 120_000 });
    expect(await page.locator('.mobile-tabbar').count()).toBe(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  it('filters each directory against the server without losing the focus', async () => {
    const context = await browser.newContext(narrow);
    const page = await context.newPage();
    for (const [path, noun] of [['/authors', 'author'], ['/books', 'book'], ['/topics', 'topic']] as const) {
      await visit(page, path);
      const input = page.locator('#directory-query');
      await input.pressSequentially('zzzz-nothing');
      await page.waitForURL((address) => address.searchParams.get('q') === 'zzzz-nothing', { timeout: 120_000 });
      expect(await page.locator('.directory-count').innerText(), path).toBe(`0 ${noun}s`);
      expect(await page.locator('.inline-empty h2').innerText(), path).toBe(`No matching ${noun}s`);
      expect(await input.evaluate((element) => element === element.ownerDocument.activeElement), path).toBe(true);
      expect(new URL(page.url()).searchParams.get('q'), path).toBe('zzzz-nothing');
      await input.fill('');
      await page.waitForURL((address) => !address.search, { timeout: 120_000 });
      expect(await page.locator('.inline-empty h2', { hasText: 'No matching' }).count(), path).toBe(0);
    }
    await context.close();
  });

  it('keeps Compose above the bar for the signed-in administrator', async () => {
    const session = await openAuthenticated(browser);
    try {
      const { page, errors } = session;
      expect(VIEWPORT.viewport?.width).toBeLessThan(600);
      errors.length = 0;
      expect((await visit(page, '/excerpts'))?.status()).toBe(200);
      const compose = await page.locator('.floating-compose-action').boundingBox();
      const bar = await page.locator('.mobile-tabbar').boundingBox();
      expect(compose && bar ? compose.y + compose.height <= bar.y : false).toBe(true);
      expect(await policyProblems(page, errors)).toEqual([]);
    } finally { await session.close(); }
  });
});
