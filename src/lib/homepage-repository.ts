import type { APIContext } from 'astro';
import type { Database } from '../../database.types';
import { createPublicSupabaseClient } from '../server/supabase';
import { loadPublicArchive, type PublicArchive } from './content-repository';
import {
  authorSpotlight,
  bookshelf,
  featuredPassage,
  longReading,
  recentPassages,
  subject,
  type PassageFixture,
} from './homepage-fixtures';
import type { AuthorFixture, BookFixture, ExcerptFixture, TopicFixture } from './public-fixtures';

type HomepageMode = Database['public']['Enums']['homepage_mode'];
type RotationInterval = Database['public']['Enums']['rotation_interval'];
type LayoutVariant = Database['public']['Enums']['layout_variant'];

export interface HomepageSectionConfiguration {
  id: string;
  section_key: string;
  heading: string;
  position: number;
  mode: HomepageMode;
  rotation: RotationInterval;
  item_count: number;
  layout_variant: LayoutVariant;
}

export interface HomepageSelection {
  section_id: string;
  position: number;
  excerpt_id: string | null;
  author_id: string | null;
  book_id: string | null;
  topic_id: string | null;
}

interface ConfiguredSection {
  heading: string;
  layout: LayoutVariant;
}

export interface HomepageContent {
  featured?: ConfiguredSection & { passage: PassageFixture };
  longReading?: ConfiguredSection & { passage: PassageFixture };
  subject?: ConfiguredSection & { topic: Pick<TopicFixture, 'name' | 'slug'>; passages: PassageFixture[] };
  author?: ConfiguredSection & { author: Pick<AuthorFixture, 'name' | 'slug' | 'lifespan'>; passages: PassageFixture[] };
  bookshelf?: ConfiguredSection & { book: Pick<BookFixture, 'title' | 'slug'> & { author: string }; passages: PassageFixture[] };
  recent?: ConfiguredSection & { passages: PassageFixture[]; hasMore: boolean };
}

export type HomepageLoadResult =
  | { status: 'ready'; source: 'fixtures' | 'database'; content: HomepageContent }
  | { status: 'empty'; source: 'database' }
  | { status: 'error'; source: 'database' };

const fixtureContent: HomepageContent = {
  featured: { heading: 'Featured passage', layout: 'standard', passage: featuredPassage },
  longReading: { heading: 'A longer reading', layout: 'standard', passage: longReading },
  subject: { heading: 'On a subject', layout: 'standard', topic: { name: subject.name, slug: subject.slug }, passages: subject.passages },
  author: { heading: 'Author spotlight', layout: 'standard', author: authorSpotlight, passages: authorSpotlight.passages },
  bookshelf: { heading: 'From the bookshelf', layout: 'standard', book: { title: bookshelf.title, slug: bookshelf.slug, author: bookshelf.author }, passages: bookshelf.passages },
  recent: { heading: 'Recently added', layout: 'standard', passages: recentPassages, hasMore: true },
};

function passageFrom(archive: PublicArchive, excerpt: ExcerptFixture): PassageFixture {
  const author = archive.getExcerptAuthor(excerpt);
  const book = archive.getExcerptBook(excerpt);
  return {
    slug: excerpt.slug,
    body: excerpt.body,
    author: author.name,
    work: book.title,
    ...(excerpt.title ? { title: excerpt.title } : {}),
    ...(excerpt.context ? { context: excerpt.context } : {}),
  };
}

