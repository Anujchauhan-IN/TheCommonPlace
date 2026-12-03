/** What each public detail page needs, and nothing more. */
import type { APIContext } from 'astro';
import { createPublicSupabaseClient } from '../server/supabase';
import { archiveFromRows, loadExcerptSubset, loadPublicArchive, readAll, type PublicArchive } from './content-repository';
import { authorRows, bookRows, parseSearchQuery, searchPublicExcerpts, topicRows, type Listing } from './discovery';
import { type AuthorFixture, type BookFixture, type ExcerptFixture, type TopicFixture } from './public-fixtures';

type Client = NonNullable<ReturnType<typeof createPublicSupabaseClient>>;
const RELATED = 4;
/** Related passages are chosen from the newest of each relation, so the work stays bounded. */
const CANDIDATES = 20;
const exact = { count: 'exact' } as const;
const noRows = { authors: [], books: [], topics: [], excerpts: [], bookAuthors: [], excerptTopics: [], editions: [] };

/** The identifier behind an exact public address, or null. */
async function idFor(client: Client, table: 'excerpts' | 'authors' | 'books' | 'topics', slug: string): Promise<string | null> {
  const { data, error } = await client.from(table).select('id,slug').eq('slug', slug).maybeSingle();
  if (error) throw new Error(`Public content query failed: ${error.message}`);
  return data && String(data.slug) === slug ? data.id : null;
}

export async function isPublicAddress(context: APIContext, table: 'excerpts' | 'authors' | 'books' | 'topics', slug: string): Promise<boolean> {
  const client = createPublicSupabaseClient(context);
  return client ? (await idFor(client, table, slug)) !== null : false;
}

interface Candidate { id: string; publishAt: string; score: number }

/** Shared topics count one each, the same work two, a shared author one. */
async function relatedIds(client: Client, id: string): Promise<string[]> {
  const own = await client.from('excerpts').select('author_id,book_id,excerpt_topics(topic_id)').eq('id', id).single();
  if (own.error) throw new Error(`Public content query failed: ${own.error.message}`);
  const bookId = own.data.book_id;
  const topicIds = own.data.excerpt_topics.map((row) => row.topic_id);
  let authorIds = own.data.author_id ? [own.data.author_id] : [];
  if (!own.data.author_id && bookId) {
    const authors = await client.from('book_authors').select('author_id').eq('book_id', bookId);
    if (authors.error) throw new Error(`Public content query failed: ${authors.error.message}`);
    authorIds = authors.data.map((row) => row.author_id);
  }
  const theirBooks = authorIds.length ? await client.from('book_authors').select('book_id').in('author_id', authorIds).limit(100) : null;
  if (theirBooks?.error) throw new Error(`Public content query failed: ${theirBooks.error.message}`);
  const authorBookIds = [...new Set(theirBooks?.data.map((row) => row.book_id) ?? [])];

  const newest = <T extends { order: (column: string, options: { ascending: boolean }) => T }>(query: T) =>
    query.order('publish_at', { ascending: false }).order('id', { ascending: false });
  const columns = 'id,publish_at';
  const [byTopic, byBook, byAuthor, byAuthorBook] = await Promise.all([
    topicIds.length ? newest(client.from('excerpts').select('id,publish_at,excerpt_topics!inner(topic_id)').in('excerpt_topics.topic_id', topicIds).neq('id', id)).limit(CANDIDATES) : null,
    bookId ? newest(client.from('excerpts').select(columns).eq('book_id', bookId).neq('id', id)).limit(CANDIDATES) : null,
    authorIds.length ? newest(client.from('excerpts').select(columns).in('author_id', authorIds).neq('id', id)).limit(CANDIDATES) : null,
    authorBookIds.length ? newest(client.from('excerpts').select(columns).in('book_id', authorBookIds).is('author_id', null).neq('id', id)).limit(CANDIDATES) : null,
  ]);
  const candidates = new Map<string, Candidate & { topics: number; book: boolean; author: boolean }>();
  const candidate = (row: { id: string; publish_at: string | null }) => {
    const found = candidates.get(row.id) ?? { id: row.id, publishAt: row.publish_at ?? '', score: 0, topics: 0, book: false, author: false };
    candidates.set(row.id, found);
    return found;
  };
  for (const result of [byTopic, byBook, byAuthor, byAuthorBook]) if (result?.error) throw new Error(`Public content query failed: ${result.error.message}`);
  for (const row of byTopic?.data ?? []) candidate(row).topics = row.excerpt_topics.length;
  for (const row of byBook?.data ?? []) candidate(row).book = true;
  for (const row of [...byAuthor?.data ?? [], ...byAuthorBook?.data ?? []]) candidate(row).author = true;
  return [...candidates.values()]
    .map((item) => ({ ...item, score: item.topics + (item.book ? 2 : 0) + (item.author ? 1 : 0) }))
    .sort((a, b) => b.score - a.score || b.publishAt.localeCompare(a.publishAt) || b.id.localeCompare(a.id))
    .slice(0, RELATED).map((item) => item.id);
}

