import type { APIContext } from 'astro';
import { z } from 'zod';
import { createPublicSupabaseClient } from '../server/supabase';
import { archiveFromRows, loadExcerptSubset, loadPublicArchive, readAll, type PublicArchive, type Rows } from './content-repository';
import type { AuthorFixture, BookFixture, ExcerptFixture, TopicFixture } from './public-fixtures';

export const PAGE_SIZE = 20;
export const CLASSIFICATIONS = ['quotation', 'passage', 'essay', 'letter', 'speech', 'poem', 'article', 'other'] as const;
export const SORTS = ['relevance', 'newest', 'oldest', 'author'] as const;
export type Sort = (typeof SORTS)[number];

const search = z.string().transform((value) => [...value.trim()].slice(0, 200).join('')).catch('');
const slug = z.string().trim().min(1).max(120).optional().catch(undefined);
const year = z.string().trim().regex(/^-?\d{1,5}$/).transform(Number)
  .pipe(z.number().min(-10000).max(9999).refine((value) => value !== 0)).optional().catch(undefined);
const page = z.coerce.number().int().min(1).max(1_000_000).catch(1);
const querySchema = z.object({
  q: search, author: slug, book: slug, topic: slug,
  type: z.enum(CLASSIFICATIONS).optional().catch(undefined),
  from: year, to: year,
  sort: z.enum(SORTS).optional().catch(undefined),
  page,
});
export type SearchQuery = z.infer<typeof querySchema>;

/** Unusable values are ignored, never reported as errors. */
export const parseSearchQuery = (params: URLSearchParams): SearchQuery => querySchema.parse(Object.fromEntries(params));

export const filterCount = (query: SearchQuery): number =>
  [query.author, query.book, query.topic, query.type, query.from, query.to].filter((value) => value !== undefined).length;

export const effectiveSort = (query: SearchQuery): Sort =>
  query.sort && (query.sort !== 'relevance' || query.q) ? query.sort : query.q ? 'relevance' : 'newest';

/** The shareable parameters, without the page number and without defaults. */
export function searchRecord(query: SearchQuery): Record<string, string | undefined> {
  const sort = effectiveSort(query);
  return {
    q: query.q || undefined, author: query.author, book: query.book, topic: query.topic, type: query.type,
    from: query.from?.toString(), to: query.to?.toString(),
    sort: sort === (query.q ? 'relevance' : 'newest') ? undefined : sort,
  };
}

export function searchHref(path: string, record: Record<string, string | undefined>): string {
  const params = new URLSearchParams(Object.entries(record).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return params.size ? `${path}?${params}` : path;
}

const pageSchema = z.object({ total: z.number(), page: z.number() });
const searchResultSchema = pageSchema.extend({ ids: z.array(z.string()) });
const directoryResultSchema = pageSchema.extend({ items: z.array(z.object({ id: z.string(), count: z.number(), previews: z.array(z.string()) })) });

export interface Listing<T> { total: number; page: number; pages: number; items: T[] }
const listing = <T>(total: number, current: number, items: T[]): Listing<T> => ({ total, page: current, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), items });

function slice<T>(items: T[], requested: number): Listing<T> {
  const current = Math.min(requested, Math.max(1, Math.ceil(items.length / PAGE_SIZE)));
  return listing(items.length, current, items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE));
}

const includesTerms = (haystack: string, q: string): boolean =>
  q.toLocaleLowerCase().split(/\s+/).every((term) => haystack.toLocaleLowerCase().includes(term));

/** Development without a database: the same filters over the fixtures, which have no types or years. */
function searchFixtures(archive: PublicArchive, query: SearchQuery): Listing<ExcerptFixture> {
  const sort = effectiveSort(query);
  const matches = archive.excerpts.filter((item) =>
    includesTerms([item.title, item.body, archive.getExcerptAuthor(item).name, archive.getExcerptBook(item).title].join(' '), query.q)
    && (!query.author || (item.authorSlugs ?? [item.authorSlug]).includes(query.author)) && (!query.book || item.bookSlug === query.book)
    && (!query.topic || item.topicSlugs.includes(query.topic))
    && !query.type && query.from === undefined && query.to === undefined);
  matches.sort((a, b) => sort === 'author'
    ? archive.getExcerptAuthor(a).name.localeCompare(archive.getExcerptAuthor(b).name) || a.slug.localeCompare(b.slug)
    : (sort === 'oldest' ? a.publishedOrder - b.publishedOrder : b.publishedOrder - a.publishedOrder) || a.slug.localeCompare(b.slug));
  return slice(matches, query.page);
}

export async function searchPublicExcerpts(context: APIContext, query: SearchQuery): Promise<Listing<ExcerptFixture>> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return searchFixtures(await loadPublicArchive(context), query);
  const { data, error } = await supabase.rpc('search_excerpts', {
    ...(query.q ? { p_q: query.q } : {}), ...(query.author ? { p_author: query.author } : {}),
    ...(query.book ? { p_book: query.book } : {}), ...(query.topic ? { p_topic: query.topic } : {}),
    ...(query.type ? { p_classification: query.type } : {}),
    ...(query.from !== undefined ? { p_from: query.from } : {}), ...(query.to !== undefined ? { p_to: query.to } : {}),
    p_sort: effectiveSort(query), p_page: query.page, p_size: PAGE_SIZE,
  });
  if (error) throw new Error(`Search failed: ${error.message}`);
  const result = searchResultSchema.parse(data);
  const archive = await loadExcerptSubset(context, result.ids);
  return listing(result.total, result.page, archive.excerpts);
}

