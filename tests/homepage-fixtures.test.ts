import { describe, expect, it } from 'vitest';
import {
  authorSpotlight,
  bookshelf,
  featuredPassage,
  longReading,
  recentPassages,
  subject,
} from '../src/lib/homepage-fixtures';

describe('homepage fixtures', () => {
  const passages = [
    featuredPassage,
    longReading,
    ...subject.passages,
    ...authorSpotlight.passages,
    ...bookshelf.passages,
    ...recentPassages,
  ];

  it('provides the specified default homepage counts', () => {
    expect(subject.passages).toHaveLength(2);
    expect(authorSpotlight.passages).toHaveLength(2);
    expect(bookshelf.passages).toHaveLength(2);
    expect(recentPassages).toHaveLength(10);
  });

  it('uses complete, uniquely addressed fixture passages', () => {
    expect(new Set(passages.map(({ slug }) => slug)).size).toBe(passages.length);
    expect(passages.every(({ body, author, work }) => body.length > 0 && author.length > 0 && work.length > 0)).toBe(true);
    expect(passages.every(({ body }) => !body.trimEnd().endsWith('…'))).toBe(true);
    expect(longReading.body).toContain('give a true account of it in my next excursion.');
  });
});
