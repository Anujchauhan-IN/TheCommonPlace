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
    await filters.locator('summary').click();
    for (const control of await page.locator('.excerpt-search :is(select, input[type="number"], input[type="search"], button, summary)').all()) {
      expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    await page.locator('input[name="from"]').fill('-400');
    await page.locator('#excerpt-query').fill('"to live" deliberately');
    await Promise.all([page.waitForURL(/q=/), page.locator('#excerpt-query').press('Enter')]);
    const sent = new URL(page.url()).searchParams;
    expect([sent.get('q'), sent.get('author'), sent.get('from')]).toEqual(['"to live" deliberately', 'henry-david-thoreau', '-400']);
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
