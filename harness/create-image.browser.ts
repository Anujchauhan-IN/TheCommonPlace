import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import AuthorsPage from '../src/pages/authors/index.astro';
import BooksPage from '../src/pages/books/index.astro';
import CreateImagePage from '../src/pages/create-image.astro';
import ExcerptsPage from '../src/pages/excerpts/index.astro';
import TopicsPage from '../src/pages/topics/index.astro';
import { SIZES, TEMPLATES } from '../src/lib/quote-image/templates';
import { openPage, startHarness, useClipboard, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));
vi.mock('../src/server/excerpt-browser', () => ({
  loadExcerptBrowser: () => Promise.resolve({ query: { q: '', page: 1 }, options: { authors: [], books: [], topics: [] }, results: { items: [{ slug: 'one', body: 'A fictional passage.', authorSlug: '', authors: [], authorName: '', bookSlug: '', bookTitle: '', topicSlugs: [], publishedOrder: 1 }], total: 7, page: 1, pages: 1 }, failed: false }),
}));
// Fictional records; the totals and counts are ones that would be noticed if shown.
vi.mock('../src/lib/discovery', async (original) => {
  const listed = <T>(items: T[]) => () => Promise.resolve({ items, total: 7, page: 1, pages: 1 });
  return {
    ...await original<typeof import('../src/lib/discovery')>(),
    listBooks: listed([{ book: { slug: 'first', title: 'A First Invented Book' }, authors: ['A Writer'] }, { book: { slug: 'second', title: 'A Second Invented Book' }, authors: [] }]),
    listAuthors: listed([{ author: { slug: 'writer', name: 'A Writer', lifespan: '' }, count: 7 }]),
    listTopics: listed([{ topic: { slug: 'art', name: 'Art', icon: 'book' }, count: 7 }]),
  };
});

let harness: Harness;
beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (page: typeof CreateImagePage, path: string) => container.renderToString(page, { partial: false, locals: { showAdministration: false } as App.Locals, request: new Request(`http://harness${path}`) });
  harness = await startHarness({
    '/create-image': await render(CreateImagePage, '/create-image'),
    '/excerpts': await render(ExcerptsPage, '/excerpts'),
    '/books': await render(BooksPage, '/books'),
    '/authors': await render(AuthorsPage, '/authors'),
    '/topics': await render(TopicsPage, '/topics'),
  });
}, 120_000);
afterAll(async () => { await harness?.close(); });

type Page = Awaited<ReturnType<typeof openPage>>['page'];
const desktop = { viewport: { width: 1280, height: 800 } };
const device = (width: number, height: number) => ({ viewport: { width, height }, hasTouch: width < 760, isMobile: width < 760 });
const editor = (page: Page) => page.getByRole('textbox', { name: 'Text in the image' });
const canvas = (page: Page) => page.locator('.quote-page .quote-dialog__preview canvas');
const download = (page: Page) => page.getByRole('button', { name: 'Download JPG' });
const ready = (page: Page) => page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-download]')?.disabled === false, undefined, { timeout: 30_000 });
const choose = (page: Page, group: string, value: string) => page.locator(`.quote-dialog__choice:has(input[name="quote-${group}"][value="${value}"])`).click();
const label = (page: Page) => canvas(page).getAttribute('aria-label');
const onScreen = (page: Page) => canvas(page).evaluate((element: HTMLCanvasElement) => element.toDataURL('image/jpeg', 0.92).split(',')[1]!);
const saved = async (page: Page) => {
  const [file] = await Promise.all([page.waitForEvent('download'), download(page).click()]);
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()).toString('base64') };
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const stubShare = (context: Awaited<ReturnType<typeof openPage>>['context']) => context.addInitScript(() => {
  Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
  Object.defineProperty(navigator, 'share', { configurable: true, value: (data: { files: File[] }) => new Promise<void>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => { Object.assign(window, { shared: (reader.result as string).split(',')[1], sharedKeys: Object.keys(data).join() }); resolve(); };
    reader.readAsDataURL(data.files[0]!);
  }) });
});

const OWN = 'These invented words are the visitor’s own.';