/** Development without a database: the same scoring over the fixtures. */
function relatedFixtures(archive: PublicArchive, excerpt: ExcerptFixture): ExcerptFixture[] {
  return archive.excerpts.filter((item) => item.slug !== excerpt.slug)
    .map((item) => ({ item, score: item.topicSlugs.filter((slug) => excerpt.topicSlugs.includes(slug)).length + (excerpt.bookSlug && item.bookSlug === excerpt.bookSlug ? 2 : 0) + (excerpt.authorSlug && item.authorSlug === excerpt.authorSlug ? 1 : 0) }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score || b.item.publishedOrder - a.item.publishedOrder)
    .slice(0, RELATED).map(({ item }) => item);
}

export interface ReadingPage { archive: PublicArchive; excerpt: ExcerptFixture; related: { excerpt: ExcerptFixture; archive: PublicArchive }[] }

export async function loadReadingPage(context: APIContext, slug: string): Promise<ReadingPage | null> {
  const client = createPublicSupabaseClient(context);
  if (!client) {
    const archive = await loadPublicArchive(context);
    const excerpt = archive.getExcerpt(slug);
    return excerpt ? { archive, excerpt, related: relatedFixtures(archive, excerpt).map((item) => ({ excerpt: item, archive })) } : null;
  }
  const id = await idFor(client, 'excerpts', slug);
  if (!id) return null;
  const [archive, ids] = await Promise.all([loadExcerptSubset(context, [id], true), relatedIds(client, id)]);
  const excerpt = archive.getExcerptById(id);
  if (!excerpt) return null;
  const others = await loadExcerptSubset(context, ids);
  return { archive, excerpt, related: others.excerpts.map((item) => ({ excerpt: item, archive: others })) };
}

export interface AuthorPage { author: AuthorFixture; works: Pick<BookFixture, 'slug' | 'title'>[]; passages: Listing<ExcerptFixture> }

const passagesBy = (context: APIContext, filter: 'author' | 'book' | 'topic', slug: string) =>
  searchPublicExcerpts(context, { ...parseSearchQuery(new URLSearchParams({ page: context.url.searchParams.get('page') ?? '1' })), [filter]: slug });

export async function loadAuthorPage(context: APIContext, slug: string): Promise<AuthorPage | null> {
  const client = createPublicSupabaseClient(context);
  if (!client) {
    const archive = await loadPublicArchive(context);
    const author = archive.getAuthor(slug);
    if (!author) return null;
    const attributed = archive.getExcerptsByAuthor(slug);
    return { author, works: archive.books.filter((book) => book.authorSlugs.includes(slug) && attributed.some((item) => item.bookSlug === book.slug)), passages: await passagesBy(context, 'author', slug) };
  }
  const id = await idFor(client, 'authors', slug);
  if (!id) return null;
  const [rows, theirBooks, passages] = await Promise.all([
    authorRows(client, [id]),
    readAll((from, to) => client.from('book_authors').select('book_id', exact).eq('author_id', id).order('book_id').range(from, to)),
    passagesBy(context, 'author', slug),
  ]);
  const author = archiveFromRows({ ...noRows, authors: rows }).getAuthorById(id);
  if (!author) return null;
  const bookIds = theirBooks.map((row) => row.book_id);
  // A work is listed when it holds a passage attributed to this author.
  const attributed = bookIds.length ? await readAll((from, to) => client.from('excerpts').select('id,book_id', exact).in('book_id', bookIds).or(`author_id.is.null,author_id.eq.${id}`).order('id').range(from, to)) : [];
  const workIds = [...new Set(attributed.flatMap((row) => row.book_id ?? []))];
  const works = workIds.length ? archiveFromRows({ ...noRows, books: await bookRows(client, workIds) }).books : [];
  return { author, works, passages };
}

export interface BookPage { book: BookFixture; authors: AuthorFixture[]; passages: Listing<ExcerptFixture> }

export async function loadBookPage(context: APIContext, slug: string): Promise<BookPage | null> {
  const client = createPublicSupabaseClient(context);
  if (!client) {
    const archive = await loadPublicArchive(context);
    const book = archive.getBook(slug);
    return book ? { book, authors: archive.getBookAuthors(book), passages: await passagesBy(context, 'book', slug) } : null;
  }
  const id = await idFor(client, 'books', slug);
  if (!id) return null;
  const [books, bookAuthors, passages] = await Promise.all([
    bookRows(client, [id]),
    readAll((from, to) => client.from('book_authors').select('book_id,author_id,position', exact).eq('book_id', id).order('position').order('author_id').range(from, to)),
    passagesBy(context, 'book', slug),
  ]);
  const authors = bookAuthors.length ? await authorRows(client, bookAuthors.map((row) => row.author_id)) : [];
  const records = archiveFromRows({ ...noRows, books, bookAuthors, authors });
  const book = records.getBookById(id);
  return book ? { book, authors: records.getBookAuthors(book), passages } : null;
}

export interface TopicPage { topic: TopicFixture; passages: Listing<ExcerptFixture> }

export async function loadTopicPage(context: APIContext, slug: string): Promise<TopicPage | null> {
  const client = createPublicSupabaseClient(context);
  if (!client) {
    const archive = await loadPublicArchive(context);
    const topic = archive.getTopic(slug);
    return topic ? { topic, passages: await passagesBy(context, 'topic', slug) } : null;
  }
  const id = await idFor(client, 'topics', slug);
  if (!id) return null;
  const [rows, passages] = await Promise.all([topicRows(client, [id]), passagesBy(context, 'topic', slug)]);
  const topic = archiveFromRows({ ...noRows, topics: rows }).getTopicById(id);
  return topic ? { topic, passages } : null;
}

