import type { APIContext } from 'astro';
import type { Tables } from '../../database.types';
import type { AuthorFixture, BookFixture, ExcerptFixture, TopicFixture } from './public-content';
import { createPublicSupabaseClient } from '../server/supabase';

export interface PublicArchive {
  source: 'fixtures' | 'database';
  authors: AuthorFixture[];
  books: BookFixture[];
  excerpts: ExcerptFixture[];
  topics: TopicFixture[];
  getAuthor(slug: string): AuthorFixture | undefined;
  getBook(slug: string): BookFixture | undefined;
  getTopic(slug: string): TopicFixture | undefined;
  getExcerpt(slug: string): ExcerptFixture | undefined;
  getAuthorById(id: string): AuthorFixture | undefined;
  getBookById(id: string): BookFixture | undefined;
  getTopicById(id: string): TopicFixture | undefined;
  getExcerptById(id: string): ExcerptFixture | undefined;
  getExcerptAuthor(excerpt: ExcerptFixture): AuthorFixture;
  getExcerptBook(excerpt: ExcerptFixture): BookFixture;
  getBookAuthors(book: BookFixture): AuthorFixture[];
  getExcerptsByAuthor(slug: string): ExcerptFixture[];
  getExcerptsByBook(slug: string): ExcerptFixture[];
  getExcerptsByTopic(slug: string): ExcerptFixture[];
}

function archiveFrom(source: 'fixtures' | 'database', authors: AuthorFixture[], books: BookFixture[], topics: TopicFixture[], excerpts: ExcerptFixture[]): PublicArchive {
  const getAuthor = (slug: string) => authors.find((item) => item.slug === slug);
  const getBook = (slug: string) => books.find((item) => item.slug === slug);
  const getTopic = (slug: string) => topics.find((item) => item.slug === slug);
  const getExcerpt = (slug: string) => excerpts.find((item) => item.slug === slug);
  return {
    source, authors, books, topics, excerpts, getAuthor, getBook, getTopic, getExcerpt,
    getAuthorById: (id) => authors.find((item) => item.id === id),
    getBookById: (id) => books.find((item) => item.id === id),
    getTopicById: (id) => topics.find((item) => item.id === id),
    getExcerptById: (id) => excerpts.find((item) => item.id === id),
    getExcerptAuthor: (excerpt) => getAuthor(excerpt.authorSlug) ?? { slug: '', name: '' },
    getExcerptBook: (excerpt) => getBook(excerpt.bookSlug) ?? { slug: '', title: excerpt.bookTitle ?? '', authorSlugs: [], workType: 'other' },
    getBookAuthors: (book) => book.authorSlugs.map((slug) => getAuthor(slug)).filter((item): item is AuthorFixture => Boolean(item)),
    getExcerptsByAuthor: (slug) => excerpts.filter((item) => (item.authorSlugs ?? [item.authorSlug]).includes(slug)),
    getExcerptsByBook: (slug) => excerpts.filter((item) => item.bookSlug === slug),
    getExcerptsByTopic: (slug) => excerpts.filter((item) => item.topicSlugs.includes(slug)),
  };
}

/** Content for development without a database. Production builds drop this, and the fixtures with it. */
async function fixtureArchive(): Promise<PublicArchive> {
  if (import.meta.env.DEV) {
    const { authors, books, topics, excerpts } = await import('./public-fixtures');
    // Cards read names from the passage itself, as they do for database content.
    const named = excerpts.map((excerpt) => ({
      ...excerpt,
      authorName: authors.find((item) => item.slug === excerpt.authorSlug)?.name ?? '',
      bookTitle: books.find((item) => item.slug === excerpt.bookSlug)?.title ?? '',
    }));
    return archiveFrom('fixtures', authors, books, topics, named);
  }
  throw new Error('Public content query failed: not configured');
}

// The Data API returns at most this many rows per request; the server may be configured lower.
const READ_SIZE = 1000;