async function directory(context: APIContext, kind: 'authors' | 'books' | 'topics', q: string, requested: number) {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('search_directory', { p_kind: kind, ...(q ? { p_q: q } : {}), p_page: requested, p_size: PAGE_SIZE });
  if (error) throw new Error(`Directory search failed: ${error.message}`);
  return { supabase, result: directoryResultSchema.parse(data) };
}

const noRows: Rows = { authors: [], books: [], topics: [], excerpts: [], bookAuthors: [], excerptTopics: [], editions: [] };
const exact = { count: 'exact' } as const;
type PublicClient = NonNullable<ReturnType<typeof createPublicSupabaseClient>>;

export const authorRows = (client: PublicClient, ids?: string[]) => readAll((from, to) => {
  const read = client.from('authors').select('id,name,slug,birth_year,death_year,lifespan_label', exact);
  return (ids ? read.in('id', ids) : read).order('name').order('id').range(from, to);
});
export const bookRows = (client: PublicClient, ids?: string[]) => readAll((from, to) => {
  const read = client.from('books').select('id,title,slug,work_type,publication_year,date_label', exact);
  return (ids ? read.in('id', ids) : read).order('title').order('id').range(from, to);
});
export const topicRows = (client: PublicClient, ids?: string[]) => readAll((from, to) => {
  const read = client.from('topics').select('id,name,slug,description', exact);
  return (ids ? read.in('id', ids) : read).order('name').order('id').range(from, to);
});

export async function listAuthors(context: APIContext, q: string, requested: number): Promise<Listing<{ author: AuthorFixture; count: number }>> {
  const found = await directory(context, 'authors', q, requested);
  if (!found) {
    const archive = await loadPublicArchive(context);
    const matches = archive.authors.filter((item) => includesTerms(item.name, q)).sort((a, b) => a.name.localeCompare(b.name));
    return slice(matches.map((author) => ({ author, count: archive.getExcerptsByAuthor(author.slug).length })), requested);
  }
  const { supabase, result } = found;
  const records = archiveFromRows({ ...noRows, authors: result.items.length ? await authorRows(supabase, result.items.map((item) => item.id)) : [] });
  return listing(result.total, result.page, result.items.flatMap((item) => {
    const author = records.getAuthorById(item.id);
    return author ? [{ author, count: item.count }] : [];
  }));
}

export async function listTopics(context: APIContext, q: string, requested: number): Promise<Listing<{ topic: TopicFixture; count: number }>> {
  const found = await directory(context, 'topics', q, requested);
  if (!found) {
    const archive = await loadPublicArchive(context);
    const matches = archive.topics.filter((item) => includesTerms(item.name, q));
    return slice(matches.map((topic) => ({ topic, count: archive.getExcerptsByTopic(topic.slug).length })), requested);
  }
  const { supabase, result } = found;
  const records = archiveFromRows({ ...noRows, topics: result.items.length ? await topicRows(supabase, result.items.map((item) => item.id)) : [] });
  return listing(result.total, result.page, result.items.flatMap((item) => {
    const topic = records.getTopicById(item.id);
    return topic ? [{ topic, count: item.count }] : [];
  }));
}

export interface BookEntry { book: BookFixture; authors: string[]; previews: ExcerptFixture[] }

export async function listBooks(context: APIContext, q: string, requested: number): Promise<Listing<BookEntry>> {
  const found = await directory(context, 'books', q, requested);
  if (!found) {
    const archive = await loadPublicArchive(context);
    const entries = archive.books.map((book) => ({ book, authors: archive.getBookAuthors(book).map((author) => author.name), previews: archive.getExcerptsByBook(book.slug).slice(0, 2) }));
    const matches = entries.filter((item) => includesTerms([item.book.title, ...item.authors].join(' '), q)).sort((a, b) => a.book.title.localeCompare(b.book.title));
    return slice(matches, requested);
  }
  const { supabase, result } = found;
  if (!result.items.length) return listing(result.total, result.page, []);
  const ids = result.items.map((item) => item.id);
  const [books, bookAuthors, passages] = await Promise.all([
    bookRows(supabase, ids),
    readAll((from, to) => supabase.from('book_authors').select('book_id,author_id,position', exact).in('book_id', ids).order('book_id').order('author_id').range(from, to)),
    loadExcerptSubset(context, result.items.flatMap((item) => item.previews)),
  ]);
  const authorIds = [...new Set(bookAuthors.map((row) => row.author_id))];
  const records = archiveFromRows({ ...noRows, books, bookAuthors, authors: authorIds.length ? await authorRows(supabase, authorIds) : [] });
  return listing(result.total, result.page, result.items.flatMap((item) => {
    const book = records.getBookById(item.id);
    return book ? [{
      book,
      authors: records.getBookAuthors(book).map((author) => author.name),
      previews: item.previews.flatMap((id) => passages.getExcerptById(id) ?? []),
    }] : [];
  }));
}

export interface FilterOption { slug: string; name: string }
export interface FilterOptions { authors: FilterOption[]; books: FilterOption[]; topics: FilterOption[] }

/** Public sources only; row-level security excludes the rest. */
export async function loadFilterOptions(context: APIContext): Promise<FilterOptions> {
  const supabase = createPublicSupabaseClient(context);
  const archive = supabase
    ? await Promise.all([authorRows(supabase), bookRows(supabase), topicRows(supabase)])
      .then(([authors, books, topics]) => archiveFromRows({ ...noRows, authors, books, topics }))
    : await loadPublicArchive(context);
  return {
    authors: archive.authors.map(({ slug: value, name }) => ({ slug: value, name })),
    books: archive.books.map(({ slug: value, title }) => ({ slug: value, name: title })),
    topics: archive.topics.map(({ slug: value, name }) => ({ slug: value, name })),
  };
}
