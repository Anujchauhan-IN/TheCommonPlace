/**
 * Phase 09: the sign-out warning with unsent text, and that a signed-out session cannot be revived.
 * ENDS THE SAVED SESSION, so it runs only with E2E_SIGNOUT=yes. Autosave requests are blocked, so nothing reaches
 * the database: the unsent text exists only in this temporary browser context.
 */
import type { Browser } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { accessTokenFrom } from './access.ts';
import { accept, url, visit } from './app.ts';
import { projectRef } from './config.ts';
import { forgetSession, openAuthenticated, requireServer, type Authenticated } from './session.ts';

describe.skipIf(process.env.E2E_SIGNOUT !== 'yes')('sign-out (ends the saved session)', { timeout: 600_000 }, () => {
  let browser: Browser;
  let session: Authenticated;
  beforeAll(async () => { await requireServer(); browser = await launchChromium(); session = await openAuthenticated(browser); });
  afterAll(async () => { await session?.context.close(); await browser?.close(); forgetSession(); });

  it('warns about unsent text, keeps the session on cancel, and ends it for good on confirm', async () => {
    const { page, context } = session;
    await page.route('**/api/admin/excerpts/**', (route) => route.abort());
    await visit(page, '/admin/excerpts/new');
    await page.locator('textarea[name="body"]').fill('Unsent sign-out check text that never reaches the server.');
    await page.waitForTimeout(4_000);
    page.on('dialog', (dialog) => void dialog.accept()); // The browser's own leave-page warning.
    await visit(page, '/admin');
    const signOut = async () => {
      await page.locator('.admin-mobile-menu > summary').click();
      await page.locator('.admin-mobile-menu form[action="/admin/logout"] button').click();
    };
    await signOut();
    const warning = page.locator('dialog.confirm-dialog[open]');
    await warning.waitFor({ timeout: 60_000 });
    expect(await warning.innerText()).toContain('Unsaved excerpt text is stored on this device');
    await page.keyboard.press('Escape');
    expect((await context.request.get(url('/api/admin/session'))).status()).toBe(200);

    const token = accessTokenFrom(await context.cookies(), projectRef());
    const cookies = (await context.cookies()).map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
    await visit(page, '/admin');
    await signOut();
    await warning.waitFor({ timeout: 60_000 });
    await Promise.all([page.waitForURL((address) => address.pathname.startsWith('/admin/login'), { timeout: 120_000 }), accept(page)]);

    const env = (name: string) => (readFileSync('.env', 'utf8').split('\n').find((line) => line.startsWith(`${name}=`)) ?? '').slice(name.length + 1).trim().replace(/^["']|["']$/g, '').replace(/\/$/, '');
    const rpc = async (path: string, body?: unknown) => {
      const reply = await fetch(`${env('PUBLIC_SUPABASE_URL')}/rest/v1/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { apikey: env('PUBLIC_SUPABASE_PUBLISHABLE_KEY'), Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(120_000) });
      return await reply.json().catch(() => null) as { code?: string } | unknown[] | boolean | null;
    };
    // The access token is still within its lifetime; the ended administrator session must refuse it all the same.
    expect(await rpc('admin_users?select=user_id')).toEqual([]);
    expect(await rpc('rpc/touch_admin_session', {})).toBe(false);
    expect((await rpc('rpc/establish_admin_session', {}) as { code?: string }).code).toBe('55000');
    expect(await rpc('admin_users?select=user_id')).toEqual([]);
    const old = await fetch(url('/admin'), { redirect: 'manual', headers: { cookie: cookies }, signal: AbortSignal.timeout(120_000) });
    expect([old.status, old.headers.get('location')]).toEqual([303, '/admin/login']);
  });
});