function latest(excerpts: ExcerptFixture[]): ExcerptFixture[] {
  return [...excerpts].sort((a, b) => b.publishedOrder - a.publishedOrder || a.slug.localeCompare(b.slug));
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function rotationBucket(interval: RotationInterval, now: Date): string {
  if (interval === 'daily') return now.toISOString().slice(0, 10);
  return String(Math.floor(now.getTime() / (7 * 24 * 60 * 60 * 1000)));
}

function orderCandidates(section: HomepageSectionConfiguration, excerpts: ExcerptFixture[], now: Date): ExcerptFixture[] {
  const ordered = latest(excerpts);
  if (section.mode !== 'automatic') return ordered;
  const bucket = rotationBucket(section.rotation, now);
  return [...ordered].sort((a, b) => stableHash(`${section.id}:${bucket}:${a.id ?? a.slug}`) - stableHash(`${section.id}:${bucket}:${b.id ?? b.slug}`));
}

function selectionRows(section: HomepageSectionConfiguration, selections: HomepageSelection[]): HomepageSelection[] {
  return selections.filter((selection) => selection.section_id === section.id).sort((a, b) => a.position - b.position);
}

function choosePassages(
  archive: PublicArchive,
  section: HomepageSectionConfiguration,
  selections: HomepageSelection[],
  candidates: ExcerptFixture[],
  used: Set<string>,
  now: Date,
  preference?: (excerpt: ExcerptFixture) => boolean,
): ExcerptFixture[] {
  const candidateSlugs = new Set(candidates.map((candidate) => candidate.slug));
  const selected = section.mode === 'manual'
    ? selectionRows(section, selections)
      .flatMap((selection) => selection.excerpt_id ? [archive.getExcerptById(selection.excerpt_id)] : [])
      .filter((excerpt): excerpt is ExcerptFixture => excerpt !== undefined)
      .filter((excerpt) => candidateSlugs.has(excerpt.slug))
    : [];
  let ordered = selected.length > 0 ? selected : orderCandidates(section, candidates, now);
  if (preference && selected.length === 0) {
    ordered = [...ordered].sort((a, b) => Number(preference(b)) - Number(preference(a)) || b.publishedOrder - a.publishedOrder);
  }
  const unique = ordered.filter((excerpt) => !used.has(excerpt.slug));
  const repeated = ordered.filter((excerpt) => used.has(excerpt.slug));
  const chosen = [...unique, ...repeated].slice(0, section.item_count);
  for (const excerpt of chosen) used.add(excerpt.slug);
  return chosen;
}

function entityLatestOrder(excerpts: ExcerptFixture[]): number {
  return excerpts.reduce((highest, excerpt) => Math.max(highest, excerpt.publishedOrder), Number.NEGATIVE_INFINITY);
}

function chooseEntity<T extends { id?: string; slug: string }>(
  section: HomepageSectionConfiguration,
  selections: HomepageSelection[],
  entities: T[],
  getSelectedId: (selection: HomepageSelection) => string | null,
  getExcerpts: (entity: T) => ExcerptFixture[],
  now: Date,
): T | undefined {
  const eligible = entities.filter((entity) => getExcerpts(entity).length > 0);
  if (section.mode === 'manual') {
    const selectedId = selectionRows(section, selections).map(getSelectedId).find((id): id is string => Boolean(id));
    const selected = selectedId ? eligible.find((entity) => entity.id === selectedId) : undefined;
    if (selected) return selected;
  }
  if (section.mode === 'automatic') {
    const bucket = rotationBucket(section.rotation, now);
    return [...eligible].sort((a, b) => stableHash(`${section.id}:${bucket}:${a.id ?? a.slug}`) - stableHash(`${section.id}:${bucket}:${b.id ?? b.slug}`))[0];
  }
  return [...eligible].sort((a, b) => entityLatestOrder(getExcerpts(b)) - entityLatestOrder(getExcerpts(a)) || a.slug.localeCompare(b.slug))[0];
}

export function buildDatabaseHomepage(
  archive: PublicArchive,
  sections: HomepageSectionConfiguration[],
  selections: HomepageSelection[],
  now = new Date(),
): HomepageContent {
  const content: HomepageContent = {};
  const used = new Set<string>();
  const orderedSections = [...sections].sort((a, b) => a.position - b.position);

  for (const section of orderedSections) {
    const common = { heading: section.heading, layout: section.layout_variant };
    if (section.section_key === 'featured') {
      const [excerpt] = choosePassages(archive, section, selections, archive.excerpts, used, now, (candidate) => candidate.body.length <= 1000);
      if (excerpt) content.featured = { ...common, passage: passageFrom(archive, excerpt) };
    } else if (section.section_key === 'long-reading') {
      const [excerpt] = choosePassages(archive, section, selections, archive.excerpts, used, now, (candidate) => candidate.body.length >= 1000);
      if (excerpt) content.longReading = { ...common, passage: passageFrom(archive, excerpt) };
    } else if (section.section_key === 'subject') {
      const topic = chooseEntity(section, selections, archive.topics, (selection) => selection.topic_id, (candidate) => archive.getExcerptsByTopic(candidate.slug), now);
      if (topic) {
        const candidates = archive.getExcerptsByTopic(topic.slug);
        const passages = choosePassages(archive, section, selections, candidates, used, now).filter((excerpt) => excerpt.topicSlugs.includes(topic.slug));
        if (passages.length > 0) content.subject = { ...common, topic, passages: passages.map((excerpt) => passageFrom(archive, excerpt)) };
      }
    } else if (section.section_key === 'author') {
      const author = chooseEntity(section, selections, archive.authors, (selection) => selection.author_id, (candidate) => archive.getExcerptsByAuthor(candidate.slug), now);
      if (author) {
        const candidates = archive.getExcerptsByAuthor(author.slug);
        const passages = choosePassages(archive, section, selections, candidates, used, now).filter((excerpt) => excerpt.authorSlug === author.slug);
        if (passages.length > 0) content.author = { ...common, author, passages: passages.map((excerpt) => passageFrom(archive, excerpt)) };
      }
    } else if (section.section_key === 'bookshelf') {
      const book = chooseEntity(section, selections, archive.books, (selection) => selection.book_id, (candidate) => archive.getExcerptsByBook(candidate.slug), now);
      if (book) {
        const candidates = archive.getExcerptsByBook(book.slug);
        const passages = choosePassages(archive, section, selections, candidates, used, now).filter((excerpt) => excerpt.bookSlug === book.slug);
        const authors = archive.getBookAuthors(book).map((author) => author.name);
        if (passages.length > 0) content.bookshelf = { ...common, book: { title: book.title, slug: book.slug, author: authors.join(', ') || 'Unknown author' }, passages: passages.map((excerpt) => passageFrom(archive, excerpt)) };
      }
    } else if (section.section_key === 'recent') {
      const recentSection = { ...section, mode: 'latest' as const };
      const passages = choosePassages(archive, recentSection, [], archive.excerpts, used, now);
      if (passages.length > 0) content.recent = { ...common, passages: passages.map((excerpt) => passageFrom(archive, excerpt)), hasMore: archive.excerpts.length > passages.length };
    }
  }
  return content;
}

export function databaseHomepageResult(
  archive: PublicArchive,
  sections: HomepageSectionConfiguration[],
  selections: HomepageSelection[],
  now = new Date(),
): HomepageLoadResult {
  if (archive.excerpts.length === 0) return { status: 'empty', source: 'database' };
  const content = buildDatabaseHomepage(archive, sections, selections, now);
  return Object.keys(content).length > 0
    ? { status: 'ready', source: 'database', content }
    : { status: 'empty', source: 'database' };
}

export async function loadHomepageContent(context: APIContext): Promise<HomepageLoadResult> {
  const supabase = createPublicSupabaseClient(context);
  if (!supabase) return { status: 'ready', source: 'fixtures', content: fixtureContent };

  try {
    const [archive, sectionsResult, selectionsResult] = await Promise.all([
      loadPublicArchive(context),
      supabase.from('homepage_sections').select('id,section_key,heading,position,mode,rotation,item_count,layout_variant').order('position'),
      supabase.from('homepage_selections').select('section_id,position,excerpt_id,author_id,book_id,topic_id').order('position'),
    ]);
    if (sectionsResult.error || selectionsResult.error) return { status: 'error', source: 'database' };
    return databaseHomepageResult(archive, sectionsResult.data ?? [], selectionsResult.data ?? []);
  } catch {
    return { status: 'error', source: 'database' };
  }
}
