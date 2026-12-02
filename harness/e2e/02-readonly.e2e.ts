/** Signed in, changes nothing: opens directories and, for one existing excerpt, its detail and history pages. */
import type { Browser } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { url, visit } from './app.ts';
import { openAuthenticated, policyProblems, requireServer, type Authenticated } from './session.ts';

let browser: Browser;
let session: Authenticated;
beforeAll(async () => { await requireServer(); browser = await launchChromium(); session = await openAuthenticated(browser); });
afterAll(async () => { await session?.close(); await browser?.close(); });

describe('administration (read-only)', () => {
  for (const path of ['/admin', '/admin/excerpts', '/admin/excerpts?status=draft', '/admin/authors', '/admin/books', '/admin/editions', '/admin/topics', '/admin/recycle', '/admin/export', '/admin/excerpts/new']) {
    it(`loads ${path} without errors or overflow`, async () => {
      const { page, errors } = session;
      errors.length = 0;
      expect((await visit(page, path))?.status()).toBe(200);
      expect(await page.locator('.admin-inline-notice[role="alert"]').count()).toBe(0);
      expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
      expect(await policyProblems(page, errors)).toEqual([]);
    });
  }

  it('downloads a readable export without account or session data', async () => {
    const { page } = session;
    await visit(page, '/admin/export');
    const [download, response] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.waitForEvent('response', { predicate: (reply) => reply.request().method() === 'POST', timeout: 60_000 }), page.getByRole('button', { name: 'Download export' }).click()]);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    expect(download.suggestedFilename()).toMatch(/^commonplace-export-.*\.json$/);
    // The file holds private writing, so it is deleted as soon as it has been read.
    const text = readFileSync(await download.path(), 'utf8');
    await download.delete();
    const file = JSON.parse(text) as { schema_version: number; data: Record<string, Array<Record<string, unknown>>> };
    expect(file.schema_version).toBe(1);
    expect(Object.keys(file.data)).toHaveLength(17);
    // Failures report names only, never the file's contents.
    const keys = new Set<string>();
    JSON.stringify(file, (key, value: unknown) => { keys.add(key); return value; });
    expect([...keys].filter((key) => /^(actor_id|user_id|session_id|hashed_key|password|access_token|refresh_token|totp|secret)$/i.test(key))).toEqual([]);
    for (const table of ['admin_users', 'admin_sessions', 'admin_activity', 'abuse_limits']) expect(keys.has(table), table).toBe(false);
    const identity = await (await page.context().request.get(url('/api/admin/session'))).json() as { admin_id: string };
    expect(text.includes(identity.admin_id), 'the administrator identifier is in the file').toBe(false);
    const secrets = (await page.context().cookies()).filter((cookie) => cookie.value.length >= 16);
    expect(secrets.filter((cookie) => text.includes(cookie.value)).map((cookie) => cookie.name)).toEqual([]);
  });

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
