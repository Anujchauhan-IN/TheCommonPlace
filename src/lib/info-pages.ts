import type { APIContext } from 'astro';
import { z } from 'zod';
import { createPublicSupabaseClient } from '../server/supabase';
import { infoDescription, INFO_SLUGS, loadSiteSettings, type InfoSlug, type SiteSettings } from './site-settings';

/**
 * Informational pages: About, Editorial policy and Privacy, and any page an administrator adds. The functional
 * utilities (Search, My Commonplace, Random passage, Appearance) are code, never rows here, and their names are reserved.
 */
export interface UtilityPage { slug: string; title: string }

/** The pages every installation has, in their built-in order; also what is shown if the list cannot be read. */
export const BUILT_IN_PAGES: readonly UtilityPage[] = [
  { slug: 'about', title: 'About' },
  { slug: 'editorial-policy', title: 'Editorial policy' },
  { slug: 'privacy', title: 'Privacy' },
];
/** The addresses no page can take: the application's own routes and files, never the pages themselves. Kept equal to `private.reserved_page_slug` in the database (tested). */
export const RESERVED_PAGE_SLUGS: readonly string[] = [
  'search', 'saved', 'my-commonplace', 'random', 'appearance', 'create-image',
  'excerpts', 'authors', 'books', 'topics', 'admin', 'api',
  'sitemap', 'robots', 'index', 'home', 'login', 'logout', 'scripts', 'fonts', 'assets', 'static', 'favicon', '404', '500',
];

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isReservedPageSlug = (slug: string): boolean => RESERVED_PAGE_SLUGS.includes(slug);
/** A well-formed address; reserved names are checked separately so that fixed pages can still be read. */
export const isPageSlug = (slug: string): boolean => slug.length >= 2 && slug.length <= 60 && SLUG_PATTERN.test(slug);

export interface InfoPageRecord {
  slug: string;
  title: string;
  body: string;
  seoTitle: string | null;
  seoDescription: string | null;
}

export type InfoPageResult =
  | { status: 'ready'; page: InfoPageRecord }
  /** The database answered and the page is not public: it does not exist, or is unpublished or hidden. */
  | { status: 'missing' }
  /** No database, or it could not be read; the built-in text stands for the fixed pages. */
  | { status: 'unavailable' };

const clean = (value: string | null | undefined): string | null => value?.trim() || null;

/**
 * One page for this request. Row-level security lets the public read only pages that are published and not hidden,
 * so a missing row is the whole answer. The columns read here exist before and after the informational-pages migration.
 */
export async function loadInfoPage(context: APIContext, slug: string): Promise<InfoPageResult> {
  try {
    const client = createPublicSupabaseClient(context);
    if (!client) return { status: 'unavailable' };
    const found = await client.from('pages').select('slug,title,body,seo_title,seo_description').eq('slug', slug).maybeSingle();
    if (!found.error) {
      if (!found.data) return { status: 'missing' };
      return { status: 'ready', page: { slug, title: found.data.title.trim(), body: found.data.body.trim(), seoTitle: clean(found.data.seo_title), seoDescription: clean(found.data.seo_description) } };
    }
    return { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}

/** The public Utilities pages in order: published and not hidden, read once per request. */
export function loadUtilityPages(context: Pick<APIContext, 'request' | 'cookies' | 'locals'>): Promise<UtilityPage[]> {
  context.locals.utilityPages ??= readUtilityPages(context);
  return context.locals.utilityPages;
}

async function readUtilityPages(context: Pick<APIContext, 'request' | 'cookies' | 'locals'>): Promise<UtilityPage[]> {
  try {
    const client = createPublicSupabaseClient(context as APIContext);
    if (!client) return await builtInPages(context);
    const { data, error } = await client.from('pages').select('slug,title').order('position').order('title').order('id');
    if (error || !data) return await builtInPages(context);
    return data.map((row) => ({ slug: row.slug, title: row.title.trim() })).filter((page) => page.title);
  } catch {
    return await builtInPages(context);
  }
}

/** Before the migration, or when the list cannot be read: the three built-in pages, and Contact once an address is set. */
async function builtInPages(context: Pick<APIContext, 'request' | 'cookies' | 'locals'>): Promise<UtilityPage[]> {
  const settings = await loadSiteSettings(context as APIContext).catch(() => null);
  return settings?.contactEmail ? [...BUILT_IN_PAGES, { slug: 'contact', title: 'Contact' }] : [...BUILT_IN_PAGES];
}

/** The title of a built-in page, used only while its row cannot be read. */
export const builtInTitle = (slug: string): string => [...BUILT_IN_PAGES, { slug: 'contact', title: 'Contact' }].find((page) => page.slug === slug)?.title ?? slug;

/**
 * Whether a published page has anything to index. Visibility is the administrator's choice (published, hidden); this
 * only keeps a Contact page that has neither an address nor any text out of search results and the sitemap, so it
 * never claims a way to get in touch that does not exist.
 */
export const isIndexablePage = (slug: string, body: string, contactEmail: string | null): boolean =>
  slug !== 'contact' || Boolean(contactEmail) || body.trim().length > 0;

/** The heading of a page. The built-in About keeps "About <brand>" until its title is changed. */
export const pageHeading = (page: Pick<InfoPageRecord, 'slug' | 'title'>, brand: string): string =>
  page.slug === 'about' && page.title === 'About' ? `About ${brand}` : page.title;

/** The fields an administrator edits, checked on the server with the same limits as the database. */
const count = (limit: number, label: string) => z.string().refine((value) => Array.from(value).length <= limit, `${label} holds at most ${limit} characters.`);
export const pageFieldsSchema = z.object({
  title: count(200, 'The title').refine((value) => value.trim().length > 0, 'Enter a title.'),
  body: count(20000, 'The page text'),
  seo_title: count(200, 'The search title'),
  seo_description: count(500, 'The search description'),
});
export const slugProblem = (slug: string): string | null => {
  if (!isPageSlug(slug)) return 'The address must be 2 to 60 lowercase letters, digits and single hyphens, such as "reading-notes".';
  if (isReservedPageSlug(slug)) return 'That address is used by the website. Choose another.';
  return null;
};

/** The browser title and description of a page: the saved search title and description, else generated from its text. */
export function infoMeta(page: InfoPageRecord | null, slug: string, fallbackName: string, settings: SiteSettings): { title: string; description: string } {
  const body = page?.body ?? '';
  const name = page?.title || fallbackName;
  const generated = (INFO_SLUGS as readonly string[]).includes(slug) ? infoDescription(slug as InfoSlug, body, settings.brand) : body.replace(/\s+/g, ' ').slice(0, 160).trim() || settings.description;
  return { title: page?.seoTitle ?? `${name} — The Commonplace`, description: page?.seoDescription ?? generated };
}
