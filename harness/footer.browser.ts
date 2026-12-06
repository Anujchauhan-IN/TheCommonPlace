import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import ExcerptsPage from '../src/pages/excerpts/index.astro';
import HomePage from '../src/pages/index.astro';
import ReadingPage from '../src/pages/excerpts/[slug].astro';
import InfoRoute from '../src/pages/[slug].astro';
import { openPage, startHarness, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));
// One short fictional passage, so that the page and the homepage are shorter than any screen.
const passage = { slug: 'short', body: 'A short fictional passage.', author: '', work: '' };
vi.mock('../src/lib/homepage-repository', async (original) => ({ ...(await original<object>()), loadHomepageContent: () => Promise.resolve({ status: 'ready', source: 'database', content: [{ key: 'recent', heading: 'Recently added', passages: [passage], hasMore: false }] }) }));
const excerpt = { slug: 'short', body: passage.body, authorSlug: '', authors: [], authorName: '', bookSlug: '', bookTitle: '', topicSlugs: [], publishedOrder: 1 };
const archive = { getExcerptAuthor: () => ({ slug: '', name: '' }), getExcerptBook: () => ({ slug: '', title: '', authorSlugs: [], workType: 'other' }), getTopic: () => undefined };
vi.mock('../src/lib/public-pages', async (original) => ({ ...(await original<object>()), loadReadingPage: () => Promise.resolve({ archive, excerpt, details: {}, related: [] }) }));

let harness: Harness;
const PAGES = ['/short', '/home', '/directory', '/about'];

beforeAll(async () => {
  const container = await AstroContainer.create();
  const pages: Record<string, string> = {};
  for (const [suffix, showAdministration] of [['', false], ['-admin', true]] as const) {
    const render = (page: Parameters<typeof container.renderToString>[0], path: string, params: Record<string, string> = {}) => container.renderToString(page, { partial: false, locals: { showAdministration } as App.Locals, params, request: new Request(`http://harness${path}`) });
    pages[`/short${suffix}`] = await render(ReadingPage, '/excerpts/short', { slug: 'short' });
    pages[`/home${suffix}`] = await render(HomePage, '/');
    pages[`/directory${suffix}`] = await render(ExcerptsPage, '/excerpts');
    pages[`/about${suffix}`] = await render(InfoRoute, '/about', { slug: 'about' });
  }
  harness = await startHarness(pages);
}, 120_000);
afterAll(async () => { await harness?.close(); });

const phone = (width: number, height: number) => ({ viewport: { width, height }, hasTouch: true, isMobile: true });
const desktop = (width: number, height: number) => ({ viewport: { width, height } });

describe('no site footer', () => {
  it('renders none, keeps the bottom navigation on phones and leaves the end of every page uncovered', async () => {
    mkdirSync('.verification/review-footer', { recursive: true });
    const wrong: string[] = [];
    const sizes = [['360x740', phone(360, 740)], ['320x568', phone(320, 568)], ['620x900', phone(620, 900)], ['1280x800', desktop(1280, 800)]] as const;
    for (const path of [...PAGES, ...PAGES.map((page) => `${page}-admin`)]) {
      for (const [name, options] of sizes) {
        const { page, errors, close } = await openPage(harness, path, options);
        const seen = await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const bar = document.querySelector('.mobile-tabbar')!.getBoundingClientRect();
          const main = document.querySelector('main')!.getBoundingClientRect();
          return {
            footers: document.querySelectorAll('.site-footer, nav[aria-label="Footer navigation"]').length,
            links: [...document.querySelectorAll('.mobile-tabbar a')].map((link) => link.textContent?.trim()),
            shown: bar.height > 0,
            covered: Math.max(0, Math.round(main.bottom - (bar.height ? bar.top : innerHeight))),
            sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        });
        const label = `${path} ${name}`;
        if (seen.footers) wrong.push(`${label}: a footer is rendered`);
        if (seen.links.join() !== 'Home,Excerpts,Authors,Books,Topics,Create') wrong.push(`${label}: bottom navigation ${seen.links.join()}`);
        if (seen.shown !== options.viewport.width < 640) wrong.push(`${label}: bottom navigation shown is ${seen.shown}`);
        if (seen.covered) wrong.push(`${label}: ${seen.covered}px of the page end is covered`);
        if (seen.sideways) wrong.push(`${label}: scrolls sideways`);
        wrong.push(...errors.map((error) => `${label}: ${error}`));
        if (name === '360x740' && (path === '/short' || path === '/directory')) await page.screenshot({ path: `.verification/review-footer/gone-${path.slice(1)}.png` });
        if (name === '1280x800' && path === '/about') await page.screenshot({ path: '.verification/review-footer/gone-about-desktop.png' });
        await close();
      }
    }
    expect(wrong).toEqual([]);
  }, 240_000);
});
