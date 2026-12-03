import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import AuthorPage from '../src/pages/authors/[slug].astro';
import BookPage from '../src/pages/books/[slug].astro';
import ReadingPage from '../src/pages/excerpts/[slug].astro';
import { openPage, startHarness, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));
vi.mock('../src/lib/public-pages', () => {
  const hostile = '</script><script>window.injected = true</script>';
  const authors = [{ slug: 'first', name: 'First Author' }, { slug: 'second', name: 'Second Author' }];
  const book = { slug: 'work', title: 'A Work', authorSlugs: ['first', 'second'], workType: 'book' as const, publicationLabel: '300 BCE' };
  const excerpt = { id: undefined, slug: 'passage', body: `Opening words ${hostile}`, authorSlug: 'first', authors, bookSlug: 'work', bookTitle: 'A Work', topicSlugs: [], publishedOrder: 1 };
  const archive = { getExcerptAuthor: () => authors[0], getExcerptBook: () => book, getTopic: () => undefined };
  const passages = { total: 1, page: 1, pages: 1, items: [excerpt] };
  return {
    isPublicAddress: () => Promise.resolve(false),
    loadReadingPage: () => Promise.resolve({ archive, excerpt, details: { seoTitle: 'Chosen title', seoDescription: 'Chosen description', edition: 'Second, A Press, 1990' }, related: [] }),
    loadAuthorPage: () => Promise.resolve({ author: authors[0], works: [], passages, biography: 'Recorded biography.' }),
    loadBookPage: () => Promise.resolve({ book, authors, passages, originalTitle: 'Original Name', description: 'Recorded description.', editions: [{ title: 'Second', translator: 'A Translator', publisher: 'A Press', date: '1990', sourceUrl: 'https://example.org/edition' }] }),
  };
});

let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (page: Parameters<AstroContainer['renderToString']>[0], path: string, slug: string) =>
    container.renderToString(page, { partial: false, locals: { showAdministration: false } as App.Locals, params: { slug }, request: new Request(`http://harness${path}`) });
  harness = await startHarness({
    '/excerpts/passage': await render(ReadingPage, '/excerpts/passage?utm_source=x', 'passage'),
    '/authors/first': await render(AuthorPage, '/authors/first', 'first'),
    '/books/work': await render(BookPage, '/books/work', 'work'),
  });
});
afterAll(async () => { await harness?.close(); });

async function inspect(path: string) {
  const opened = await openPage(harness, path, { viewport: { width: 320, height: 700 } });
  const { page } = opened;
  const head = {
    title: await page.title(),
    description: await page.locator('meta[name="description"]').getAttribute('content'),
    canonical: await page.locator('link[rel="canonical"]').getAttribute('href'),
    data: (await page.locator('script[type="application/ld+json"]').allTextContents()).map((text) => JSON.parse(text) as Record<string, unknown>),
    injected: await page.evaluate('window.injected === true'),
    width: await page.evaluate('document.documentElement.scrollWidth'),
  };
  return { ...opened, head };
}

describe('search metadata in a browser under the content security policy', () => {
  it('uses the saved overrides, keeps all authors and runs nothing from content', async () => {
    const { head, errors, close } = await inspect('/excerpts/passage');
    expect(head.title).toBe('Chosen title — The Commonplace');
    expect(head.description).toBe('Chosen description');
    expect(head.canonical).toMatch(/\/excerpts\/passage$/);
    expect(head.data.map((item) => item['@type'])).toEqual(['Quotation', 'BreadcrumbList']);
    expect(head.data[0]?.creator).toHaveLength(2);
    expect(head.data[0]?.text).toContain('</script>');
    expect(head.injected).toBe(false);
    expect(head.width).toBeLessThanOrEqual(320);
    expect(errors).toEqual([]);
    await close();
  });

  it('shows recorded source details on author and book pages', async () => {
    const author = await inspect('/authors/first');
    expect(await author.page.getByText('Recorded biography.').isVisible()).toBe(true);
    expect(author.head.data.map((item) => item['@type'])).toEqual(['ProfilePage', 'BreadcrumbList']);
    expect(author.errors).toEqual([]);
    await author.close();
    const book = await inspect('/books/work');
    for (const text of ['Original Name', 'Recorded description.', 'Second, translated by A Translator, A Press, 1990']) expect(await book.page.getByText(text).first().isVisible()).toBe(true);
    expect(book.head.data[0]?.author).toHaveLength(2);
    expect(book.head.width).toBeLessThanOrEqual(320);
    expect(book.errors).toEqual([]);
    await book.close();
  });
});
