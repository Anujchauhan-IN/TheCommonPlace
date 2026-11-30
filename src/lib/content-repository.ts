import type { APIContext } from 'astro';
import {
  authors as fixtureAuthors,
  books as fixtureBooks,
  excerpts as fixtureExcerpts,
  topics as fixtureTopics,
  type AuthorFixture,
  type BookFixture,
  type ExcerptFixture,
  type TopicFixture,
} from './public-fixtures';
import { createPublicSupabaseClient } from '../server/supabase';

export interface PublicArchive {
  authors: AuthorFixture[];
  books: BookFixture[];
  excerpts: ExcerptFixture[];
  topics: TopicFixture[];
  getAuthor(slug: string): AuthorFixture | undefined;
  getBook(slug: string): BookFixture | undefined;
  getTopic(slug: string): TopicFixture | undefined;
  getExcerpt(slug: string): ExcerptFixture | undefined;
  getExcerptAuthor(excerpt: ExcerptFixture): AuthorFixture;
  getExcerptBook(excerpt: ExcerptFixture): BookFixture;
  getBookAuthors(book: BookFixture): AuthorFixture[];
  getExcerptsByAuthor(slug: string): ExcerptFixture[];
  getExcerptsByBook(slug: string): ExcerptFixture[];
  getExcerptsByTopic(slug: string): ExcerptFixture[];
}

function archiveFrom(authors: AuthorFixture[], books: BookFixture[], topics: TopicFixture[], excerpts: ExcerptFixture[]): PublicArchive {
  const getAuthor = (slug: string) => authors.find((item) => item.slug === slug);
  const getBook = (slug: string) => books.find((item) => item.slug === slug);
  const getTopic = (slug: string) => topics.find((item) => item.slug === slug);
  const getExcerpt = (slug: string) => excerpts.find((item) => item.slug === slug);
  return {
    authors, books, topics, excerpts, getAuthor, getBook, getTopic, getExcerpt,
    getExcerptAuthor: (excerpt) => getAuthor(excerpt.authorSlug) ?? { slug: '', name: 'Unknown author' },
    getExcerptBook: (excerpt) => getBook(excerpt.bookSlug) ?? { slug: '', title: 'Unknown source', authorSlugs: [], workType: 'other' },
    getBookAuthors: (book) => book.authorSlugs.map((slug) => getAuthor(slug)).filter((item): item is AuthorFixture => Boolean(item)),
    getExcerptsByAuthor: (slug) => excerpts.filter((item) => item.authorSlug === slug),
    getExcerptsByBook: (slug) => excerpts.filter((item) => item.bookSlug === slug),
    getExcerptsByTopic: (slug) => excerpts.filter((item) => item.topicSlugs.includes(slug)),
  };
}

const fixtureArchive = archiveFrom(fixtureAuthors, fixtureBooks, fixtureTopics, fixtureExcerpts);

export async function loadPublicArchive(context: APIContext): Promise<PublicArchive> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return fixtureArchive;
  const [authorsResult, booksResult, topicsResult, excerptsResult, bookAuthorsResult, excerptTopicsResult, editionsResult] = await Promise.all([
    supabase.from('authors').select('id,name,slug,birth_year,death_year,lifespan_label'),
    supabase.from('books').select('id,title,slug,work_type,publication_year,date_label'),
    supabase.from('topics').select('id,name,slug,description'),
    supabase.from('excerpts').select('id,slug,title,body,author_id,book_id,edition_id,context,chapter,page_reference,publish_at'),
    supabase.from('book_authors').select('book_id,author_id,position'),
    supabase.from('excerpt_topics').select('excerpt_id,topic_id'),
    supabase.from('editions').select('id,title,translator'),
  ]);
  const failure = [authorsResult, booksResult, topicsResult, excerptsResult, bookAuthorsResult, excerptTopicsResult, editionsResult].find((result) => result.error);
  if (failure?.error) throw new Error(`Public content query failed: ${failure.error.message}`);
  const authorById = new Map((authorsResult.data ?? []).map((row) => [row.id, row]));
  const topicById = new Map((topicsResult.data ?? []).map((row) => [row.id, row]));
  const editionById = new Map((editionsResult.data ?? []).map((row) => [row.id, row]));
  const bookAuthorIds = new Map<string, string[]>();
  for (const row of [...(bookAuthorsResult.data ?? [])].sort((a, b) => a.position - b.position)) bookAuthorIds.set(row.book_id, [...(bookAuthorIds.get(row.book_id) ?? []), row.author_id]);
  const topicIds = new Map<string, string[]>();
  for (const row of excerptTopicsResult.data ?? []) topicIds.set(row.excerpt_id, [...(topicIds.get(row.excerpt_id) ?? []), row.topic_id]);
  const authors: AuthorFixture[] = (authorsResult.data ?? []).map((row) => {
    const lifespan = row.lifespan_label ?? (
      row.birth_year !== null && row.death_year !== null
        ? `${row.birth_year}–${row.death_year}`
        : undefined
    );
    return lifespan
      ? { slug: String(row.slug), name: row.name, lifespan }
      : { slug: String(row.slug), name: row.name };
  });
  const books: BookFixture[] = (booksResult.data ?? []).map((row) => {
    const authorSlugs = (bookAuthorIds.get(row.id) ?? [])
      .map((id) => String(authorById.get(id)?.slug ?? ''))
      .filter(Boolean);
    const publicationLabel = row.date_label ?? (
      row.publication_year !== null ? String(row.publication_year) : undefined
    );
    return publicationLabel
      ? { slug: String(row.slug), title: row.title, authorSlugs, workType: row.work_type, publicationLabel }
      : { slug: String(row.slug), title: row.title, authorSlugs, workType: row.work_type };
  });
  const topics: TopicFixture[] = (topicsResult.data ?? []).map((row) => ({ slug: String(row.slug), name: row.name, description: row.description ?? '', icon: 'knowledge' }));
  const excerpts: ExcerptFixture[] = (excerptsResult.data ?? []).map((row, index) => {
    const edition = row.edition_id ? editionById.get(row.edition_id) : undefined;
    const authorSlug = row.author_id ? String(authorById.get(row.author_id)?.slug ?? '') : '';
    const topicSlugs = (topicIds.get(row.id) ?? []).map((id) => String(topicById.get(id)?.slug ?? '')).filter(Boolean);
    const bookRow = row.book_id ? (booksResult.data ?? []).find((book) => book.id === row.book_id) : undefined;
    const base = { slug: String(row.slug), body: row.body, authorSlug, authorName: row.author_id ? authorById.get(row.author_id)?.name ?? 'Unknown author' : 'Unknown author', bookSlug: bookRow ? String(bookRow.slug) : '', bookTitle: bookRow?.title ?? 'Unknown source', topicSlugs, publishedOrder: Date.parse(row.publish_at ?? '') || -index };
    return { ...base, ...(row.title ? { title: row.title } : {}), ...(row.context ? { context: row.context } : {}), ...(row.chapter ? { chapter: row.chapter } : {}), ...(edition?.title ? { edition: edition.title } : {}), ...(edition?.translator ? { translator: edition.translator } : {}) };
  });
  return archiveFrom(authors, books, topics, excerpts);
}
