/** Signed in, changes nothing: opens directories and, for one existing excerpt, its detail and history pages. */
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { visit } from './app.ts';
import { openAuthenticated, policyProblems, requireServer, type Authenticated } from './session.ts';

let browser: Browser;
let session: Authenticated;
beforeAll(async () => { await requireServer(); browser = await launchChromium(); session = await openAuthenticated(browser); });
afterAll(async () => { await session?.close(); await browser?.close(); });

describe('administration (read-only)', () => {
  for (const path of ['/admin', '/admin/excerpts', '/admin/excerpts?status=draft', '/admin/authors', '/admin/books', '/admin/editions', '/admin/topics', '/admin/recycle', '/admin/excerpts/new']) {
    it(`loads ${path} without errors or overflow`, async () => {
      const { page, errors } = session;
      errors.length = 0;
      expect((await visit(page, path))?.status()).toBe(200);
      expect(await page.locator('.admin-inline-notice[role="alert"]').count()).toBe(0);
      expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
      expect(await policyProblems(page, errors)).toEqual([]);
    });
  }

  it('shows a Version history button on an existing excerpt and lists its history', async ({ skip }) => {
    const { page } = session;
    await visit(page, '/admin/excerpts');
    const first = page.locator('.excerpt-record-list li > a').first();
    if (!await first.count()) skip('There is no excerpt to read.');
    await visit(page, (await first.getAttribute('href')) ?? '/admin/excerpts');
    const history = page.getByRole('link', { name: 'Version history' });
    expect(await history.isVisible()).toBe(true);
    await history.click();
    await page.waitForURL(/\/history$/);
    expect(await page.locator('.history-list > li, .admin-empty-state').count()).toBeGreaterThan(0);
  });
});
