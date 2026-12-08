import { describe, expect, it } from 'vitest';
import { archiveFromRows } from '../src/lib/content-repository';
import { authorSpotlightOptions } from '../src/server/homepage-editor';

// The rows are what the anonymous reader is given. The work was written by "co" and "direct".
type Rows = Parameters<typeof archiveFromRows>[0];
const author = (id: string) => ({ id, slug: `${id}-slug`, name: id, birth_year: null, death_year: null, lifespan_label: null });
const passage = (id: string, author_id: string | null) => ({ id, slug: id, title: null, body: id, context: null, chapter: null, page_reference: null, source_url: null, source_title: null, author_id, book_id: 'work', edition_id: null, publish_at: '2026-01-01T00:00:00Z' });
const archive = archiveFromRows({
  authors: ['co', 'direct', 'outside'].map(author), topics: [], excerptTopics: [], editions: [],
  books: [{ id: 'work', slug: 'work', title: 'Work', work_type: 'book', publication_year: null, date_label: null }],
  bookAuthors: ['co', 'direct'].map((author_id, position) => ({ book_id: 'work', author_id, position })),
  excerpts: [passage('p1', 'direct'), passage('p2', 'outside'), passage('p3', null)],
} as unknown as Rows);
const ids = (selected: string | null) => authorSpotlightOptions(archive, selected, new Map()).map((option) => option.id);

describe('author spotlight choices', () => {
  it('offers only authors a public passage names, never a co-author of the book alone', () => {
    expect(ids(null)).toEqual(['direct', 'outside']);
    expect(ids('direct')).toEqual(['direct', 'outside']);
  });

  it('keeps a present choice listed and says why it shows nothing', () => {
    expect(authorSpotlightOptions(archive, 'co', new Map())[0]).toEqual({ id: 'co', label: 'co (no published excerpts)' });
    expect(authorSpotlightOptions(archive, 'gone', new Map([['gone', 'Former']]))[0]).toEqual({ id: 'gone', label: 'Former (not public)' });
  });
});
