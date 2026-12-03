import type { APIContext } from 'astro';
import { createPublicSupabaseClient } from '../server/supabase';
import { loadPublicArchive, type PublicArchive } from './content-repository';
import {
  authorSpotlight,
  bookshelf,
  featuredPassage,
  longReading,
  recentPassages,
  type PassageFixture,
} from './homepage-fixtures';
import type { AuthorFixture, BookFixture, ExcerptFixture } from './public-fixtures';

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
  | { key: 'recent'; hasMore: boolean }
);

/** Only the sections that have something to show, in the saved order. */
export type HomepageContent = HomepageSection[];

export type HomepageLoadResult =
  | { status: 'ready'; source: 'fixtures' | 'database'; content: HomepageContent }
  | { status: 'empty'; source: 'database' }
  | { status: 'error'; source: 'database' };

const fixtureContent: HomepageContent = [
  { key: 'featured', heading: 'Featured passage', passages: [featuredPassage] },
  { key: 'long-reading', heading: 'A longer reading', passages: [longReading] },
  { key: 'author', heading: 'Author spotlight', author: authorSpotlight, passages: authorSpotlight.passages },
  { key: 'bookshelf', heading: 'From the bookshelf', book: { title: bookshelf.title, slug: bookshelf.slug, author: bookshelf.author }, passages: bookshelf.passages },
  { key: 'recent', heading: 'Recently added', passages: recentPassages, hasMore: true },
];

function passageFrom(archive: PublicArchive, excerpt: ExcerptFixture): PassageFixture {
  const author = archive.getExcerptAuthor(excerpt);
  const book = archive.getExcerptBook(excerpt);
  return { slug: excerpt.slug, body: excerpt.body, author: author.name, work: book.title };
}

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
      const passages = show(chosen(section, (excerpt) => excerpt.authorSlug === author.slug));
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
    const remaining = archive.excerpts.filter((excerpt) => !shown.has(excerpt.slug)).sort((a, b) => b.publishedOrder - a.publishedOrder || a.slug.localeCompare(b.slug));
    const passages = remaining.slice(0, recent.item_count).map((excerpt) => passageFrom(archive, excerpt));
    if (passages.length) built.set('recent', { key: 'recent', heading: recent.heading, passages, hasMore: remaining.length > passages.length });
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

export async function loadHomepageContent(context: APIContext): Promise<HomepageLoadResult> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return { status: 'ready', source: 'fixtures', content: fixtureContent };

  try {
    const [archive, sectionsResult, selectionsResult] = await Promise.all([
      loadPublicArchive(context),
      supabase.from('homepage_sections').select('id,section_key,heading,position,item_count').order('position'),
      supabase.from('homepage_selections').select('section_id,position,excerpt_id,author_id,book_id,topic_id').order('position'),
    ]);
    if (sectionsResult.error || selectionsResult.error) return { status: 'error', source: 'database' };
    return databaseHomepageResult(archive, sectionsResult.data ?? [], selectionsResult.data ?? []);
  } catch {
    return { status: 'error', source: 'database' };
  }
}
