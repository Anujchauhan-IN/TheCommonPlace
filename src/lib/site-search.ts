/** The parts of the site-wide search besides excerpts: authors, books, topics and the information pages. */
import type { APIContext } from 'astro';
import { createPublicSupabaseClient } from '../server/supabase';
import { loadPublicArchive, readAll } from './content-repository';
import { summary } from './seo';
import { pageHeading } from './info-pages';
import { infoPage, INFO_SLUGS, loadSiteSettings, type InfoSlug } from './site-settings';

export const GROUP_LIMIT = 20;
const MAX_TERMS = 8;
/** The most books of matching authors added to a book query, so that its address stays a reasonable length. */
const MAX_AUTHOR_BOOKS = 200;
/** Without a database (development fixtures) the built-in pages are searched. */
const FIXTURE_PAGES = ['about', 'editorial-policy', 'privacy'] as const satisfies readonly InfoSlug[];

export interface SiteResult { href: string; title: string; detail?: string | undefined }
export interface SiteGroup { total: number; items: SiteResult[] }
export interface SiteResults { authors: SiteGroup; books: SiteGroup; topics: SiteGroup; pages: SiteGroup }

/**
 * Lower-case words and quoted phrases, all of which must be found. Null when the query uses the excerpt operators
 * `OR` or `-`, which these simple matches do not implement. `*` separates words: the Data API reads it as a wildcard.
 */
export function searchTerms(q: string): string[] | null {
  const terms: string[] = [];
  for (const [, phrase, word] of q.toLocaleLowerCase().replaceAll('*', ' ').matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    if (word === 'or' || (word !== undefined && word.length > 1 && word.startsWith('-'))) return null;
    const term = (phrase ?? word ?? '').replace(/\s+/g, ' ').trim();
    if (term && !terms.includes(term)) terms.push(term);
  }
  return terms.slice(0, MAX_TERMS);
}

/** An `ilike` value for a Data API `or` list: the text is literal for LIKE and quoted for the list syntax. */
export const containsValue = (term: string): string => `"%${term.replace(/[\\%_]/g, '\\$&').replace(/[\\"]/g, '\\$&')}%"`;
const anyColumn = (columns: string[], term: string): string => columns.map((column) => `${column}.ilike.${containsValue(term)}`).join(',');

const has = (text: string | null | undefined, term: string): boolean => (text ?? '').toLocaleLowerCase().includes(term);

/** The words around the first match, or the opening when no term is in this text. */
export function excerptAround(text: string | null | undefined, terms: string[]): string | undefined {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!line) return undefined;
  const lower = line.toLocaleLowerCase();
  const found = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0);
  const at = found.length ? Math.min(...found) : 0;
  if (at <= 60) return summary(line);
  const start = line.indexOf(' ', at - 60) + 1;
  return `…${summary(line.slice(start > 0 && start <= at ? start : at))}`;
}

/** The matched part of a longer text is shown only when the heading does not already explain the match. */
const explain = (heading: string, text: string | null | undefined, terms: string[]): string | undefined =>
  terms.every((term) => has(heading, term)) ? undefined : excerptAround(text, terms);
const joined = (...parts: (string | undefined)[]): string | undefined => parts.filter(Boolean).join(' · ') || undefined;
const group = (items: SiteResult[], total = items.length): SiteGroup => ({ total, items: items.slice(0, GROUP_LIMIT) });

type Client = NonNullable<ReturnType<typeof createPublicSupabaseClient>>;
const exact = { count: 'exact' } as const;
const failure = (error: { message: string }) => new Error(`Site search failed: ${error.message}`);

async function searchAuthors(client: Client, terms: string[]): Promise<SiteGroup> {
  let query = client.from('authors').select('name,slug,biography', exact);
  for (const term of terms) query = query.or(anyColumn(['name', 'biography'], term));
  const { data, error, count } = await query.order('name').order('id').limit(GROUP_LIMIT);
  if (error) throw failure(error);
  return group(data.map((row) => ({ href: `/authors/${String(row.slug)}`, title: row.name, detail: explain(row.name, row.biography, terms) })), count ?? data.length);
}

