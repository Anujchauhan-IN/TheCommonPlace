/** Shapes of public content and the attribution rules. Holds no content. */
export interface AuthorFixture {
  id?: string;
  slug: string;
  name: string;
  lifespan?: string;
}

export interface BookFixture {
  id?: string;
  slug: string;
  title: string;
  authorSlugs: string[];
  workType: 'book' | 'essay' | 'letter' | 'speech' | 'poem' | 'article' | 'collection' | 'other' | 'play';
  publicationLabel?: string;
}

export interface ExcerptFixture {
  id?: string;
  slug: string;
  title?: string;
  body: string;
  authorSlug: string;
  authorSlugs?: string[];
  /** Every attributed author, in the work's order. */
  authors?: Attribution[];
  authorName?: string;
  bookSlug: string;
  bookTitle?: string;
  sourceTitle?: string;
  pageReference?: string;
  sourceUrl?: string;
  topicSlugs: string[];
  chapter?: string;
  edition?: string;
  translator?: string;
  context?: string;
  publishedOrder: number;
  /** The stored publication time, kept at full precision for paging. */
  publishedAt?: string;
}

export interface Attribution { slug: string; name: string }

/** Recorded authors only: an unnamed fallback is no attribution at all. */
export const attributedAuthors = (excerpt: ExcerptFixture, fallback: Attribution): Attribution[] => (excerpt.authors?.length ? excerpt.authors : [fallback]).filter((author) => author.name);
/** True only for an author the passage itself names, never one borrowed from its work. */
export const isAttributedTo = (excerpt: ExcerptFixture, authorSlug: string | undefined): boolean =>
  Boolean(authorSlug) && (excerpt.authorSlugs ?? [excerpt.authorSlug]).includes(authorSlug as string);
export const authorLine = (authors: Attribution[]): string => authors.map((author) => author.name).join(', ');

export interface TopicFixture {
  id?: string;
  slug: string;
  name: string;
  description: string;
  icon: 'freedom' | 'justice' | 'society' | 'love' | 'self' | 'nature' | 'time' | 'death' | 'knowledge' | 'morality' | 'power' | 'civilisation';
}
