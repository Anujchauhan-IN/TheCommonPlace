/** The sitemap lists exactly the canonical, indexable public pages. */
import type { APIContext } from 'astro';
import { createPublicSupabaseClient } from '../server/supabase';
import { readAll } from './content-repository';
import { PAGE_SIZE } from './discovery';
import { BUILT_IN_PAGES, isIndexablePage } from './info-pages';
import { publicEmail } from './site-settings';
import { pagePath, recordPath, type Section } from './seo';

/** The limit of one sitemap file. Beyond it the archive needs a sitemap index. */
export const SITEMAP_LIMIT = 50_000;

export interface SitemapRows {
  excerpts: { id: string; slug: string; author_id: string | null; book_id: string | null; publish_at: string | null; updated_at: string }[];
  authors: { id: string; slug: string }[];
  books: { id: string; slug: string }[];
  topics: { id: string; slug: string }[];
  bookAuthors: { book_id: string; author_id: string }[];
  excerptTopics: { excerpt_id: string; topic_id: string }[];
  /** The informational pages that are published and not hidden, as addresses without the leading slash. */
  pages: string[];
}

export interface SitemapEntry { path: string; lastModified?: string }

const pageCount = (total: number): number => Math.ceil(total / PAGE_SIZE);

/** The later of the last edit and the moment a scheduled passage became public. */
function lastModified(row: SitemapRows['excerpts'][number]): string | undefined {
  const latest = Math.max(Date.parse(row.updated_at) || 0, Date.parse(row.publish_at ?? '') || 0);
  return latest ? new Date(latest).toISOString() : undefined;
}

export function sitemapEntries(rows: SitemapRows): SitemapEntry[] {
  const authorsOfBook = new Map<string, string[]>();
  for (const row of rows.bookAuthors) authorsOfBook.set(row.book_id, [...(authorsOfBook.get(row.book_id) ?? []), row.author_id]);
  const counts = new Map<string, number>();
  const count = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  const visible = new Set(rows.excerpts.map((row) => row.id));
  for (const row of rows.excerpts) {
    // The same attribution as the author pages: an explicit author replaces the work's authors.
    for (const author of row.author_id ? [row.author_id] : authorsOfBook.get(row.book_id ?? '') ?? []) count(author);
    if (row.book_id) count(row.book_id);
  }
  for (const row of rows.excerptTopics) if (visible.has(row.excerpt_id)) count(row.topic_id);

  const entries: SitemapEntry[] = [];
  const listed = (path: string, total: number) => {
    for (let page = 1; page <= pageCount(total); page += 1) entries.push({ path: pagePath(path, page) });
  };
  if (rows.excerpts.length) entries.push({ path: '/' });
  listed('/excerpts', rows.excerpts.length);
  const sections: [Section, { id: string; slug: string }[]][] = [['authors', rows.authors], ['books', rows.books], ['topics', rows.topics]];
  for (const [section, records] of sections) {
    // A source without a passage of its own is a thin page and is not listed.
    const filled = records.filter((record) => counts.get(record.id));
    listed(`/${section}`, filled.length);
    for (const record of filled) for (let page = 1; page <= pageCount(counts.get(record.id) ?? 0); page += 1) entries.push({ path: recordPath(section, record.slug, page) });
  }
  for (const row of rows.excerpts) {
    const modified = lastModified(row);
    entries.push({ path: recordPath('excerpts', row.slug), ...(modified ? { lastModified: modified } : {}) });
  }
  // The image tool is not listed: it is a tool, not content, and is marked noindex.
  for (const slug of rows.pages) entries.push({ path: `/${slug}` });
  return entries;
}

const XML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
export const escapeXml = (value: string): string => value.replace(/[&<>"']/g, (character) => XML[character] ?? character);

export function sitemapXml(origin: string, entries: SitemapEntry[]): string {
  if (entries.length > SITEMAP_LIMIT) throw new Error(`The sitemap holds ${entries.length} addresses, over the ${SITEMAP_LIMIT} limit.`);
  const urls = entries.map((entry) => `<url><loc>${escapeXml(origin + entry.path)}</loc>${entry.lastModified ? `<lastmod>${entry.lastModified}</lastmod>` : ''}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

const exact = { count: 'exact' } as const;

/**
 * Reads through the anonymous client only, so row-level security excludes drafts, scheduled,
 * unpublished and recycled content. Any failure throws: a partial sitemap is never produced.
 */
export async function loadSitemapRows(context: APIContext): Promise<SitemapRows> {
  const client = createPublicSupabaseClient(context);
  if (!client) throw new Error('Public content query failed: not configured');
  const [excerpts, authors, books, topics, bookAuthors, excerptTopics, settings, pages] = await Promise.all([
    readAll((from, to) => client.from('excerpts').select('id,slug,author_id,book_id,publish_at,updated_at', exact).order('id').range(from, to)),
    readAll((from, to) => client.from('authors').select('id,slug', exact).order('id').range(from, to)),
    readAll((from, to) => client.from('books').select('id,slug', exact).order('id').range(from, to)),
    readAll((from, to) => client.from('topics').select('id,slug', exact).order('id').range(from, to)),
    readAll((from, to) => client.from('book_authors').select('book_id,author_id', exact).order('book_id').order('author_id').range(from, to)),
    readAll((from, to) => client.from('excerpt_topics').select('excerpt_id,topic_id', exact).order('excerpt_id').order('topic_id').range(from, to)),
    client.from('site_settings').select('contact_email').eq('id', 1).maybeSingle(),
    client.from('pages').select('slug,body').order('position').order('title').order('id'),
  ]);
  if (settings.error) throw new Error('Public content query failed');
  const contactEmail = publicEmail(settings.data?.contact_email);
  // Before the informational-pages migration the order column does not exist: the three built-in pages are listed.
  if (pages.error && pages.error.code !== '42703') throw new Error('Public content query failed');
  return {
    excerpts: excerpts.map((row) => ({ ...row, slug: String(row.slug) })),
    authors: authors.map((row) => ({ id: row.id, slug: String(row.slug) })),
    books: books.map((row) => ({ id: row.id, slug: String(row.slug) })),
    topics: topics.map((row) => ({ id: row.id, slug: String(row.slug) })),
    bookAuthors, excerptTopics,
    pages: pages.error ? BUILT_IN_PAGES.map((page) => page.slug) : (pages.data ?? []).filter((row) => isIndexablePage(String(row.slug), row.body, contactEmail)).map((row) => String(row.slug)),
  };
}
