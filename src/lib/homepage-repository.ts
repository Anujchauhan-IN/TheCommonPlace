import type { APIContext } from 'astro';
import { z } from 'zod';
import { createPublicSupabaseClient } from '../server/supabase';
import { loadExcerptSubset, type PublicArchive } from './content-repository';
import type { PassageFixture } from './homepage-fixtures';
import { attributedAuthors, authorLine, isAttributedTo, type AuthorFixture, type BookFixture, type ExcerptFixture } from './public-content';

export interface HomepageSectionConfiguration {
  id: string;
  section_key: string;
  heading: string;
  position: number;
  item_count: number;
}

export interface HomepageSelection {
  section_id: string;
  position: number;
  excerpt_id: string | null;
  author_id: string | null;
  book_id: string | null;
  topic_id: string | null;
}

export type HomepageSection = { heading: string; passages: PassageFixture[] } & (
  | { key: 'featured' }
  | { key: 'long-reading' }
  | { key: 'author'; author: Pick<AuthorFixture, 'name' | 'slug'> }
  | { key: 'bookshelf'; book: Pick<BookFixture, 'title' | 'slug'> & { author: string } }
  | { key: 'recent'; hasMore: boolean; next?: string }
);

/** Only the sections that have something to show, in the saved order. */
export type HomepageContent = HomepageSection[];

export type HomepageLoadResult =
  | { status: 'ready'; source: 'fixtures' | 'database'; content: HomepageContent }
  | { status: 'empty'; source: 'database' }
  | { status: 'error'; source: 'database' };

/** Shown only in development without a database. Production builds drop it, and the fixtures with it. */
async function fixtureHomepage(): Promise<HomepageLoadResult> {
  if (import.meta.env.DEV) {
    const { authorSpotlight, bookshelf, featuredPassage, longReading, recentPassages } = await import('./homepage-fixtures');
    return { status: 'ready', source: 'fixtures', content: [
      { key: 'featured', heading: 'Featured passage', passages: [featuredPassage] },
      { key: 'long-reading', heading: 'A longer reading', passages: [longReading] },
      { key: 'author', heading: 'Author spotlight', author: authorSpotlight, passages: authorSpotlight.passages },
      { key: 'bookshelf', heading: 'From the bookshelf', book: { title: bookshelf.title, slug: bookshelf.slug, author: bookshelf.author }, passages: bookshelf.passages },
      { key: 'recent', heading: 'Recently added', passages: recentPassages, hasMore: true },
    ] };
  }
  return { status: 'error', source: 'database' };
}

function passageFrom(archive: PublicArchive, excerpt: ExcerptFixture): PassageFixture {
  const author = archive.getExcerptAuthor(excerpt);
  const book = archive.getExcerptBook(excerpt);
  return { slug: excerpt.slug, body: excerpt.body, author: authorLine(attributedAuthors(excerpt, author)), work: book.title };
}

/** The last passage already shown. Older ones are those after it, whatever is published meanwhile. */
export interface RecentCursor { publishedAt: string; id: string }
const cursorSchema = z.tuple([z.iso.datetime({ offset: true }), z.uuid()]);

export function parseRecentCursor(value: string): RecentCursor | null {
  const parsed = cursorSchema.safeParse(value.split('~'));
  return parsed.success ? { publishedAt: parsed.data[0], id: parsed.data[1] } : null;
}

const cursorAfter = (excerpt: ExcerptFixture | undefined): { next?: string } =>
  excerpt?.id && excerpt.publishedAt ? { next: `${excerpt.publishedAt}~${excerpt.id}` } : {};

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
/** The database's order: publication time, then identifier, both descending. */
const newestFirst = (a: ExcerptFixture, b: ExcerptFixture): number => b.publishedOrder - a.publishedOrder
  || compare(b.publishedAt ?? '', a.publishedAt ?? '') || compare(b.id ?? '', a.id ?? '') || a.slug.localeCompare(b.slug);

