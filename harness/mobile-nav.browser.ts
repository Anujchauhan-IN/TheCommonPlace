import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import AuthorsPage from '../src/pages/authors/index.astro';
import { openPage, startHarness, type Harness } from './support';

const archive = vi.hoisted(() => {
  const authors = ['Ada', 'Bertrand', 'Clara', 'Dorothy', 'Edmund', 'Frances', 'George', 'Hannah'].map((name) => ({ slug: name.toLowerCase(), name }));
  return { authors, getExcerptsByAuthor: () => [] };
});
vi.mock('../src/lib/content-repository', () => ({ loadPublicArchive: () => Promise.resolve(archive) }));
vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));

let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (path: string, showAdministration: boolean) => container.renderToString(AuthorsPage, { partial: false, locals: { showAdministration } as App.Locals, request: new Request(`http://harness${path}`) });
  harness = await startHarness({ '/authors': await render('/authors', false), '/authors/ada': await render('/authors/ada', true) });
});
afterAll(async () => { await harness?.close(); });

const box = async (page: Awaited<ReturnType<typeof openPage>>['page'], selector: string) => {
  const found = await page.locator(selector).first().boundingBox();
  if (!found) throw new Error(`${selector} is not shown.`);
  return found;
};

describe('mobile bottom navigation', () => {
  it('fits 320px, marks the section on detail pages and covers neither content nor Compose', async () => {
    const { page, errors, close } = await openPage(harness, '/authors/ada', { viewport: { width: 320, height: 600 }, hasTouch: true, isMobile: true });
    const bar = page.locator('.mobile-tabbar');
    expect(await bar.locator('a').allInnerTexts()).toEqual(['Home', 'Excerpts', 'Authors', 'Books', 'Topics', 'Create']);
    expect(await bar.locator('a[aria-current="page"]').innerText()).toBe('Authors');
    for (const link of await bar.locator('a').all()) {
      const size = await link.boundingBox();
      expect(Math.min(size?.width ?? 0, size?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect(await page.locator('.primary-nav').isVisible()).toBe(false);
    await page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)');
    const top = (await box(page, '.mobile-tabbar')).y;
    const content = await box(page, 'main');
    const compose = await box(page, '.floating-compose-action');
    expect(content.y + content.height).toBeLessThanOrEqual(top);
    expect(await page.locator('footer.site-footer').count()).toBe(0);
    expect(compose.y + compose.height).toBeLessThanOrEqual(top);
    expect(errors).toEqual([]);
    await close();
  });

  it('gives way to the header navigation on wider screens', async () => {
    const { page, close } = await openPage(harness, '/authors', { viewport: { width: 1280, height: 800 } });
    expect(await page.locator('.mobile-tabbar').isVisible()).toBe(false);
    expect(await page.locator('.primary-nav').isVisible()).toBe(true);
    await close();
  });
});

// No page uses DirectorySearch at present, so the build has no script for it. Unskip when a page does.
describe.skip('compact directory filtering', () => {
  it('replaces the results as the reader types, keeping the focus and the address', async () => {
    const { page, errors, close } = await openPage(harness, '/authors');
    await page.route('**/authors?q=*', (route) => route.fulfill({ contentType: 'text/html', body: '<div data-directory-results><p class="directory-count">1 author</p><ol class="directory-list"><li>Only Ada</li></ol></div>' }));
    const input = page.locator('#directory-query');
    await input.pressSequentially('ada');
    await page.locator('[data-directory-results] >> text=Only Ada').waitFor();
    expect(await input.evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);
    expect(new URL(page.url()).search).toBe('?q=ada');
    expect(await page.locator('[data-directory-status]').textContent()).toBe('1 author');
    expect(errors).toEqual([]);
    await close();
  });
});