async function searchBooks(client: Client, terms: string[]): Promise<SiteGroup> {
  // One request finds the works of every author whose name holds any of the words.
  const writers = await readAll((from, to) => client.from('authors').select('name,book_authors(book_id)', exact)
    .or(terms.map((term) => anyColumn(['name'], term)).join(',')).order('name').order('id').range(from, to));
  let query = client.from('books').select('title,slug,description,book_authors(position,authors(name))', exact);
  for (const term of terms) {
    const ids = [...new Set(writers.filter((author) => has(author.name, term)).flatMap((author) => author.book_authors.map((row) => row.book_id)))].slice(0, MAX_AUTHOR_BOOKS);
    query = query.or([anyColumn(['title', 'original_title', 'description'], term), ...(ids.length ? [`id.in.(${ids.join(',')})`] : [])].join(','));
  }
  const { data, error, count } = await query.order('title').order('id').limit(GROUP_LIMIT);
  if (error) throw failure(error);
  return group(data.map((row) => {
    const names = [...row.book_authors].sort((a, b) => a.position - b.position).flatMap((link) => link.authors?.name ?? []).join(', ');
    return { href: `/books/${String(row.slug)}`, title: row.title, detail: joined(names, explain(`${row.title} ${names}`, row.description, terms)) };
  }), count ?? data.length);
}

async function searchTopics(client: Client, terms: string[]): Promise<SiteGroup> {
  let query = client.from('topics').select('name,slug,description', exact);
  for (const term of terms) query = query.or(anyColumn(['name', 'description'], term));
  const { data, error, count } = await query.order('name').order('id').limit(GROUP_LIMIT);
  if (error) throw failure(error);
  return group(data.map((row) => ({ href: `/topics/${String(row.slug)}`, title: row.name, detail: excerptAround(row.description, terms) })), count ?? data.length);
}

/**
 * The pages in the administrator's order. The `position` column exists only after the informational-pages migration, so
 * before it (error 42703, undefined column) the same pages are read in title order: search works on either schema.
 */
async function readPages(client: Client) {
  const ordered = await client.from('pages').select('slug,title,body').order('position').order('title');
  if (ordered.error?.code !== '42703') return ordered;
  return client.from('pages').select('slug,title,body').order('title');
}

/**
 * Matches what each page shows: the saved text, or the built-in text while it is blank. The rows are the pages the
 * database lets the public read, so unpublished, hidden and deleted pages are never found.
 */
async function searchPages(context: APIContext, client: Client | null, terms: string[]): Promise<SiteGroup> {
  const settings = await loadSiteSettings(context);
  const saved = client ? await readPages(client) : null;
  if (saved?.error) throw failure(saved.error);
  const rows: { slug: string; title: string; body: string }[] = saved
    ? saved.data.map((row) => ({ slug: String(row.slug), title: String((row as { title?: string }).title ?? '').trim(), body: row.body.trim() }))
    : FIXTURE_PAGES.map((slug) => ({ slug, title: '', body: '' }));
  return group(rows.flatMap(({ slug, title, body: saved }) => {
    const built = (INFO_SLUGS as readonly string[]).includes(slug) ? infoPage(slug as InfoSlug, settings.brand, Boolean(settings.contactEmail)) : null;
    const heading = title ? pageHeading({ slug, title }, settings.brand) : built?.heading ?? slug;
    const body = saved || built?.builtIn.join(' ') || '';
    return terms.every((term) => has(heading, term) || has(body.replace(/\s+/g, ' '), term))
      ? [{ href: `/${slug}`, title: heading, detail: excerptAround(body, terms) }] : [];
  }));
}

/** Development without a database: the same matching over the fixtures. */
async function searchFixtureSources(context: APIContext, terms: string[]): Promise<Omit<SiteResults, 'pages'>> {
  const archive = await loadPublicArchive(context);
  const all = (text: string) => terms.every((term) => has(text, term));
  return {
    authors: group(archive.authors.filter((item) => all(item.name)).map((item) => ({ href: `/authors/${item.slug}`, title: item.name }))),
    books: group(archive.books.flatMap((item) => {
      const names = archive.getBookAuthors(item).map((author) => author.name).join(', ');
      return all(`${item.title}\n${names}`) ? [{ href: `/books/${item.slug}`, title: item.title, detail: names || undefined }] : [];
    })),
    topics: group(archive.topics.filter((item) => all(`${item.name}\n${item.description}`)).map((item) => ({ href: `/topics/${item.slug}`, title: item.name, detail: excerptAround(item.description, terms) }))),
  };
}

/** Everything is read with the anonymous client, so row-level security decides what is public. */
export async function searchSite(context: APIContext, terms: string[]): Promise<SiteResults> {
  if (!terms.length) return { authors: group([]), books: group([]), topics: group([]), pages: group([]) };
  const client = createPublicSupabaseClient(context);
  const [sources, pages] = await Promise.all([
    client
      ? Promise.all([searchAuthors(client, terms), searchBooks(client, terms), searchTopics(client, terms)]).then(([authors, books, topics]) => ({ authors, books, topics }))
      : searchFixtureSources(context, terms),
    searchPages(context, client, terms),
  ]);
  return { ...sources, pages };
}
