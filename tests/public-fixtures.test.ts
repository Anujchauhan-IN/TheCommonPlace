import { describe, expect, it } from 'vitest';
import { authors, books, excerpts, getAuthor, getBook, getExcerpt, getExcerptsByTopic, topics } from '../src/lib/public-fixtures';

describe('public fixture interface', () => {
  it('keeps stable unique slugs and valid relationships', () => {
    for (const collection of [authors, books, excerpts, topics]) {
      expect(new Set(collection.map(({ slug }) => slug)).size).toBe(collection.length);
    }
    for (const excerpt of excerpts) {
      expect(getAuthor(excerpt.authorSlug)).toBeDefined();
      expect(getBook(excerpt.bookSlug)).toBeDefined();
      expect(getExcerpt(excerpt.slug)).toBe(excerpt);
      expect(excerpt.body.trim().length).toBeGreaterThan(0);
      expect(excerpt.body.trimEnd().endsWith('…')).toBe(false);
      for (const topicSlug of excerpt.topicSlugs) expect(topics.some(({ slug }) => slug === topicSlug)).toBe(true);
    }
  });

  it('supports populated and honest empty topic states', () => {
    expect(getExcerptsByTopic('freedom').length).toBeGreaterThan(0);
    expect(getExcerptsByTopic('justice')).toHaveLength(0);
  });
});
