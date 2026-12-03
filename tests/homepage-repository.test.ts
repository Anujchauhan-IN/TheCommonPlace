import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { PublicArchive } from '../src/lib/content-repository';
import {
  buildDatabaseHomepage,
  databaseHomepageResult,
  type HomepageSectionConfiguration,
  type HomepageSelection,
} from '../src/lib/homepage-repository';
import type { AuthorFixture, BookFixture, ExcerptFixture, TopicFixture } from '../src/lib/public-fixtures';

function archiveFrom(
  authors: AuthorFixture[],
  books: BookFixture[],
  topics: TopicFixture[],
  excerpts: ExcerptFixture[],
): PublicArchive {
  const getAuthor = (slug: string) => authors.find((item) => item.slug === slug);
  const getBook = (slug: string) => books.find((item) => item.slug === slug);
  const getTopic = (slug: string) => topics.find((item) => item.slug === slug);
  const getExcerpt = (slug: string) => excerpts.find((item) => item.slug === slug);
  return {
    source: 'database',
    authors,
    books,
    topics,
    excerpts,
    getAuthor,
    getBook,
    getTopic,
    getExcerpt,
    getAuthorById: (id) => authors.find((item) => item.id === id),
    getBookById: (id) => books.find((item) => item.id === id),
    getTopicById: (id) => topics.find((item) => item.id === id),
    getExcerptById: (id) => excerpts.find((item) => item.id === id),
    getExcerptAuthor: (excerpt) => getAuthor(excerpt.authorSlug) ?? { slug: '', name: 'Unknown author' },
    getExcerptBook: (excerpt) => getBook(excerpt.bookSlug) ?? { slug: '', title: 'Unknown source', authorSlugs: [], workType: 'other' },
    getBookAuthors: (book) => book.authorSlugs.map((slug) => getAuthor(slug)).filter((author): author is AuthorFixture => Boolean(author)),
    getExcerptsByAuthor: (slug) => excerpts.filter((excerpt) => excerpt.authorSlug === slug),
    getExcerptsByBook: (slug) => excerpts.filter((excerpt) => excerpt.bookSlug === slug),
    getExcerptsByTopic: (slug) => excerpts.filter((excerpt) => excerpt.topicSlugs.includes(slug)),
  };
}

const author: AuthorFixture = { id: 'author-1', slug: 'author-one', name: 'Author One' };
const book: BookFixture = { id: 'book-1', slug: 'book-one', title: 'Book One', authorSlugs: [author.slug], workType: 'book' };
const topic: TopicFixture = { id: 'topic-1', slug: 'topic-one', name: 'Topic One', description: '', icon: 'knowledge' };
const visibleExcerpt: ExcerptFixture = {
  id: 'excerpt-visible',
  slug: 'visible-passage',
  title: 'Visible passage',
  body: 'A complete visible passage.',
  authorSlug: author.slug,
  bookSlug: book.slug,
  topicSlugs: [topic.slug],
  publishedOrder: 20,
};

const section = (key: string, position: number, item_count = 1): HomepageSectionConfiguration => ({ id: key, section_key: key, heading: key, position, item_count });
const sections = [section('recent', 0, 10), section('featured', 1), section('long-reading', 2), section('author', 3), section('bookshelf', 4), section('subject', 5)];
const row = (section_id: string, position: number, values: Partial<HomepageSelection>): HomepageSelection => ({ section_id, position, excerpt_id: null, author_id: null, book_id: null, topic_id: null, ...values });
const excerpt = (id: string, publishedOrder: number): ExcerptFixture => ({ ...visibleExcerpt, id, slug: id, publishedOrder });
const full = () => archiveFrom([author], [book], [topic], [excerpt('one', 1), excerpt('two', 2), excerpt('three', 3), excerpt('four', 4)]);

describe('database-backed homepage repository', () => {
  it('distinguishes an empty archive from a page with nothing arranged', () => {
    expect(databaseHomepageResult(archiveFrom([], [], [], []), sections, [])).toEqual({ status: 'empty', source: 'database' });
    expect(databaseHomepageResult(full(), [section('featured', 0)], [])).toEqual({ status: 'ready', source: 'database', content: [] });
  });

  it('never fills curated sections by itself and has no topic section', () => {
    expect(buildDatabaseHomepage(full(), sections, [row('subject', 0, { topic_id: 'topic-1' })]).map((item) => item.key)).toEqual(['recent']);
  });

  it('follows the saved section and passage order, and leaves only shown placements out of recent', () => {
    const content = buildDatabaseHomepage(full(), sections, [
      row('featured', 1, { excerpt_id: 'two' }), row('featured', 0, { excerpt_id: 'one' }),
      row('long-reading', 0, { excerpt_id: 'withdrawn' }),
      // No author is chosen, so this passage is not shown and stays available to recent.
      row('author', 1, { excerpt_id: 'three' }),
    ]);
    expect(content.map((item) => [item.key, item.passages.map((passage) => passage.slug)])).toEqual([['recent', ['four', 'three']], ['featured', ['one', 'two']]]);
  });

  it('shows spotlights only with their chosen entity and its own passages', () => {
    const other = { ...excerpt('other', 9), authorSlug: 'someone-else', bookSlug: 'another-book' };
    const content = buildDatabaseHomepage(archiveFrom([author], [book], [], [excerpt('one', 1), excerpt('two', 2), other]), sections, [
      row('author', 0, { author_id: 'author-1' }), row('author', 1, { excerpt_id: 'one' }), row('author', 2, { excerpt_id: 'other' }),
      row('bookshelf', 0, { book_id: 'book-1' }), row('bookshelf', 1, { excerpt_id: 'two' }),
    ]);
    expect(content.map((item) => [item.key, item.passages.map((passage) => passage.slug)])).toEqual([['recent', ['other']], ['author', ['one']], ['bookshelf', ['two']]]);
    expect(Object.keys(content[1]?.passages[0] ?? {}).sort()).toEqual(['author', 'body', 'slug', 'work']);
  });

  it('keeps homepage cards to the excerpt and its author', async () => {
    const component = await readFile('src/components/HomepageSections.astro', 'utf8');
    expect(component).not.toMatch(/passage\.(title|work|context)|TopicLabel/);
  });

  it('keeps literary fixtures out of the configured homepage page path', async () => {
    const page = await readFile('src/pages/index.astro', 'utf8');
    const repository = await readFile('src/lib/homepage-repository.ts', 'utf8');
    expect(page).toContain("loadHomepageContent(Astro)");
    expect(page).not.toContain('homepage-fixtures');
    expect(repository).toContain('if (!supabase) return fixtureHomepage();');
    expect(repository).not.toMatch(/^import \{[^}]*\} from '\.\/homepage-fixtures'/m);
    expect(repository).toContain("await import('./homepage-fixtures')");
    expect(repository).toContain("supabase.from('homepage_sections')");
    expect(repository).toContain("supabase.from('homepage_selections')");
    expect(repository).toContain("return { status: 'error', source: 'database' }");
  });
});