/** Sections show exactly what was chosen and is still public; nothing is filled in automatically. */
export function buildDatabaseHomepage(archive: PublicArchive, sections: HomepageSectionConfiguration[], selections: HomepageSelection[]): HomepageContent {
  const ordered = [...sections].sort((a, b) => a.position - b.position);
  const shown = new Set<string>();
  const built = new Map<string, HomepageSection>();
  const rows = (section: HomepageSectionConfiguration) => selections.filter((row) => row.section_id === section.id).sort((a, b) => a.position - b.position);
  const chosen = (section: HomepageSectionConfiguration, belongs: (excerpt: ExcerptFixture) => boolean = () => true) => rows(section)
    .flatMap((row) => row.excerpt_id ? [archive.getExcerptById(row.excerpt_id)] : [])
    .filter((excerpt): excerpt is ExcerptFixture => excerpt !== undefined && !shown.has(excerpt.slug) && belongs(excerpt));
  const show = (excerpts: ExcerptFixture[]) => excerpts.map((excerpt) => { shown.add(excerpt.slug); return passageFrom(archive, excerpt); });

  for (const section of ordered) {
    const key = section.section_key;
    const heading = section.heading;
    if (key === 'featured' || key === 'long-reading') {
      const passages = show(chosen(section));
      if (passages.length) built.set(key, { key, heading, passages });
    } else if (key === 'author') {
      const id = rows(section).find((row) => row.author_id)?.author_id;
      const author = id ? archive.getAuthorById(id) : undefined;
      if (!author) continue;
      const passages = show(chosen(section, (excerpt) => isAttributedTo(excerpt, author.slug)));
      if (passages.length) built.set(key, { key, heading, author, passages });
    } else if (key === 'bookshelf') {
      const id = rows(section).find((row) => row.book_id)?.book_id;
      const book = id ? archive.getBookById(id) : undefined;
      if (!book) continue;
      const passages = show(chosen(section, (excerpt) => excerpt.bookSlug === book.slug));
      const authors = archive.getBookAuthors(book).map((author) => author.name).join(', ') || 'Unknown author';
      if (passages.length) built.set(key, { key, heading, book: { title: book.title, slug: book.slug, author: authors }, passages });
    }
  }
  // Built last, so that it leaves out exactly what the visible placements already show.
  const recent = ordered.find((section) => section.section_key === 'recent');
  if (recent) {
    const remaining = archive.excerpts.filter((excerpt) => !shown.has(excerpt.slug)).sort(newestFirst);
    const passages = remaining.slice(0, recent.item_count).map((excerpt) => passageFrom(archive, excerpt));
    const hasMore = remaining.length > passages.length;
    if (passages.length) built.set('recent', { key: 'recent', heading: recent.heading, passages, hasMore, ...(hasMore ? cursorAfter(remaining[passages.length - 1]) : {}) });
  }
  return ordered.flatMap((section) => built.get(section.section_key) ?? []);
}

export function databaseHomepageResult(
  archive: PublicArchive,
  sections: HomepageSectionConfiguration[],
  selections: HomepageSelection[],
): HomepageLoadResult {
  if (archive.excerpts.length === 0) return { status: 'empty', source: 'database' };
  const content = buildDatabaseHomepage(archive, sections, selections);
  return { status: 'ready', source: 'database', content };
}

type PublicClient = NonNullable<ReturnType<typeof createPublicSupabaseClient>>;

async function loadConfiguration(supabase: PublicClient) {
  const [sections, selections] = await Promise.all([
    supabase.from('homepage_sections').select('id,section_key,heading,position,item_count').order('position'),
    supabase.from('homepage_selections').select('section_id,position,excerpt_id,author_id,book_id,topic_id').order('position'),
  ]);
  if (sections.error || selections.error) throw new Error('homepage_unavailable');
  return { sections: sections.data, selections: selections.data, chosen: selections.data.flatMap((row) => row.excerpt_id ?? []) };
}

/** The next batch of "recently added", leaving out what the visible placements show. */
export async function loadRecentBatch(context: APIContext, before: RecentCursor): Promise<HomepageLoadResult> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return import.meta.env.DEV ? { status: 'ready', source: 'fixtures', content: [] } : { status: 'error', source: 'database' };
  try {
    const { sections, selections, chosen } = await loadConfiguration(supabase);
    const recent = sections.find((section) => section.section_key === 'recent');
    if (!recent) return { status: 'ready', source: 'database', content: [] };
    const placed = await loadExcerptSubset(context, chosen);
    const shown = new Set(buildDatabaseHomepage(placed, sections.filter((section) => section !== recent), selections).flatMap((section) => section.passages.map((passage) => passage.slug)));
    const shownIds = placed.excerpts.flatMap((excerpt) => shown.has(excerpt.slug) && excerpt.id ? [excerpt.id] : []);
    const { publishedAt, id } = before;
    let older = supabase.from('excerpts').select('id').or(`publish_at.lt."${publishedAt}",and(publish_at.eq."${publishedAt}",id.lt.${id})`);
    if (shownIds.length) older = older.not('id', 'in', `(${shownIds.join(',')})`);
    const found = await older.order('publish_at', { ascending: false }).order('id', { ascending: false }).limit(recent.item_count + 1);
    if (found.error) return { status: 'error', source: 'database' };
    const archive = await loadExcerptSubset(context, found.data.slice(0, recent.item_count).map((row) => row.id));
    const hasMore = found.data.length > recent.item_count;
    const passages = archive.excerpts.map((excerpt) => passageFrom(archive, excerpt));
    const content: HomepageContent = passages.length
      ? [{ key: 'recent', heading: recent.heading, passages, hasMore, ...(hasMore ? cursorAfter(archive.excerpts.at(-1)) : {}) }]
      : [];
    return { status: 'ready', source: 'database', content };
  } catch {
    return { status: 'error', source: 'database' };
  }
}

export async function loadHomepageContent(context: APIContext): Promise<HomepageLoadResult> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return fixtureHomepage();

  try {
    const { sections, selections, chosen } = await loadConfiguration(supabase);
    // Enough of the newest to fill "recently added" after leaving out placed passages, and to know whether more remain.
    const wanted = (sections.find((section) => section.section_key === 'recent')?.item_count ?? 0) + chosen.length + 1;
    const newest = await supabase.from('excerpts').select('id').order('publish_at', { ascending: false }).order('id', { ascending: false }).limit(wanted);
    if (newest.error) return { status: 'error', source: 'database' };
    const archive = await loadExcerptSubset(context, [...new Set([...chosen, ...newest.data.map((row) => row.id)])]);
    return databaseHomepageResult(archive, sections, selections);
  } catch {
    return { status: 'error', source: 'database' };
  }
}
