import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import AuthorPage from '../src/pages/authors/[slug].astro';
import BookPage from '../src/pages/books/[slug].astro';
import ReadingPage from '../src/pages/excerpts/[slug].astro';
import ExcerptsPage from '../src/pages/excerpts/index.astro';
import SavedPage from '../src/pages/saved.astro';
import SavedPassages from '../src/pages/saved/passages.astro';
import SearchPage from '../src/pages/search.astro';
import TopicPage from '../src/pages/topics/[slug].astro';
import { openPage, startHarness, type Harness } from './support';

// Every public page that lists passages, rendered for real over fictional records.
const data = vi.hoisted(() => {
  const long = Array.from({ length: 3 }, (_, index) => `Paragraph ${index + 1}: ${'the quick brown fox jumps over the lazy dog and keeps on running. '.repeat(4)}`).join('\n\n');
  const id = (n: number) => `60000000-0000-4000-8000-00000000000${n}`;
  const excerpts = (['one', 'two', 'short'] as const).map((slug, index) => ({
    id: id(index + 1), slug, body: slug === 'short' ? 'Brief.' : long, authorName: 'A Writer', authorSlug: 'writer', authors: [{ slug: 'writer', name: 'A Writer' }],
    bookTitle: 'A Book', bookSlug: 'book', topicSlugs: [], publishedOrder: index,
  }));
  return { excerpts, database: { on: false } };
});

// A client exists only while the saved-passages fragment is rendered, which refuses to answer without one.
vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => (data.database.on ? {} : null), createRequestSupabaseClient: () => null }));
vi.mock('../src/lib/content-repository', async (original) => ({
  ...await original<typeof import('../src/lib/content-repository')>(),
  loadExcerptSubset: () => Promise.resolve({ excerpts: data.excerpts }),
}));
vi.mock('../src/server/excerpt-browser', () => ({
  loadExcerptBrowser: () => Promise.resolve({ query: { q: '', page: 1 }, options: { authors: [], books: [], topics: [] }, results: { items: data.excerpts, total: 3, page: 1, pages: 1 }, failed: false }),
}));
vi.mock('../src/lib/discovery', async (original) => ({
  ...await original<typeof import('../src/lib/discovery')>(),
}));
vi.mock('../src/lib/public-pages', () => {
  const passages = { items: data.excerpts, total: 3, page: 1, pages: 1 };
  const archive = {
    getExcerptAuthor: () => ({ slug: 'writer', name: 'A Writer' }),
    getExcerptBook: () => ({ slug: 'book', title: 'A Book', authorSlugs: ['writer'], workType: 'book' }),
    getTopic: () => undefined,
  };
  return {
    isPublicAddress: () => Promise.resolve(false),
    loadTopicPage: () => Promise.resolve({ topic: { slug: 'topic', name: 'A Topic', description: 'About it.', icon: 'book' }, passages }),
    loadAuthorPage: () => Promise.resolve({ author: { slug: 'writer', name: 'A Writer' }, works: [], passages }),
    loadBookPage: () => Promise.resolve({ book: { slug: 'book', title: 'A Book', workType: 'book' }, authors: [{ slug: 'writer', name: 'A Writer' }], editions: [], passages }),
    loadReadingPage: () => Promise.resolve({ archive, excerpt: { ...data.excerpts[2], slug: 'reading' }, details: {}, related: data.excerpts.map((excerpt) => ({ excerpt, archive })) }),
  };
});

/** `book` is false where the page is the work itself and cards leave its title out. */
const PAGES = [
  { name: 'excerpts archive', path: '/excerpts', book: true },
  { name: 'search results', path: '/search', book: true },
  { name: 'topic page', path: '/topics/topic', book: true },
  { name: 'author page', path: '/authors/someone', book: true },
  { name: 'book page', path: '/books/this-work', book: false },
  { name: 'related passages', path: '/excerpts/reading', book: true },
  { name: 'saved passages', path: '/saved', book: true },
] as const;

let harness: Harness;
let fragment = '';

beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (page: typeof SavedPage, path: string, params: Record<string, string> = {}) => container.renderToString(page, { partial: false, params, locals: { showAdministration: false } as App.Locals, request: new Request(`http://harness${path}`) });
  const stub = '<!doctype html><title>stub</title>';
  const pages: Record<string, string> = {
    '/excerpts': await render(ExcerptsPage, '/excerpts'),
    '/search': await render(SearchPage, '/search'),
    '/topics/topic': await render(TopicPage, '/topics/topic', { slug: 'topic' }),
    '/authors/someone': await render(AuthorPage, '/authors/someone', { slug: 'someone' }),
    '/books/this-work': await render(BookPage, '/books/this-work', { slug: 'this-work' }),
    '/excerpts/reading': await render(ReadingPage, '/excerpts/reading', { slug: 'reading' }),
    '/saved': await render(SavedPage, '/saved'),
    '/excerpts/one': stub, '/excerpts/two': stub, '/excerpts/short': stub, '/authors/writer': stub, '/books/book': stub,
  };
  data.database.on = true;
  fragment = await container.renderToString(SavedPassages, { partial: true, request: new Request(`http://harness/saved/passages?ids=${data.excerpts.map((excerpt) => excerpt.id).join(',')}`) });
  data.database.on = false;
  harness = await startHarness(pages);
}, 120_000);
afterAll(async () => { await harness?.close(); });