describe('standalone Create Image page', () => {
  it('starts empty and without an author, follows typing and pasting, and sends and stores nothing', async () => {
    const { page, context, errors, posts, close } = await openPage(harness, '/create-image', desktop);
    await stubShare(context);
    await page.reload({ waitUntil: 'networkidle' });
    await editor(page).waitFor();
    await useClipboard(context, page);
    const requests: string[] = [];
    page.on('request', (request) => { if (!/^(blob|data):|\.woff2$/.test(request.url())) requests.push(request.url()); });
    expect(await editor(page).inputValue()).toBe('');
    await page.getByText('Type some text to make an image.').waitFor();
    // The bare design stands where the image will be; there is still no file.
    expect([await download(page).isDisabled(), await canvas(page).isVisible(), await label(page)]).toEqual([true, true, 'Image preview: the chosen design with no text']);
    expect(await page.getByRole('button', { name: 'Share image' }).isDisabled()).toBe(true);
    expect(await page.getByText('Your image appears here').count()).toBe(0);
    expect(await page.locator('[name="quote-keep-author"]').isVisible()).toBe(false);
    expect(await page.getByText('Keep author name').isVisible()).toBe(false);

    await editor(page).pressSequentially(OWN);
    await ready(page);
    await page.waitForFunction((words) => document.querySelector('.quote-page canvas[role="img"]')!.getAttribute('aria-label')!.includes(words), OWN);
    // Exactly the words and the watermark: no name of any kind.
    expect(await label(page)).toBe(`Image preview: ${OWN}. digitalcommonplace.com`);
    expect(await page.locator('[name="quote-keep-author"]').isVisible()).toBe(false);
    const typed = await onScreen(page);

    await page.evaluate(() => navigator.clipboard.writeText('A pasted line.\nAnd a second.'));
    await editor(page).fill('');
    // A real paste from the system clipboard.
    await editor(page).press('Control+V');
    await page.waitForFunction(() => document.querySelector('.quote-page canvas[role="img"]')!.getAttribute('aria-label')!.includes('And a second.'));
    await ready(page);
    expect(await onScreen(page) === typed).toBe(false);
    const file = await saved(page);
    expect([file.name, file.bytes === await onScreen(page)]).toEqual(['quotation.jpg', true]);
    await page.getByRole('button', { name: 'Share image' }).click();
    await page.waitForFunction(() => 'shared' in window);
    expect(await page.evaluate('[window.shared, window.sharedKeys]')).toEqual([await onScreen(page), 'files']);

    // The limit is the same as for passages.
    await editor(page).fill('x'.repeat(1001));
    await page.getByText('Shorten the text to 1,000 characters or fewer to make an image.').waitFor();
    expect(await download(page).isDisabled()).toBe(true);

    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
    // Only the code loaded for the tool itself; nothing carries the words anywhere.
    expect(requests.filter((url) => !url.startsWith(`${harness.url}/_astro/`))).toEqual([]);
    expect([posts.length, errors]).toEqual([0, []]);
    await page.reload({ waitUntil: 'networkidle' });
    expect(await editor(page).inputValue()).toBe('');
    await close();
  });

  it('draws every template, size and corner style, each downloadable as shown', async () => {
    const { page, errors, close } = await openPage(harness, '/create-image', desktop);
    await editor(page).fill(OWN);
    await ready(page);
    const drawings = new Set<string>();
    for (const template of TEMPLATES) for (const dimension of SIZES) for (const corners of ['square', 'rounded']) {
      await choose(page, 'template', template.id);
      await choose(page, 'size', dimension.id);
      await choose(page, 'corners', corners);
      await ready(page);
      const when = `${template.id} ${dimension.id} ${corners}`;
      expect(await canvas(page).evaluate((element: HTMLCanvasElement) => [element.width, element.height]), when).toEqual([dimension.width, dimension.height]);
      expect(await label(page), when).toBe(`Image preview: ${OWN}. digitalcommonplace.com`);
      const shown = await onScreen(page);
      expect((await saved(page)).bytes === shown, when).toBe(true);
      drawings.add(shown);
    }
    expect(drawings.size).toBe(TEMPLATES.length * SIZES.length * 2);
    expect(errors).toEqual([]);
    await close();
  }, 180_000);

  it('shows each design bare while the box is empty, and returns to it when the text is cleared', async () => {
    const { page, errors, close } = await openPage(harness, '/create-image', desktop);
    await page.getByText('Type some text to make an image.').waitFor();
    /** Colours at the corner and centre, and how many pixels differ from the card's own background in the middle band. */
    const sample = () => canvas(page).evaluate((element: HTMLCanvasElement) => {
      const context = element.getContext('2d')!;
      const hex = (x: number, y: number) => `#${[...context.getImageData(x, y, 1, 1).data].slice(0, 3).map((value) => value.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      const middle = context.getImageData(element.width * 0.2, element.height * 0.2, element.width * 0.6, element.height * 0.6).data;
      let marks = 0;
      for (let at = 4; at < middle.length; at += 4) if (Math.abs(middle[at]! - middle[0]!) + Math.abs(middle[at + 1]! - middle[1]!) + Math.abs(middle[at + 2]! - middle[2]!) > 24) marks += 1;
      return { size: [element.width, element.height], corner: hex(1, element.height - 2), centre: hex(element.width / 2, element.height / 2), marks };
    });
    const settle = (words: string) => page.waitForFunction((expected) => {
      const found = document.querySelector('.quote-page canvas[role="img"]')!.getAttribute('aria-label')!;
      return expected ? found.includes(expected) : found.endsWith('no text');
    }, words);
    const bare = new Set<string>();
    mkdirSync('.verification/previews', { recursive: true });
    for (const template of TEMPLATES) for (const dimension of SIZES) for (const corners of ['square', 'rounded']) {
      const when = `${template.id} ${dimension.id} ${corners}`;
      await choose(page, 'template', template.id);
      await choose(page, 'size', dimension.id);
      await choose(page, 'corners', corners);
      await settle('');
      const empty = await sample();
      expect(empty, when).toEqual({ size: [dimension.width, dimension.height], corner: (corners === 'rounded' ? template.surround : template.background).toUpperCase(), centre: template.background.toUpperCase(), marks: 0 });
      expect([await canvas(page).isVisible(), await download(page).isDisabled()], when).toEqual([true, true]);
      // The editorial band is part of the design, with or without words.
      if (template.band && corners === 'square') expect(await canvas(page).evaluate((element: HTMLCanvasElement) => [...element.getContext('2d')!.getImageData(element.width / 2, 1, 1, 1).data].slice(0, 3)), when).toEqual([1, 3, 5].map((at) => parseInt(template.band!.slice(at, at + 2), 16)));
      const before = await onScreen(page);
      bare.add(before);
      if (dimension.id === 'square' && corners === 'square') await canvas(page).screenshot({ path: `.verification/previews/blank-${template.id}.png` });
      await editor(page).fill(OWN);
      await settle(OWN);
      await ready(page);
      expect((await sample()).marks, when).toBeGreaterThan(500);
      await editor(page).fill('   ');
      await settle('');
      expect([await onScreen(page) === before, await download(page).isDisabled()], when).toEqual([true, true]);
      await editor(page).fill('');
    }
    expect(bare.size).toBe(TEMPLATES.length * SIZES.length * 2);
    // Over the limit there is no file either, and the design stays in view.
    await editor(page).fill('x'.repeat(1001));
    await page.getByText('Shorten the text').waitFor();
    expect([await canvas(page).isVisible(), await label(page), await download(page).isDisabled()]).toEqual([true, 'Image preview: the chosen design with no text', true]);
    expect(errors).toEqual([]);
    await close();
  }, 240_000);

  it('keeps every size inside the preview beside the choices, in its own proportions', async () => {
    for (const [width, height] of [[640, 800], [760, 900], [1024, 768], [1280, 800], [1920, 1080], [1280, 500]] as const) {
      const { page, errors, close } = await openPage(harness, '/create-image', { viewport: { width, height } });
      await editor(page).fill(OWN);
      await ready(page);
      for (const dimension of SIZES) {
        await choose(page, 'size', dimension.id);
        await ready(page);
        const when = `${width}x${height} ${dimension.id}`;
        const [image, preview] = [(await canvas(page).boundingBox())!, (await page.locator('.quote-dialog__preview').boundingBox())!];
        expect(image.x, when).toBeGreaterThanOrEqual(preview.x);
        expect(image.y, when).toBeGreaterThanOrEqual(preview.y);
        expect(image.x + image.width, when).toBeLessThanOrEqual(preview.x + preview.width);
        expect(image.y + image.height, when).toBeLessThanOrEqual(preview.y + preview.height);
        expect(image.width / image.height, when).toBeCloseTo(dimension.width / dimension.height, 2);
      }
      expect(errors).toEqual([]);
      await close();
    }
  }, 180_000);

  it('fits phones, their landscape and wide screens', async () => {
    mkdirSync('.verification/previews', { recursive: true });
    for (const [width, height] of [[320, 568], [360, 740], [740, 360], [1280, 800]] as const) {
      const { page, errors, close } = await openPage(harness, '/create-image', device(width, height));
      await editor(page).waitFor();
      await page.screenshot({ path: `.verification/previews/create-empty-${width}.png`, fullPage: true });
      await editor(page).fill(OWN);
      await ready(page);
      expect(await overflow(page), `${width}`).toBe(0);
      const [text, preview] = [(await editor(page).boundingBox())!, (await page.locator('.quote-dialog__preview').boundingBox())!];
      if (width >= 640) expect(text.x, `${width} beside`).toBeGreaterThanOrEqual(preview.x + preview.width);
      else expect(preview.y, `${width} below`).toBeGreaterThanOrEqual(text.y + text.height);
      for (const control of await page.locator('.quote-page button:visible, .quote-page .quote-dialog__choice, .quote-page .quote-dialog__check:visible').all()) {
        const box = (await control.boundingBox())!;
        expect(Math.min(box.width, box.height), `${width}`).toBeGreaterThanOrEqual(43.5);
      }
      // The page end is clear of the bottom bar.
      await download(page).scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const bar = await page.locator('.mobile-tabbar').boundingBox();
      const button = (await download(page).boundingBox())!;
      if (bar) expect(button.y + button.height, `${width} bar`).toBeLessThanOrEqual(bar.y);
      await page.screenshot({ path: `.verification/previews/create-${width}.png`, fullPage: true });
      await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
      expect(await overflow(page), `${width} doubled text`).toBe(0);
      expect(errors, `${width}`).toEqual([]);
      await close();
    }
  }, 120_000);
});

describe('navigation with Create Image', () => {
  it('lists it last in both bars, marks it, fits every width and works from the keyboard', async () => {
    // Every section in turn: the current label is bold, and so at its widest.
    for (const [path, current] of [['/create-image', 'Create Image'], ['/excerpts', 'Excerpts'], ['/authors', 'Authors'], ['/books', 'Books'], ['/topics', 'Topics']] as const) for (const width of [320, 360, 430, 639]) {
      const { page, errors, close } = await openPage(harness, path, device(width, 740));
      const items = page.locator('.mobile-tabbar a');
      expect(await items.allInnerTexts(), `${width}`).toEqual(['Home', 'Excerpts', 'Authors', 'Books', 'Topics', 'Create']);
      const tab = page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: current });
      expect(await tab.getAttribute('aria-current'), path).toBe('page');
      expect(await page.getByRole('link', { name: 'Create Image' }).count(), path).toBe(1);
      for (const item of await items.all()) {
        const box = (await item.boundingBox())!;
        expect(Math.min(box.width, box.height), `${width}`).toBeGreaterThanOrEqual(44);
        // One line each, whole.
        expect(await item.locator('span').evaluate((span) => [span.getClientRects().length, span.getBoundingClientRect().height < 20, span.scrollWidth <= span.parentElement!.clientWidth]), `${path} ${width} ${await item.innerText()}`).toEqual([1, true, true]);
      }
      expect(await overflow(page)).toBe(0);
      expect(errors).toEqual([]);
      await close();
    }
    for (const width of [640, 768, 1280]) {
      const { page, errors, close } = await openPage(harness, '/create-image', { viewport: { width, height: 800 } });
      const links = page.locator('.primary-nav a');
      expect(await links.allInnerTexts()).toEqual(['Home', 'Excerpts', 'Authors', 'Books', 'Topics', 'Create Image']);
      expect(await page.locator('.primary-nav a[aria-current="page"]').innerText()).toBe('Create Image');
      expect(new Set(await links.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)))).size, `${width} one row`).toBe(1);
      await links.nth(4).focus();
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => [document.activeElement?.getAttribute('href'), getComputedStyle(document.activeElement!).outlineStyle !== 'none'])).toEqual(['/create-image', true]);
      expect(await overflow(page)).toBe(0);
      await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
      expect(await overflow(page), `${width} doubled text`).toBe(0);
      expect(errors).toEqual([]);
      await close();
    }
  }, 120_000);
});

describe('archive and directory pages', () => {
  it('have plain headings, no totals and no eyebrow labels', async () => {
    for (const [path, heading] of [['/excerpts', 'Excerpts'], ['/books', 'Bookshelf'], ['/authors', 'Authors'], ['/topics', 'Topics']] as const) {
      for (const width of [360, 1280]) {
        const { page, errors, close } = await openPage(harness, path, device(width, 800));
        expect(await page.locator('main h1').allInnerTexts()).toEqual([heading]);
        expect(await page.locator('main .eyebrow, main .directory-count').count(), path).toBe(0);
        expect(await page.locator('main').innerText(), path).not.toMatch(/\b\d+\s+(passages?|excerpts?|books?|authors?|topics?)\b|Browse by Topic/i);
        expect(await page.locator('.page-intro > p').count(), path).toBe(1);
        expect(await overflow(page)).toBe(0);
        await page.screenshot({ path: `.verification/previews/listing${path.replace('/', '-')}-${width}.png` });
        expect(errors).toEqual([]);
        await close();
      }
    }
  });

  it('lists books only on the Bookshelf, and keeps the excerpt controls', async () => {
    const books = await openPage(harness, '/books');
    expect(await books.page.locator('[data-passage-card], main .passage-text').count()).toBe(0);
    expect(await books.page.locator('.book-directory a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(['/books/first', '/books/second']);
    expect(await books.page.locator('.book-directory strong').allInnerTexts()).toEqual(['A First Invented Book', 'A Second Invented Book']);
    await books.close();
    const excerpts = await openPage(harness, '/excerpts');
    for (const selector of ['.excerpt-filters summary', '.excerpt-random a', '.sort-links', '[data-passage-card]']) expect(await excerpts.page.locator(selector).first().isVisible(), selector).toBe(true);
    await excerpts.close();
  });
});
