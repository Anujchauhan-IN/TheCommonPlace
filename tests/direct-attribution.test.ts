import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { archiveFromRows } from '../src/lib/content-repository';
import { attributedAuthors, isAttributedTo } from '../src/lib/public-content';
import { sitemapEntries, type SitemapRows } from '../src/lib/sitemap';

// The rows are what the anonymous reader is given: a recycled author is hidden and the passage's author column is empty;
// restoring fills it again. The database's own part is in supabase/tests/direct_attribution.sql.
type Rows = Parameters<typeof archiveFromRows>[0];
const author = (id: string) => ({ id, slug: `${id}-slug`, name: id.toUpperCase(), birth_year: null, death_year: null, lifespan_label: null });
const passage = (id: string, author_id: string | null) => ({ id, slug: `${id}-slug`, title: null, body: id, context: null, chapter: null, page_reference: null, source_url: null, source_title: null, author_id, book_id: 'work', edition_id: null, publish_at: '2026-01-01T00:00:00Z' });
const book = { id: 'work', slug: 'work-slug', title: 'Work', work_type: 'book', publication_year: null, date_label: null };
// The work was written by "first" and "second"; "third" wrote none of it.
function archive(excerpts: ReturnType<typeof passage>[], authors = ['first', 'second', 'third'], bookAuthors = ['first', 'second']) {
  return archiveFromRows({
    authors: authors.map(author), books: [book], topics: [], excerpts, excerptTopics: [], editions: [],
    bookAuthors: bookAuthors.map((author_id, position) => ({ book_id: 'work', author_id, position })),
  } as unknown as Rows);
}
const names = (records: ReturnType<typeof archive>, id: string) => {
  const item = records.getExcerptById(id)!;
  return attributedAuthors(item, { name: item.authorName ?? '', slug: item.authorSlug }).map((entry) => entry.name).filter(Boolean);
};

describe('a passage is attributed only to its own author', () => {
  it('shows each passage its own author, never the work\'s others', () => {
    // One author column: several authors of a work's passages are several passages.
    const records = archive([passage('p1', 'first'), passage('p2', 'third')]);
    expect(names(records, 'p1')).toEqual(['FIRST']);
    expect(names(records, 'p2')).toEqual(['THIRD']);
    expect(isAttributedTo(records.getExcerptById('p1')!, 'second-slug')).toBe(false);
  });

  it('shows nothing for a passage with no author, although its book has authors', () => {
    const records = archive([passage('p1', null)]);
    expect(names(records, 'p1')).toEqual([]);
    expect(records.getExcerptById('p1')).toMatchObject({ authorSlug: '', authorSlugs: [], authorName: '' });
    expect(records.getExcerptsByAuthor('first-slug')).toEqual([]);
  });

  it('shows nothing for one recycled author while another passage keeps theirs', () => {
    const records = archive([passage('p1', null), passage('p2', 'third')], ['second', 'third'], ['second']);
    expect(names(records, 'p1')).toEqual([]);
    expect(names(records, 'p2')).toEqual(['THIRD']);
  });

  it('shows nothing anywhere when every direct author is recycled', () => {
    const records = archive([passage('p1', null), passage('p2', null)], ['second'], ['second']);
    expect([names(records, 'p1'), names(records, 'p2')]).toEqual([[], []]);
    expect(records.getExcerptsByAuthor('second-slug')).toEqual([]);
  });

  it('shows the author again once restoring has filled the column', () => {
    expect(names(archive([passage('p1', 'first')]), 'p1')).toEqual(['FIRST']);
  });

  it('stays unattributed after permanent deletion, and shows nothing for an identifier it cannot read', () => {
    expect(names(archive([passage('p1', null)], ['second'], ['second']), 'p1')).toEqual([]);
    expect(names(archive([passage('p1', 'first')], ['second'], ['second']), 'p1')).toEqual([]);
  });

  it('leaves the book\'s own authors as they are', () => {
    const records = archive([passage('p1', null)]);
    expect(records.getBookAuthors(records.getBook('work-slug')!).map((entry) => entry.name)).toEqual(['FIRST', 'SECOND']);
  });

  it('lists an author page in the sitemap only for passages naming that author', () => {
    const rows: SitemapRows = {
      excerpts: [{ id: 'p1', slug: 'p1', author_id: 'third', book_id: 'work', publish_at: null, updated_at: '2026-01-01T00:00:00Z' }],
      authors: ['first', 'third'].map((id) => ({ id, slug: id })), books: [{ id: 'work', slug: 'work' }], topics: [], excerptTopics: [], pages: [],
    };
    const paths = sitemapEntries(rows).map((entry) => entry.path);
    expect(paths).toContain('/authors/third');
    expect(paths).not.toContain('/authors/first');
  });
});

describe('the attribution migration', () => {
  const migration = readFileSync('supabase/migrations/20261209100110_direct_excerpt_attribution.sql', 'utf8');

  it('borrows a book\'s authors only to search for the book itself', () => {
    const uses = migration.split('\n').filter((line) => line.includes('public.book_authors'));
    expect(uses).toHaveLength(1);
    expect(migration.slice(migration.indexOf('p_kind = \'books\' and b.deleted_at') - 200, migration.indexOf('p_kind = \'books\' and b.deleted_at'))).toContain('public.book_authors');
    for (const name of ['private.refresh_excerpt_search', 'public.search_excerpts', 'public.search_directory', 'public.admin_save_homepage']) expect(migration).toContain(`create or replace function ${name}(`);
  });

  it('changes no content, policy or grant, and rebuilds the search index', () => {
    expect(migration).not.toMatch(/\b(drop|truncate)\b|create policy|alter table|^\s*(grant|revoke)\b|update public\.(excerpts|authors|books)\b/im);
    expect(migration).toContain('select private.refresh_excerpt_search(array(select id from public.excerpts));');
    expect(migration).toContain("values('20261209100110','direct excerpt attribution')");
  });
});
