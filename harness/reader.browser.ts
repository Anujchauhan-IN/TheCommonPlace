import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import ReadingPage from '../src/pages/excerpts/[slug].astro';
import SavedPage from '../src/pages/saved.astro';
import ReadingTools from '../src/components/ReadingTools.astro';
import { openPage, startHarness, useClipboard, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));

const SAVED = '00000000-0000-4000-8000-000000000001';
const GONE = '00000000-0000-4000-8000-000000000002';
let harness: Harness;
// A leading line break, indentation, markup characters and a trailing space must all arrive unchanged.
const EXACT = '\n  “First” line & <second>;\n    indented…\n\nA new paragraph. ';

beforeAll(async () => {
  const container = await AstroContainer.create();
  const locals = { showAdministration: false } as App.Locals;
  const slug = 'where-i-lived-and-what-i-lived-for';
  const reading = await container.renderToString(ReadingPage, { partial: false, locals, params: { slug }, request: new Request(`http://harness/excerpts/${slug}`) });
  const tools = await container.renderToString(ReadingTools, { props: { excerptId: SAVED, url: 'https://example.test/excerpts/a', title: 'A', copyText: 'Body\n\nhttps://example.test/excerpts/a' } });
  const exact = (await container.renderToString(ReadingTools, { props: { title: 'A', copyText: EXACT } })).replace(/<script[\s\S]*?<\/script>/g, '');
  // Fixtures have no identifiers, so the saved control is exercised on its own.
  harness = await startHarness({
    [`/excerpts/${slug}`]: reading,
    '/tools': reading.replace(/<div class="reading-tools"[\s\S]*?<\/textarea>\s*<\/div>/, () => tools.replace(/<script[\s\S]*?<\/script>/g, '')),
    '/exact': reading.replace(/<div class="reading-tools"[\s\S]*?<\/textarea>\s*<\/div>/, () => exact),
    '/saved': await container.renderToString(SavedPage, { partial: false, locals, request: new Request('http://harness/saved') }),
  });
});
afterAll(async () => { await harness?.close(); });

const narrow = { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true };
const size = (page: Awaited<ReturnType<typeof openPage>>['page']) => page.locator('.reading-passage').evaluate((element) => getComputedStyle(element).fontSize);

