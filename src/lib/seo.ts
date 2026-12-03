/** Automatic search and sharing metadata, generated from public content only. */

/** Hosts that are local or temporary, and so never the website's permanent address. */
const TEMPORARY_HOST = /(^|\.)(localhost|local|internal|test|invalid|workers\.dev|pages\.dev|trycloudflare\.com|ngrok\.io|ngrok\.app|ngrok-free\.app|loca\.lt)$/;
const IP_ADDRESS = /^(\d{1,3}(\.\d{1,3}){3}|\[.*\])$/;

/**
 * The origin used in canonical, sitemap and sharing addresses. Development may use the request's own
 * origin. Production uses SITE_URL only, and returns null when it is missing, local or temporary.
 */
export function siteOrigin(configured: string | undefined, requestUrl: URL, development: boolean): string | null {
  const parsed = URL.parse(configured?.trim() ?? '');
  const url = parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed : null;
  if (development) return url?.origin ?? requestUrl.origin;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
  const host = url.hostname.replace(/\.$/, '');
  return host.includes('.') && !IP_ADDRESS.test(host) && !TEMPORARY_HOST.test(host) ? url.origin : null;
}

let reported = false;

/** The origin for this request. A production misconfiguration is logged, never papered over. */
export function configuredOrigin(requestUrl: URL): string | null {
  const origin = siteOrigin(import.meta.env.SITE_URL, requestUrl, import.meta.env.DEV);
  if (!origin && !reported) {
    reported = true;
    console.error('[configuration] SITE_URL must be the permanent HTTPS origin. Canonical, sitemap and sharing addresses are omitted.');
  }
  return origin;
}

export type Section = 'excerpts' | 'authors' | 'books' | 'topics';

/** The one address of a listing or detail page: no trailing slash, and no page number on page 1. */
export function pagePath(path: string, page = 1): string {
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return page > 1 ? `${clean}?page=${page}` : clean;
}

export const recordPath = (section: Section, slug: string, page = 1): string => pagePath(`/${section}/${encodeURIComponent(slug)}`, page);

export const pageTitle = (name: string, brand: string, page = 1): string => `${name}${page > 1 ? ` — Page ${page}` : ''} — ${brand}`;

/** One line of plain text, cut at a word boundary and counted in code points. */
export function summary(text: string, limit = 160): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const points = [...line];
  if (points.length <= limit) return line;
  const cut = points.slice(0, limit - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > limit / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:—–-]+$/, '')}…`;
}

/** JSON that cannot close its script element or open a comment, whatever the content holds. */
export const serializeJsonLd = (data: unknown): string =>
  JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));

export type JsonLd = Record<string, unknown>;

/** Drops unknown values, so structured data never states something empty or made up. */
function known(node: JsonLd): JsonLd {
  return Object.fromEntries(Object.entries(node).filter(([, value]) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length)));
}

const schema = (node: JsonLd): JsonLd => ({ '@context': 'https://schema.org', ...known(node) });

export interface Named { name: string; slug?: string | undefined }

const absolute = (origin: string | null, section: Section, slug: string | undefined): string | undefined =>
  origin && slug ? origin + recordPath(section, slug) : undefined;

/** Only authors with a public record: "Unknown author" is a label, not a person. */
const people = (origin: string | null, authors: Named[]): JsonLd[] =>
  authors.filter((author) => author.slug).map((author) => known({ '@type': 'Person', name: author.name, url: absolute(origin, 'authors', author.slug) }));

const workType = (type: string | undefined): string => type === 'book' || type === 'collection' ? 'Book' : 'CreativeWork';

export function quotationData(origin: string, input: {
  slug: string; title?: string | undefined; body: string; authors: Named[]; translator?: string | undefined;
  work?: { title: string; slug?: string | undefined; type?: string | undefined } | undefined;
}): JsonLd {
  const { work, translator } = input;
  return schema({
    '@type': 'Quotation',
    url: origin + recordPath('excerpts', input.slug),
    name: input.title,
    text: input.body,
    creator: people(origin, input.authors),
    translator: translator ? { '@type': 'Person', name: translator } : undefined,
    isPartOf: work ? known({ '@type': workType(work.type), name: work.title, url: absolute(origin, 'books', work.slug) }) : undefined,
  });
}

export function authorData(origin: string, author: { slug: string; name: string; biography?: string | undefined; birthYear?: number | undefined; deathYear?: number | undefined }): JsonLd {
  const url = origin + recordPath('authors', author.slug);
  // BCE years have no unambiguous short form here, so they are left to the visible page.
  const year = (value: number | undefined) => value !== undefined && value > 0 ? String(value).padStart(4, '0') : undefined;
  return schema({
    '@type': 'ProfilePage',
    url,
    mainEntity: known({ '@type': 'Person', name: author.name, url, description: author.biography ? summary(author.biography, 500) : undefined, birthDate: year(author.birthYear), deathDate: year(author.deathYear) }),
  });
}

export function bookData(origin: string, book: { slug: string; title: string; type: string; authors: Named[]; originalTitle?: string | undefined; description?: string | undefined; year?: number | undefined }): JsonLd {
  return schema({
    '@type': workType(book.type),
    url: origin + recordPath('books', book.slug),
    name: book.title,
    alternateName: book.originalTitle,
    author: people(origin, book.authors),
    description: book.description ? summary(book.description, 500) : undefined,
    datePublished: book.year !== undefined && book.year > 0 ? String(book.year).padStart(4, '0') : undefined,
  });
}

export function breadcrumbData(origin: string, current: string, items: { label: string; href?: string }[]): JsonLd {
  return schema({
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({ '@type': 'ListItem', position: index + 1, name: item.label, item: origin + (index === items.length - 1 ? current : item.href ?? current) })),
  });
}
