/**
 * Phase 05.3 site settings. Changes the saved settings and information pages, then restores them.
 * Runs only with E2E_MUTATE=yes and E2E_RUN_ID. Steps run in order.
 */
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launchChromium } from '../support.ts';
import { accept, url } from './app.ts';
import { mutationOptIn } from './config.ts';
import { openAuthenticated, requireServer, type Authenticated } from './session.ts';
import { confirmSave, field, fillForm, keepSettings, openSettings, pressSave, readForm, restoreSettings, SECTIONS } from './settings.ts';

const mutation = mutationOptIn();
const SLOW = 900_000;

describe.skipIf(!mutation)('site settings (changes the saved settings, then restores them)', { timeout: SLOW }, () => {
  const runId = mutation?.runId ?? 'unused';
  const tag = `e2e-${runId}`;
  const general = { brand: `Brand ${tag}`, description: `Description ${tag}`, footer_text: `Footer ${tag}`, contact_email: `${tag}@example.org` };
  let browser: Browser;
  let session: Authenticated;

  const publicPage = async (path: string) => {
    const reply = await fetch(url(path), { signal: AbortSignal.timeout(120_000) });
    expect(reply.status, path).toBe(200);
    return reply.text();
  };
  const dialog = () => session.page.locator('dialog.confirm-dialog[open]');

  beforeAll(async () => {
    await requireServer();
    browser = await launchChromium();
    session = await openAuthenticated(browser);
    await keepSettings(session.page, runId);
  }, SLOW);

  afterAll(async () => {
    try { if (session) await restoreSettings(session.page, runId); }
    finally { await session?.close(); await browser?.close(); }
  }, SLOW);

  it('previews without saving, and resets only after confirmation', async () => {
    const { page } = session;
    await openSettings(page, 'general');
    const before = await readForm(page, 'general');
    await fillForm(page, general);
    await Promise.all([page.waitForURL(/#preview$/, { timeout: 120_000 }), page.getByRole('button', { name: 'Preview' }).click()]);
    expect(await page.locator('#preview').innerText()).toContain(general.brand);
    expect(await publicPage('/')).not.toContain(tag);

    await page.getByRole('button', { name: 'Reset to saved' }).click();
    await dialog().locator('[data-cancel]').click();
    expect(await field(page, 'brand').inputValue()).toBe(general.brand);
    await page.getByRole('button', { name: 'Reset to saved' }).click();
    await Promise.all([page.waitForURL((address) => !address.hash && address.searchParams.get('section') === 'general', { timeout: 120_000 }), accept(page)]);
    await page.waitForLoadState('networkidle');
    expect(await readForm(page, 'general')).toEqual(before);
  });

  it('saves only after confirmation and shows the values publicly, with the contact link', async () => {
    const { page } = session;
    await openSettings(page, 'general');
    await fillForm(page, general);
    await pressSave(page);
    await dialog().locator('[data-cancel]').click();
    expect(await publicPage('/'), 'cancelling saves nothing').not.toContain(tag);
    await confirmSave(page);
    expect(await page.locator('.admin-inline-notice').innerText()).toBe('Saved. The website now shows it.');

    const home = await publicPage('/');
    expect(home).toContain(`<title>${general.brand}</title>`);
    for (const value of [general.description, 'href="/contact"']) expect(home).toContain(value);
    expect(await publicPage('/contact')).toContain(`mailto:${general.contact_email}`);
    expect(await publicPage('/about')).toContain(`About ${general.brand}`);
  });

  it('shows saved page text, and the built-in text again when blank', async () => {
    const { page } = session;
    for (const section of SECTIONS.slice(1)) {
      await openSettings(page, section);
      await fillForm(page, { body: `First ${section} ${tag}\n\nSecond paragraph` });
      await confirmSave(page);
      const shown = await publicPage(`/${section}`);
      expect(shown, section).toContain(`First ${section} ${tag}`);
      expect(shown, section).toContain('Second paragraph');
    }
    await openSettings(page, 'privacy');
    await fillForm(page, { body: '' });
    await confirmSave(page);
    const privacy = await publicPage('/privacy');
    expect(privacy).toContain('sets no cookies while you read its public pages');
    expect(privacy).not.toContain(`First privacy ${tag}`);
  });

  it('refuses a stale save and leaves the newer value', async () => {
    const { page, context } = session;
    await openSettings(page, 'general');
    const other = await context.newPage();
    try {
      await openSettings(other, 'general');
      await fillForm(other, { footer_text: `Newer ${tag}` });
      await confirmSave(other);
    } finally { await other.close(); }
    await fillForm(page, { footer_text: `Stale ${tag}` });
    await pressSave(page);
    await Promise.all([page.waitForResponse((reply) => reply.request().method() === 'POST', { timeout: 120_000 }), accept(page)]);
    await page.locator('.admin-inline-notice[role="alert"]').waitFor({ timeout: 120_000 });
    expect(await page.locator('.admin-inline-notice[role="alert"]').innerText()).toContain('changed elsewhere');
    const home = await publicPage('/');
    expect(home).toContain(`Newer ${tag}`);
    expect(home).not.toContain(`Stale ${tag}`);
  });

  it('keeps the Contact page and its link when the email is cleared, without claiming an address', async () => {
    const { page } = session;
    await openSettings(page, 'general');
    await fillForm(page, { contact_email: '' });
    await confirmSave(page);
    // Contact is an ordinary informational page: only its published and hidden state decide whether it is listed.
    expect(await publicPage('/')).toContain('href="/contact"');
    const contact = await publicPage('/contact');
    expect(contact).not.toContain('mailto:');
    expect(contact).toContain('No public contact address has been configured.');
  });
});