describe('reading tools', () => {
  it('changes and keeps the text size without losing the theme, at 320px', async () => {
    const { page, errors, close } = await openPage(harness, '/tools', narrow);
    expect(await size(page)).toBe('22px');
    await page.getByLabel('Smaller text').click();
    expect(await size(page)).toBe('20px');
    await page.getByLabel('Open menu').click();
    await page.locator('.menu-theme [data-theme-toggle]').click();
    await page.keyboard.press('Escape');
    for (let step = 0; step < 2; step += 1) await page.getByLabel('Larger text').click();
    expect(await size(page)).toBe('24px');
    expect(await page.getByLabel('Larger text').isDisabled()).toBe(true);
    await page.reload({ waitUntil: 'networkidle' });
    expect(await size(page)).toBe('24px');
    expect(await page.evaluate("JSON.parse(localStorage.getItem('commonplace:v1:preferences'))")).toEqual({ theme: 'dark', fontSize: 24 });
    expect(await page.locator('html').getAttribute('data-theme')).toBe('dark');
    for (const button of await page.locator('.reading-tools button').all()) expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect(errors).toEqual([]);
    await close();
  });

  it('saves and removes, copies, and shares with a copy fallback', async () => {
    const { page, context, errors, close } = await openPage(harness, '/tools', narrow);
    await useClipboard(context, page);
    const save = page.locator('[data-save]');
    await save.click();
    expect([await save.getAttribute('aria-pressed'), await save.getAttribute('aria-label')]).toEqual(['true', 'Saved']);
    expect(await page.evaluate("localStorage.getItem('commonplace:v1:bookmarks')")).toBe(JSON.stringify([SAVED]));
    await save.click();
    expect(await page.evaluate("localStorage.getItem('commonplace:v1:bookmarks')")).toBe('[]');
    await page.locator('[data-copy]').click();
    await page.locator('[data-copy][data-copied]').waitFor();
    expect(await page.evaluate('navigator.clipboard.readText()')).toBe('Body\n\nhttps://example.test/excerpts/a');
    await page.evaluate('Object.defineProperty(navigator, "share", { value: undefined, configurable: true })');
    await page.locator('[data-share]').click();
    await page.getByText('Link copied.').waitFor();
    await page.evaluate('Object.defineProperty(navigator, "share", { value: async (data) => { window.shared = data; }, configurable: true })');
    await page.locator('[data-share]').click();
    await page.waitForFunction('window.shared?.url === "https://example.test/excerpts/a"');
    expect(errors).toEqual([]);
    await close();
  });

  it('copies the passage exactly, confirms on the button for about 1.5 seconds and survives repeated taps', async () => {
    const { page, context, errors, close } = await openPage(harness, '/exact', narrow);
    await useClipboard(context, page);
    const button = page.locator('[data-copy]');
    const icons = () => button.evaluate((element) => [...element.querySelectorAll('span')].map((span) => getComputedStyle(span).display !== 'none'));
    const announced = page.locator('[data-copy-status]');
    expect(await icons()).toEqual([true, false]);
    await button.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-copy][data-copied]').waitFor();
    expect(await page.evaluate('navigator.clipboard.readText()')).toBe(EXACT);
    expect(await icons()).toEqual([false, true]);
    expect(await announced.textContent()).toBe('Excerpt copied.');
    expect(await page.getByText('Copied with attribution.').count()).toBe(0);
    expect(await page.locator('[data-tool-status]').textContent()).toBe('');
    expect(await button.getAttribute('aria-label')).toBe('Copy');
    // A second tap restarts the one timer: the first one must not clear the new confirmation.
    await page.waitForTimeout(1000);
    await button.click();
    await page.waitForTimeout(900);
    expect(await button.getAttribute('data-copied')).toBe('true');
    await page.waitForFunction(() => !document.querySelector<HTMLElement>('[data-copy]')!.dataset.copied, undefined, { timeout: 2000 });
    expect(await icons()).toEqual([true, false]);
    expect(await announced.textContent()).toBe('');
    for (let tap = 0; tap < 5; tap += 1) await button.click();
    await page.locator('[data-copy][data-copied]').waitFor();
    const started = Date.now();
    await page.waitForFunction(() => !document.querySelector<HTMLElement>('[data-copy]')!.dataset.copied, undefined, { timeout: 4000 });
    expect(Date.now() - started).toBeGreaterThan(1000);
    // A refusal removes any confirmation and offers the exact text instead.
    await button.click();
    await page.locator('[data-copy][data-copied]').waitFor();
    await page.evaluate('Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true })');
    await button.click();
    await page.getByText('Copying was not allowed.', { exact: false }).waitFor();
    expect(await button.getAttribute('data-copied')).toBeNull();
    expect(await page.locator('[data-copy-text]').inputValue()).toBe(EXACT);
    expect(errors).toEqual([]);
    await close();
  });

  it('says so when storage and the clipboard are refused, and offers the text', async () => {
    const { page, errors, close } = await openPage(harness, '/tools', narrow);
    await page.evaluate('Storage.prototype.setItem = () => { throw new Error("quota"); }; Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true })');
    await page.locator('[data-save]').click();
    await page.getByText('This browser did not allow saving.').waitFor();
    expect(await page.locator('[data-save]').getAttribute('aria-pressed')).toBe('false');
    await page.locator('[data-copy]').click();
    await page.getByText('Copying was not allowed.', { exact: false }).waitFor();
    expect(await page.locator('[data-copy-text]').isVisible()).toBe(true);
    expect(errors).toEqual([]);
    await close();
  });
});

describe('My Commonplace', () => {
  const item = `<div data-saved-result><div class="saved__item" data-saved-id="${SAVED}"><p>A saved passage</p><button type="button" class="saved__remove" data-remove="${SAVED}">Remove</button></div></div>`;

  it('keeps bookmarks on a failure, then shows what is current and removes on request', async () => {
    const { page, errors, close } = await openPage(harness, '/saved', narrow);
    expect(await page.locator('[data-saved-empty]').isVisible()).toBe(true);
    let fail = true;
    await page.route('**/saved/passages?*', (route) => fail ? route.fulfill({ status: 503, body: 'no' }) : route.fulfill({ contentType: 'text/html', body: item }));
    await page.evaluate(`localStorage.setItem('commonplace:v1:bookmarks', '["${SAVED}","${GONE}"]')`);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('could not be loaded', { exact: false }).waitFor();
    expect(await page.locator('[data-saved-missing]').isVisible()).toBe(false);
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByText('A saved passage').waitFor();
    expect(await page.locator('[data-saved-missing] p').innerText()).toBe('1 saved passage is not currently available.');
    await page.getByRole('button', { name: 'Remove unavailable' }).click();
    await page.getByText('1 saved passage', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.locator('[data-saved-empty]').waitFor();
    expect(await page.evaluate("localStorage.getItem('commonplace:v1:bookmarks')")).toBe('[]');
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect(errors.filter((error) => !error.includes('503'))).toEqual([]);
    await close();
  });
});