/** Reads every matching row, so a large archive is never cut off. Queries need a unique order and an exact count. */
export async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count: number | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await read(rows.length, rows.length + READ_SIZE - 1);
    if (error) throw new Error(`Public content query failed: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data?.length || (count !== null && rows.length >= count)) return rows;
  }
}

const exact = { count: 'exact' } as const;
const AUTHOR_COLUMNS = 'id,name,slug,birth_year,death_year,lifespan_label';
const BOOK_COLUMNS = 'id,title,slug,work_type,publication_year,date_label';
const TOPIC_COLUMNS = 'id,name,slug,description';
const EXCERPT_COLUMNS = 'id,slug,title,body,author_id,book_id,edition_id,source_title,context,chapter,page_reference,source_url,publish_at';

export interface Rows {
  authors: Pick<Tables<'authors'>, 'id' | 'name' | 'slug' | 'birth_year' | 'death_year' | 'lifespan_label'>[];
  books: Pick<Tables<'books'>, 'id' | 'title' | 'slug' | 'work_type' | 'publication_year' | 'date_label'>[];
  topics: Pick<Tables<'topics'>, 'id' | 'name' | 'slug' | 'description'>[];
  excerpts: Pick<Tables<'excerpts'>, 'id' | 'slug' | 'title' | 'body' | 'author_id' | 'book_id' | 'edition_id' | 'source_title' | 'context' | 'chapter' | 'page_reference' | 'source_url' | 'publish_at'>[];
  bookAuthors: Pick<Tables<'book_authors'>, 'book_id' | 'author_id' | 'position'>[];
  excerptTopics: Pick<Tables<'excerpt_topics'>, 'excerpt_id' | 'topic_id'>[];
  editions: Pick<Tables<'editions'>, 'id' | 'title' | 'translator' | 'source_url'>[];
}

/** Negative stored years are BCE. */
export const yearLabel = (year: number): string => year < 0 ? `${-year} BCE` : String(year);

/** Only what is recorded: a missing year is never guessed or filled in. */
function lifespanFromYears(birth: number | null, death: number | null): string | undefined {
  if (birth !== null && death !== null) return birth < 0 && death < 0 ? `${-birth}–${yearLabel(death)}` : `${yearLabel(birth)}–${yearLabel(death)}`;
  if (birth !== null) return `born ${yearLabel(birth)}`;
  return death !== null ? `died ${yearLabel(death)}` : undefined;
}

/** Keeps the order of the rows it is given. */
export function archiveFromRows(rows: Rows): PublicArchive {
  const authorById = new Map(rows.authors.map((row) => [row.id, row]));
  const bookById = new Map(rows.books.map((row) => [row.id, row]));
  const topicById = new Map(rows.topics.map((row) => [row.id, row]));
  const editionById = new Map(rows.editions.map((row) => [row.id, row]));
  const bookAuthorIds = new Map<string, string[]>();
  for (const row of [...rows.bookAuthors].sort((a, b) => a.position - b.position)) bookAuthorIds.set(row.book_id, [...(bookAuthorIds.get(row.book_id) ?? []), row.author_id]);
  const topicIds = new Map<string, string[]>();
  for (const row of rows.excerptTopics) topicIds.set(row.excerpt_id, [...(topicIds.get(row.excerpt_id) ?? []), row.topic_id]);
  const authors: AuthorFixture[] = rows.authors.map((row) => {
    const lifespan = row.lifespan_label ?? lifespanFromYears(row.birth_year, row.death_year);
    return lifespan
      ? { id: row.id, slug: String(row.slug), name: row.name, lifespan }
      : { id: row.id, slug: String(row.slug), name: row.name };
  });
  const books: BookFixture[] = rows.books.map((row) => {
    const authorSlugs = (bookAuthorIds.get(row.id) ?? [])
      .map((id) => String(authorById.get(id)?.slug ?? ''))
      .filter(Boolean);
    const publicationLabel = row.date_label ?? (
      row.publication_year !== null ? yearLabel(row.publication_year) : undefined
    );
    return publicationLabel
      ? { id: row.id, slug: String(row.slug), title: row.title, authorSlugs, workType: row.work_type, publicationLabel }
      : { id: row.id, slug: String(row.slug), title: row.title, authorSlugs, workType: row.work_type };
  });
  const topics: TopicFixture[] = rows.topics.map((row) => ({ id: row.id, slug: String(row.slug), name: row.name, description: row.description ?? '', icon: 'knowledge' }));
  const excerpts: ExcerptFixture[] = rows.excerpts.map((row, index) => {
    const edition = row.edition_id ? editionById.get(row.edition_id) : undefined;
    // A passage is attributed only to its own author. The work's authors belong to the work and are never borrowed.
    const authorIds = row.author_id ? [row.author_id] : [];
    const effectiveAuthor = authorIds[0] ? authorById.get(authorIds[0]) : undefined;
    const authorSlug = effectiveAuthor ? String(effectiveAuthor.slug) : '';
    const attributed = authorIds.flatMap((id) => { const author = authorById.get(id); return author ? [{ slug: String(author.slug), name: author.name }] : []; });
    const authorSlugs = attributed.map((author) => author.slug);
    const topicSlugs = (topicIds.get(row.id) ?? []).map((id) => String(topicById.get(id)?.slug ?? '')).filter(Boolean);
    const bookRow = row.book_id ? bookById.get(row.book_id) : undefined;
    // A standalone source title attributes a passage that has no work.
    const bookTitle = bookRow?.title ?? (row.book_id ? undefined : row.source_title?.trim()) ?? '';
    const base = { id: row.id, slug: String(row.slug), body: row.body, authorSlug, authorSlugs, authors: attributed, authorName: effectiveAuthor?.name ?? '', bookSlug: bookRow ? String(bookRow.slug) : '', bookTitle, topicSlugs, publishedOrder: Date.parse(row.publish_at ?? '') || -index, ...(row.publish_at ? { publishedAt: row.publish_at } : {}) };
    return { ...base, ...(row.title ? { title: row.title } : {}), ...(row.context ? { context: row.context } : {}), ...(row.chapter ? { chapter: row.chapter } : {}), ...(edition?.title ? { edition: edition.title } : {}), ...(edition?.translator ? { translator: edition.translator } : {}), ...(!row.book_id && row.source_title?.trim() ? { sourceTitle: row.source_title.trim() } : {}), ...(row.page_reference ? { pageReference: row.page_reference } : {}), ...(row.source_url || edition?.source_url ? { sourceUrl: row.source_url || edition?.source_url || '' } : {}) };
  });
  return archiveFrom('database', authors, books, topics, excerpts);
}

/** The whole public archive, newest passages first and sources by name. */
export async function loadPublicArchive(context: APIContext): Promise<PublicArchive> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return fixtureArchive();
  const [authors, books, topics, excerpts, bookAuthors, excerptTopics, editions] = await Promise.all([
    readAll((from, to) => supabase.from('authors').select(AUTHOR_COLUMNS, exact).order('name').order('id').range(from, to)),
    readAll((from, to) => supabase.from('books').select(BOOK_COLUMNS, exact).order('title').order('id').range(from, to)),
    readAll((from, to) => supabase.from('topics').select(TOPIC_COLUMNS, exact).order('name').order('id').range(from, to)),
    readAll((from, to) => supabase.from('excerpts').select(EXCERPT_COLUMNS, exact).order('publish_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
    readAll((from, to) => supabase.from('book_authors').select('book_id,author_id,position', exact).order('book_id').order('author_id').range(from, to)),
    readAll((from, to) => supabase.from('excerpt_topics').select('excerpt_id,topic_id', exact).order('excerpt_id').order('topic_id').range(from, to)),
    readAll((from, to) => supabase.from('editions').select('id,title,translator,source_url', exact).order('id').range(from, to)),
  ]);
  return archiveFromRows({ authors, books, topics, excerpts, bookAuthors, excerptTopics, editions });
}

// One request per set of passages: the sources are embedded through their foreign keys, under the same row-level security.
const SUBSET_COLUMNS = `${EXCERPT_COLUMNS},authors(${AUTHOR_COLUMNS}),books(${BOOK_COLUMNS},book_authors(book_id,author_id,position,authors(${AUTHOR_COLUMNS}))),editions(id,title,translator,source_url)` as const;
const TOPIC_EMBED = `excerpt_topics(excerpt_id,topic_id,topics(${TOPIC_COLUMNS}))` as const;

type Embedded = Rows['excerpts'][number] & {
  authors: Rows['authors'][number] | null;
  books: (Rows['books'][number] & { book_authors: (Rows['bookAuthors'][number] & { authors: Rows['authors'][number] | null })[] }) | null;
  editions: Rows['editions'][number] | null;
  excerpt_topics?: (Rows['excerptTopics'][number] & { topics: Rows['topics'][number] | null })[];
};

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
/** Each record once; a hidden one arrives as null and is left out. */
const distinct = <T extends { id: string }>(values: (T | null | undefined)[]): T[] => [...new Map(values.flatMap((value) => value ? [[value.id, value] as const] : [])).values()].sort((a, b) => compare(a.id, b.id));

/** Only the named passages, in the order given, with the sources needed to attribute them. */
export async function loadExcerptSubset(context: APIContext, ids: string[], withTopics = false): Promise<PublicArchive> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) throw new Error('Public content query failed: not configured');
  if (!ids.length) return archiveFromRows({ authors: [], books: [], topics: [], excerpts: [], bookAuthors: [], excerptTopics: [], editions: [] });
  const columns: string = withTopics ? `${SUBSET_COLUMNS},${TOPIC_EMBED}` : SUBSET_COLUMNS;
  const found = await readAll<Embedded>((from, to) => supabase.from('excerpts').select(columns, exact).in('id', ids).order('id').range(from, to).overrideTypes<Embedded[], { merge: false }>());
  // A passage withdrawn since it was listed is simply absent.
  const excerpts = ids.flatMap((id) => found.find((row) => row.id === id) ?? []);
  const books = distinct(excerpts.map((row) => row.books));
  const links = books.flatMap((book) => book.book_authors);
  const topicLinks = excerpts.flatMap((row) => row.excerpt_topics ?? []).sort((a, b) => compare(a.excerpt_id, b.excerpt_id) || compare(a.topic_id, b.topic_id));
  return archiveFromRows({
    excerpts, books,
    authors: distinct([...excerpts.map((row) => row.authors), ...links.map((link) => link.authors)]),
    bookAuthors: [...links].sort((a, b) => compare(a.book_id, b.book_id) || compare(a.author_id, b.author_id)),
    editions: distinct(excerpts.map((row) => row.editions)),
    excerptTopics: topicLinks,
    topics: distinct(topicLinks.map((link) => link.topics)).sort((a, b) => a.name.localeCompare(b.name) || compare(a.id, b.id)),
  });
}