type Opened = Awaited<ReturnType<typeof openPage>>['page'];
const card = (page: Opened, slug: string) => page.locator('[data-passage-card]', { has: page.locator(`a.passage-card__link[href="/excerpts/${slug}"]`) });
const button = (page: Opened, slug: string) => card(page, slug).locator('button');
const lines = (page: Opened, slug: string) => card(page, slug).locator('.passage-text').evaluate((element) => Math.round(element.getBoundingClientRect().height / parseFloat(getComputedStyle(element.querySelector('p')!).lineHeight)));
const overflow = (page: Opened) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Opens a listing; My Commonplace needs bookmarks and its fragment first. */
async function visit(page: Opened, path: string): Promise<void> {
  if (path === '/saved') {
    await page.route('**/saved/passages?*', (route) => route.fulfill({ contentType: 'text/html', body: fragment }));
    await page.goto(`${harness.url}/saved`);
    await page.evaluate((ids) => localStorage.setItem('commonplace:v1:bookmarks', JSON.stringify(ids)), data.excerpts.map((excerpt) => excerpt.id));
  }
  await page.goto(`${harness.url}${path}`, { waitUntil: 'networkidle' });
  await button(page, 'one').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

const sizes = [[320, 640], [360, 740], [768, 900], [1280, 800]] as const;
const device = (width: number, height: number) => ({ viewport: { width, height }, hasTouch: width < 640, isMobile: width < 640 });

for (const listed of PAGES) {
  describe(listed.name, () => {
    it('shows three lines and expands each card on its own, at every width', async () => {
      mkdirSync('.verification/previews', { recursive: true });
      for (const [width, height] of sizes) {
        const { page, errors, posts, close } = await openPage(harness, '/excerpts/one', device(width, height));
        await visit(page, listed.path);
        const requests: string[] = [];
        page.on('request', (request) => requests.push(request.url()));
        const press = (slug: string) => width < 640 ? button(page, slug).tap() : button(page, slug).click();
        const at = `${width}`;
        expect(await page.getByText('Open passage').count(), at).toBe(0);
        expect(await page.locator('a button, button a, a a').count(), at).toBe(0);
        expect(await button(page, 'short').isVisible(), at).toBe(false);
        for (const slug of ['one', 'two']) {
          expect([await button(page, slug).isVisible(), await button(page, slug).locator('[data-label]').innerText(), await lines(page, slug)], at).toEqual([true, 'See more', 3]);
          // On the third line of the text, not down by the attribution.
          expect(await card(page, slug).evaluate((element) => {
            const text = element.querySelector('.passage-text')!.getBoundingClientRect();
            const control = element.querySelector('button')!.getBoundingClientRect();
            const line = parseFloat(getComputedStyle(element.querySelector('p')!).lineHeight);
            return [control.top >= text.top + 2 * line - 1, control.bottom <= text.bottom + 2.5, control.bottom <= element.querySelector('.public-passage__meta')!.getBoundingClientRect().top + 1];
          }), at).toEqual([true, true, true]);
        }
        await page.screenshot({ path: `.verification/previews/cards${listed.path.replaceAll('/', '-')}-${width}.png`, fullPage: true });
        await press('one');
        expect([await button(page, 'one').getAttribute('aria-expanded'), await button(page, 'one').locator('[data-label]').innerText(), (await lines(page, 'one')) > 5, await button(page, 'two').getAttribute('aria-expanded'), await lines(page, 'two')], at).toEqual(['true', 'See less', true, 'false', 3]);
        await press('two');
        expect(await page.locator('[data-passage-card] [aria-expanded="true"]').count(), at).toBe(2);
        await press('one');
        expect([await lines(page, 'one'), await button(page, 'two').getAttribute('aria-expanded')], at).toEqual([3, 'true']);
        expect([new URL(page.url()).pathname, requests, posts.length], at).toEqual([listed.path, [], 0]);
        expect(await overflow(page), at).toBe(0);
        await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
        // The known wide-screen exception is the desktop navigation at 640px with doubled text, not covered here.
        expect(await overflow(page), `${at} doubled text`).toBe(0);
        expect(errors, at).toEqual([]);
        await close();
      }
    }, 120_000);

    it('opens the passage from anywhere on the card, and leaves attribution links to themselves', async () => {
      const { page, errors, close } = await openPage(harness, '/excerpts/one', device(360, 740));
      const spots = [
        ['one', 'text', '/excerpts/one'], ['two', 'corner', '/excerpts/two'], ['short', 'text', '/excerpts/short'], ['one', 'expanded', '/excerpts/one'],
        ['one', 'author', '/authors/writer'], ...(listed.book ? [['one', 'book', '/books/book'] as const] : []),
      ] as const;
      for (const [slug, spot, target] of spots) {
        await visit(page, listed.path);
        if (spot === 'expanded') await button(page, slug).tap();
        const element = spot === 'corner' ? card(page, slug) : spot === 'author' ? card(page, slug).locator('.public-passage__meta span a') : spot === 'book' ? card(page, slug).locator('cite a') : card(page, slug).locator('.passage-text');
        await element.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const box = (await element.boundingBox())!;
        const point = spot === 'corner' ? { x: box.x + box.width - 6, y: box.y + box.height - 6 } : spot === 'author' || spot === 'book' ? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
          // An open passage is taller than the screen, so its middle is what is surely in view.
          : spot === 'expanded' ? { x: box.x + 40, y: box.y + box.height / 2 } : { x: box.x + 40, y: box.y + 12 };
        await Promise.all([page.waitForURL((url) => url.pathname === target, { timeout: 5000 }), page.touchscreen.tap(point.x, point.y)])
          .catch(() => { throw new Error(`${slug} ${spot} did not open ${target}; at ${new URL(page.url()).pathname}`); });
      }
      expect(errors).toEqual([]);
      await close();
    }, 120_000);

    it('works from the keyboard with visible focus', async () => {
      const { page, errors, close } = await openPage(harness, '/excerpts/one', device(1280, 800));
      await visit(page, listed.path);
      const focus = () => page.evaluate(() => { const active = document.activeElement as HTMLElement; return [active.getAttribute('href') ?? active.getAttribute('aria-controls'), getComputedStyle(active).outlineStyle !== 'none']; });
      await card(page, 'one').locator('a.passage-card__link').focus();
      await page.keyboard.press('Tab');
      expect(await focus()).toEqual(['passage-one', true]);
      await page.keyboard.press('Enter');
      expect(await button(page, 'one').getAttribute('aria-expanded')).toBe('true');
      await page.keyboard.press('Space');
      expect([await button(page, 'one').getAttribute('aria-expanded'), new URL(page.url()).pathname]).toEqual(['false', listed.path]);
      await page.keyboard.press('Shift+Tab');
      expect(await focus()).toEqual(['/excerpts/one', true]);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      expect(await focus()).toEqual(['/authors/writer', true]);
      await Promise.all([page.waitForURL((url) => url.pathname === '/authors/writer'), page.keyboard.press('Enter')]);
      await visit(page, listed.path);
      await card(page, 'one').locator('a.passage-card__link').focus();
      await Promise.all([page.waitForURL(/\/excerpts\/one$/), page.keyboard.press('Enter')]);
      expect(errors).toEqual([]);
      await close();
    });
  });
}

describe('saved passages', () => {
  it('removes a card without opening it', async () => {
    const { page, errors, close } = await openPage(harness, '/excerpts/one', device(360, 740));
    await visit(page, '/saved');
    await page.getByRole('button', { name: 'Remove', exact: true }).first().tap();
    expect(new URL(page.url()).pathname).toBe('/saved');
    expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('commonplace:v1:bookmarks')!) as string[]).length)).toBe(2);
    expect(errors).toEqual([]);
    await close();
  });
});
