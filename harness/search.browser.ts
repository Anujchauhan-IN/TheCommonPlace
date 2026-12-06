import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import ExcerptsPage from '../src/pages/excerpts/index.astro';
import SearchPage from '../src/pages/search.astro';
import { openPage, startHarness, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));

let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (page: typeof SearchPage, path: string) => container.renderToString(page, { partial: false, locals: { showAdministration: false } as App.Locals, request: new Request(`http://harness${path}`) });
  harness = await startHarness({
    '/search': await render(SearchPage, '/search'),
    '/excerpts': await render(ExcerptsPage, '/excerpts?author=henry-david-thoreau'),
  });
});
afterAll(async () => { await harness?.close(); });

describe('public search form', () => {
  it('keeps filters collapsed at 320px, fits when opened and submits a shareable query', async () => {
    const { page, errors, close } = await openPage(harness, '/excerpts', { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    const filters = page.locator('.excerpt-filters');
    expect(await filters.getAttribute('open')).toBeNull();
    expect(await filters.locator('summary').innerText()).toBe('Filters (1 active)');
    expect(await page.locator('select[name="author"]').isVisible()).toBe(false);
    expect(await page.locator('main input[type="search"]').count()).toBe(0);
    await page.getByRole('button', { name: 'Search', exact: true }).first().click();
    await filters.locator('summary').click();
    for (const control of await page.locator('.excerpt-search :is(select, input[type="number"], button, summary), .header-search :is(input[type="search"], button)').all()) {
      expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    await page.locator('input[name="from"]').fill('-400');
    await page.locator('#header-search-query').fill('"to live" deliberately');
    await Promise.all([page.waitForURL(/q=/), page.locator('#header-search-query').press('Enter')]);
    expect(new URL(page.url()).pathname).toBe('/search');
    const sent = new URL(page.url()).searchParams;
    // The header search keeps the filters of the page address; an unapplied filter choice is not part of it.
    expect([sent.get('q'), sent.get('author'), sent.get('from')]).toEqual(['"to live" deliberately', 'henry-david-thoreau', null]);
    expect(errors).toEqual([]);
    await close();
  });

  it('asks for words before listing anything on the search page', async () => {
    const { page, errors, close } = await openPage(harness, '/search');
    expect(await page.locator('h2').first().innerText()).toBe('Search the archive');
    expect(await page.locator('.public-passage').count()).toBe(0);
    expect(errors).toEqual([]);
    await close();
  });
});

describe('header search', () => {
  it('opens in place without navigating, closes, and returns the focus', async () => {
    const { page, errors, close } = await openPage(harness, '/excerpts', { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    const icon = page.locator('[data-search-toggle]');
    const form = page.locator('[data-header-search]');
    const field = page.locator('#header-search-query');
    const focused = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.getAttribute('aria-label'));
    const address = page.url();
    expect([await form.isVisible(), await icon.getAttribute('aria-expanded')]).toEqual([false, 'false']);
    await icon.click();
    expect([await form.isVisible(), await icon.getAttribute('aria-expanded'), await focused(), page.url()]).toEqual([true, 'true', 'header-search-query', address]);
    await page.getByRole('button', { name: 'Close search' }).click();
    expect([await form.isVisible(), await focused()]).toEqual([false, 'Search']);
    await page.keyboard.press('Enter');
    expect(await form.isVisible()).toBe(true);
    await field.fill('woods');
    await page.keyboard.press('Escape');
    expect([await form.isVisible(), await focused()]).toEqual([false, 'Search']);
    await page.keyboard.press('Space');
    expect([await form.isVisible(), await field.inputValue()]).toEqual([true, 'woods']);
    await icon.click();
    expect([await form.isVisible(), page.url()]).toEqual([false, address]);
    expect(errors).toEqual([]);
    await close();
  });

  it('is already open on the search page', async () => {
    const { page, close } = await openPage(harness, '/search');
    expect(await page.locator('#header-search-query').isVisible()).toBe(true);
    expect(await page.locator('main input[type="search"]').count()).toBe(0);
    await close();
  });
});

describe('site-wide results', () => {
  const show = async (q: string, options?: Parameters<typeof openPage>[2]) => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SearchPage, { partial: false, locals: { showAdministration: false } as App.Locals, request: new Request(`http://harness/search?q=${encodeURIComponent(q)}`) });
    const own = await startHarness({ '/search': html });
    const opened = await openPage(own, '/search', options);
    return { ...opened, close: async () => { await opened.close(); await own.close(); } };
  };
  const counts = (page: Awaited<ReturnType<typeof show>>['page']) => page.locator('.search-jump a').allInnerTexts();

  for (const viewport of [{ width: 320, height: 640 }, { width: 360, height: 740 }, { width: 1280, height: 800 }]) {
    it(`groups several kinds with counts and links at ${viewport.width}px`, async () => {
      const { page, errors, close } = await show('wo', { viewport });
      expect((await counts(page)).map((text) => text.replace(/ \(\d+\)$/, ''))).toEqual(['Excerpts', 'Authors', 'Books', 'Topics', 'Information pages']);
      expect(await page.locator('main h2').first().innerText()).toBe('Excerpts');
      expect(await page.locator('#results-books .search-results a').first().getAttribute('href')).toMatch(/^\/books\/[a-z0-9-]+$/);
      expect(await page.locator('#header-search-query').inputValue()).toBe('wo');
      for (const link of await page.locator('.search-jump a, .search-results a').all()) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBe(0);
      await page.screenshot({ path: `.verification/search/groups-${viewport.width}.png` });
      await page.locator('.search-jump a', { hasText: 'Topics' }).click();
      expect(new URL(page.url()).hash).toBe('#results-topics');
      expect(errors).toEqual([]);
      await close();
    });
  }

  it('shows an empty group as such and finds an information page alone', async () => {
    const { page, close } = await show('analytics');
    expect(await counts(page)).toEqual(['Excerpts (0)', 'Authors (0)', 'Books (0)', 'Topics (0)', 'Information pages (1)']);
    expect(await page.locator('#results-pages a').getAttribute('href')).toBe('/privacy');
    expect(await page.locator('#results-authors .search-group__empty').innerText()).toBe('No matching authors.');
    await close();
  });

  it('gives one empty state when nothing matches, with the words kept and escaped', async () => {
    const q = '<img src=x onerror=alert(1)>';
    const { page, errors, close } = await show(q);
    expect(await page.locator('.inline-empty h2').innerText()).toBe(`No results for “${q}”`);
    expect(await page.locator('main img').count()).toBe(0);
    expect(await page.locator('.search-group, .search-jump').count()).toBe(0);
    expect(await page.locator('#header-search-query').inputValue()).toBe(q);
    expect(errors).toEqual([]);
    await close();
  });

  it('says that the excerpt operators apply to excerpts only', async () => {
    const { page, close } = await show('woods or nature');
    expect(await page.locator('.search-group').count()).toBe(0);
    expect(await page.locator('.search-note').innerText()).toContain('apply to excerpts only');
    await close();
  });
});
