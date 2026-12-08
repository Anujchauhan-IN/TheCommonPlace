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
  for (const path of ['/admin', '/admin/excerpts', '/admin/excerpts?status=draft', '/admin/authors', '/admin/books', '/admin/editions', '/admin/topics', '/admin/recycle', '/admin/export', '/admin/activity', '/admin/excerpts/new']) {
    it(`loads ${path} without errors or overflow`, async () => {
      const { page, errors } = session;
      errors.length = 0;
      expect((await visit(page, path))?.status()).toBe(200);
      expect(await page.locator('.admin-inline-notice[role="alert"]').count()).toBe(0);
      expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
      expect(await policyProblems(page, errors)).toEqual([]);
    });
  }

  it('does not scroll sideways at 320px with doubled text', async () => {
    const { page } = session;
    const size = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 700 });
    const wide: string[] = [];
    for (const path of ['/admin', '/admin/excerpts', '/admin/authors', '/admin/books', '/admin/topics', '/admin/homepage', '/admin/settings', '/admin/recycle', '/admin/activity', '/admin/export', '/admin/excerpts/new']) {
      await visit(page, path);
      await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
      if (await page.evaluate('document.documentElement.scrollWidth > innerWidth')) wide.push(path);
    }
    if (size) await page.setViewportSize(size);
    expect(wide).toEqual([]);
  });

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

  it('shows editions on a book editing page and edition selection under Reference and context', async ({ skip }) => {
    const { page, errors } = session;
    errors.length = 0;
    await visit(page, '/admin/excerpts/new');
    expect(await page.locator('[data-source-picker="edition"]').isVisible()).toBe(false);
    await page.locator('[data-reference] > summary').click();
    expect(await page.locator('[data-source-picker="edition"]').isVisible()).toBe(true);
    expect(await page.locator('a[href="/admin/editions"]').count()).toBe(0);
    await visit(page, '/admin/books');
    const hrefs = await page.locator('.admin-record-list li > a').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
    if (!hrefs[0]) skip('There is no book to read.');
    // Console problems are judged for this page alone; each development page load adds the toolbar refusal.
    errors.length = 0;
    expect((await visit(page, `${hrefs[0]}/edit`))?.status()).toBe(200);
    expect(await page.locator('#editions h2').innerText()).toBe('Editions');
    expect(await page.locator('.admin-inline-notice[role="alert"]').count()).toBe(0);
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
    expect(await policyProblems(page, errors)).toEqual([]);
  });

  it('shows related counts and dates in the source directories', async ({ skip }) => {
    const { page } = session;
    let rows = 0;
    for (const collection of ['authors', 'books', 'topics']) {
      await visit(page, `/admin/${collection}`);
      const first = page.locator('.admin-record-list li > a').first();
      if (!await first.count()) continue;
      rows += 1;
      expect(await first.innerText(), collection).toMatch(/\d+ excerpts? · Updated \d/);
    }
    if (!rows) skip('There is no source record to read.');
  });

  for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 720 }]) {
    it(`opens each searchable selector over the form without moving or exposing fields at ${viewport.width}px`, async () => {
      const { page } = session;
      await page.setViewportSize(viewport);
      try {
        await visit(page, '/admin/excerpts/new');
        await page.locator('[data-reference] > summary').click();
        const layout = () => page.evaluate(`[...document.querySelectorAll('.source-picker__label, .excerpt-metadata-group > summary')].map((node) => { const box = node.getBoundingClientRect(); const column = document.querySelector('.excerpt-editor__metadata').getBoundingClientRect(); return Math.round(box.top - column.top + document.querySelector('.excerpt-editor__metadata').scrollTop); })`);
        for (const kind of ['author', 'book', 'topic', 'edition']) {
          const picker = page.locator(`[data-source-picker="${kind}"]`);
          await picker.evaluate((node) => node.scrollIntoView({ block: 'center' }));
          const before = await layout();
          await picker.locator('[data-selector-toggle]').click();
          expect(await layout(), `${kind}: nothing moves`).toEqual(before);
          // Every sampled point of the open panel must belong to the panel, so a tap there cannot reach a control beneath.
          const covered = await picker.locator('.source-selector__panel').evaluate((panel) => {
            const box = panel.getBoundingClientRect();
            return [[8, 8], [box.width - 8, 8], [box.width / 2, box.height / 2], [8, box.height - 8], [box.width - 8, box.height - 8]].every(([x, y]) => panel.contains(document.elementFromPoint(box.left + x!, box.top + y!)));
          });
          expect(covered, `${kind}: panel fully visible and on top`).toBe(true);
          await page.keyboard.press('Escape');
          await picker.locator('.source-selector__panel').waitFor({ state: 'hidden' });
        }
        expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
      } finally { await page.setViewportSize({ width: 360, height: 740 }); }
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

describe('homepage placement shortcuts (read-only)', () => {
  it('shows placements on a published excerpt in all three places', async ({ skip }) => {
    const { page } = session;
    await visit(page, '/admin/excerpts?status=live');
    const href = (await page.locator('main a[href^="/admin/excerpts/"]').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))).find((value) => /^\/admin\/excerpts\/[0-9a-f-]{36}$/.test(value));
    if (!href) skip('There is no published excerpt to read.');
    for (const path of [href!, `${href}/edit`]) {
      await visit(page, path);
      expect(await page.locator('.homepage-placement').innerText(), path).toContain('Homepage:');
      expect(await page.locator('.homepage-placement a').getAttribute('href'), path).toBe(`${href}/placement`);
    }
    expect((await visit(page, `${href}/placement`))?.status()).toBe(200);
    expect(await page.locator('.placement-targets > li').count()).toBe(4);
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
    const publicHref = await page.getByRole('link', { name: 'View public page' }).getAttribute('href');
    await visit(page, publicHref!);
    expect(await page.locator('.homepage-placement').innerText()).toContain('Homepage:');
    const anonymousPage = await (await fetch(url(publicHref!), { signal: AbortSignal.timeout(90_000) })).text();
    expect(anonymousPage).not.toContain('class="homepage-placement"');
  });
});

describe('site settings (read-only)', () => {
  it('loads every section and previews without saving', async () => {
    const { page } = session;
    for (const section of ['general', 'about', 'editorial-policy', 'privacy', 'contact']) {
      expect((await visit(page, section === 'general' ? '/admin/settings' : `/admin/pages/${section}`))?.status(), section).toBe(200);
      expect(await page.locator('.admin-inline-notice[role="alert"]').count(), section).toBe(0);
      expect(await page.locator('.settings-form').count(), section).toBe(1);
      expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), section).toBe(true);
    }
    await visit(page, '/admin/pages/about');
    const revision = await page.locator('input[name="revision"]').inputValue();
    await page.locator('textarea[name="body"]').fill('Unsaved preview text');
    await Promise.all([page.waitForURL(/#preview$/, { timeout: 180_000 }), page.getByRole('button', { name: 'Preview' }).click()]);
    expect(await page.locator('#preview').innerText()).toContain('Unsaved preview text');
    await visit(page, '/admin/pages/about');
    expect(await page.locator('input[name="revision"]').inputValue()).toBe(revision);
    expect(await page.locator('textarea[name="body"]').inputValue()).not.toBe('Unsaved preview text');
  });
});
