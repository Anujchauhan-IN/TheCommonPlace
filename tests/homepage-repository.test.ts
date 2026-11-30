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

const sections: HomepageSectionConfiguration[] = [
  { id: 'featured', section_key: 'featured', heading: 'Featured passage', position: 0, mode: 'manual', rotation: 'daily', item_count: 1, layout_variant: 'standard' },
  { id: 'subject', section_key: 'subject', heading: 'On a subject', position: 1, mode: 'manual', rotation: 'daily', item_count: 2, layout_variant: 'standard' },
  { id: 'recent', section_key: 'recent', heading: 'Recently added', position: 2, mode: 'latest', rotation: 'daily', item_count: 10, layout_variant: 'standard' },
];

describe('database-backed homepage repository', () => {
  it('distinguishes a successful empty database from a query failure state', () => {
    const emptyArchive = archiveFrom([], [], [], []);
    expect(databaseHomepageResult(emptyArchive, sections, [])).toEqual({ status: 'empty', source: 'database' });
  });

  it('uses only eligible archive records and falls back safely from an ineligible selection', () => {
    const archive = archiveFrom([author], [book], [topic], [visibleExcerpt]);
    const selections: HomepageSelection[] = [
      { section_id: 'featured', position: 0, excerpt_id: 'unpublished-or-recycled-id', author_id: null, book_id: null, topic_id: null },
      { section_id: 'subject', position: 0, excerpt_id: null, author_id: null, book_id: null, topic_id: topic.id ?? null },
    ];
    const result = databaseHomepageResult(archive, sections, selections, new Date('2026-11-30T00:00:00.000Z'));

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.content.featured?.passage.slug).toBe(visibleExcerpt.slug);
    expect(result.content.subject?.topic.slug).toBe(topic.slug);
    expect(result.content.subject?.passages.map((passage) => passage.slug)).toEqual([visibleExcerpt.slug]);
    expect(result.content.recent?.passages.map((passage) => passage.slug)).toEqual([visibleExcerpt.slug]);
  });

  it('hides configured sections that have no eligible content', () => {
    const archive = archiveFrom([author], [book], [], [visibleExcerpt]);
    const content = buildDatabaseHomepage(archive, sections, [], new Date('2026-11-30T00:00:00.000Z'));
    expect(content.featured).toBeDefined();
    expect(content.subject).toBeUndefined();
  });

  it('keeps literary fixtures out of the configured homepage page path', async () => {
    const page = await readFile('src/pages/index.astro', 'utf8');
    const repository = await readFile('src/lib/homepage-repository.ts', 'utf8');
    expect(page).toContain("loadHomepageContent(Astro)");
    expect(page).not.toContain('homepage-fixtures');
    expect(repository).toContain("if (!supabase) return { status: 'ready', source: 'fixtures', content: fixtureContent }");
    expect(repository).toContain("supabase.from('homepage_sections')");
    expect(repository).toContain("supabase.from('homepage_selections')");
    expect(repository).toContain("return { status: 'error', source: 'database' }");
  });
});
