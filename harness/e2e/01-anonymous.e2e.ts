/** Read-only, no session. */
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { url } from './app.ts';
import { requireServer, VIEWPORT } from './session.ts';

let browser: Browser;
beforeAll(async () => { await requireServer(); browser = await launchChromium(); });
afterAll(async () => { await browser?.close(); });

describe('anonymous access (read-only)', () => {
  it('sends administration pages to sign-in and refuses the private API', async () => {
    const context = await browser.newContext(VIEWPORT);
    const page = await context.newPage();
    for (const path of ['/admin', '/admin/excerpts', '/admin/recycle', '/admin/export', '/admin/activity']) {
      await page.goto(url(path));
      expect(new URL(page.url()).pathname).toBe('/admin/login');
    }
    expect(await page.locator('input[name="email"], input[name="password"]').count()).toBe(2);
    const api = await page.goto(url('/api/admin/session'));
    expect(new URL(page.url()).pathname === '/api/admin/session' ? api?.status() : 401).toBe(401);
    // A posted export request is turned away before any file exists.
    const posted = await context.request.post(url('/admin/export'), { headers: { origin: url('') }, form: { csrf: 'none' }, maxRedirects: 0 });
    expect([posted.status(), posted.headers().location, posted.headers()['content-disposition']]).toEqual([303, '/admin/login', undefined]);
    await context.close();
  });

  it('serves public pages without overflow at 360px', async () => {
    const context = await browser.newContext(VIEWPORT);
    const page = await context.newPage();
    for (const path of ['/', '/excerpts', '/authors', '/books', '/topics']) {
      expect((await page.goto(url(path)))?.status(), path).toBe(200);
      expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), path).toBe(true);
    }
    expect((await page.goto(url('/excerpts/e2e-does-not-exist')))?.status()).toBe(404);
    await context.close();
  });
});
