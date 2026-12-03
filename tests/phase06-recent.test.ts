import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadHomepageContent, loadRecentBatch, parseRecentCursor, type HomepageContent } from '../src/lib/homepage-repository';
import { isAttributedTo } from '../src/lib/public-fixtures';
import { planPlacement } from '../src/server/homepage-placement';

const state = vi.hoisted(() => ({ rows: [] as { id: string; publish_at: string }[], selections: [] as Record<string, unknown>[] }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const newest = (a: { id: string; publish_at: string }, b: { id: string; publish_at: string }) => b.publish_at.localeCompare(a.publish_at) || b.id.localeCompare(a.id);

// A stand-in for the few query shapes the homepage uses, including the keyset filter as it is sent.
vi.mock('../src/server/supabase', () => ({
  createPublicSupabaseClient: () => ({
    from: (table: string) => {
      let rows = [...state.rows];
      let limit = Infinity;
      const query = {
        select: () => query,
        order: () => query,
        limit: (value: number) => { limit = value; return query; },
        or: (filter: string) => {
          const [, at, , tied] = /^publish_at\.lt\."([^"]+)",and\(publish_at\.eq\."([^"]+)",id\.lt\.([^)]+)\)$/.exec(filter) ?? [];
          if (!at || !tied) throw new Error(`Unexpected filter ${filter}`);
          rows = rows.filter((row) => row.publish_at < at || (row.publish_at === at && row.id < tied));
          return query;
        },
        not: (_column: string, _operator: string, list: string) => { rows = rows.filter((row) => !list.slice(1, -1).split(',').includes(row.id)); return query; },
        then: (resolve: (value: unknown) => unknown) => resolve({
          error: null,
          data: table === 'homepage_sections' ? [{ id: 'f', section_key: 'featured', heading: 'Featured', position: 0, item_count: 6 }, { id: 'r', section_key: 'recent', heading: 'Recently added', position: 1, item_count: 10 }]
            : table === 'homepage_selections' ? state.selections : rows.sort(newest).slice(0, limit),
        }),
      };
      return query;
    },
  }),
}));
vi.mock('../src/lib/content-repository', async (original) => {
  const actual = await original<typeof import('../src/lib/content-repository')>();
  return { ...actual, loadExcerptSubset: (_context: unknown, ids: string[]) => Promise.resolve(actual.archiveFromRows({
    authors: [], books: [], topics: [], bookAuthors: [], excerptTopics: [], editions: [],
    excerpts: ids.flatMap((wanted) => state.rows.filter((row) => row.id === wanted)).map((row) => ({ ...row, slug: row.id, title: null, body: 'Text', author_id: null, book_id: null, edition_id: null, source_title: null, context: null, chapter: null, page_reference: null, source_url: null })),
  })) };
});

const recent = (content: HomepageContent) => content.find((section) => section.key === 'recent');
const context = {} as never;

beforeEach(() => {
  // 35 passages in groups of four that share a publication time, with microseconds that must survive.
  state.rows = Array.from({ length: 35 }, (_, n) => ({ id: id(n + 1), publish_at: `2026-11-${String(10 + Math.floor(n / 4)).padStart(2, '0')}T10:00:00.123456+00:00` }));
  state.selections = [{ section_id: 'f', position: 1, excerpt_id: id(20), author_id: null, book_id: null, topic_id: null }];
});

describe('recently added, loaded in batches', () => {
  it('walks every unplaced passage once, in order, while newer ones are published', async () => {
    const first = await loadHomepageContent(context);
    if (first.status !== 'ready') throw new Error(first.status);
    let section = recent(first.content);
    const seen = section?.passages.map((passage) => passage.slug) ?? [];
    let batches = 1;
    while (section?.key === 'recent' && section.next) {
      state.rows.push({ id: id(100 + batches), publish_at: `2026-12-0${batches}T10:00:00+00:00` });
      const cursor = parseRecentCursor(section.next);
      const batch = await loadRecentBatch(context, cursor!);
      if (batch.status !== 'ready') throw new Error(batch.status);
      section = recent(batch.content);
      seen.push(...section?.passages.map((passage) => passage.slug) ?? []);
      batches += 1;
    }
    expect(batches).toBe(4);
    expect(seen).toEqual(Array.from({ length: 35 }, (_, n) => id(35 - n)).filter((value) => value !== id(20)));
    expect(section?.key === 'recent' && section.hasMore).toBe(false);
  });

  it('accepts only a well-formed position', () => {
    expect(parseRecentCursor(`2026-11-10T10:00:00.123456+00:00~${id(1)}`)).toEqual({ publishedAt: '2026-11-10T10:00:00.123456+00:00', id: id(1) });
    for (const value of ['', 'yesterday', `2026-11-10T10:00:00Z~nope`, `2026-11-10T10:00:00Z",id.gt.x~${id(1)}`, `2026-11-10T10:00:00Z~${id(1)}~more`]) expect(parseRecentCursor(value), value).toBeNull();
  });
});

describe('author spotlight co-authors', () => {
  const excerpt = { id: 'e', slug: 'e', body: 'Text', authorSlug: 'first', authorSlugs: ['first', 'second'], bookSlug: 'b', topicSlugs: [], publishedOrder: 1 };

  it('accepts any attributed author and no one else', () => {
    expect(['first', 'second', 'third', undefined].map((slug) => isAttributedTo(excerpt, slug))).toEqual([true, true, false, false]);
  });

  it('keeps a spotlight already on a co-author when placing from the excerpt', () => {
    const placed = { id: 'e', published: true, authorId: 'a1', coauthorIds: ['a1', 'a2'], bookId: null };
    const saved = (entityId: string | null) => ({ retiredIds: [], sections: [{ id: 's', key: 'author' as const, heading: 'Author spotlight', revision: 1, enabled: true, itemCount: 6, entityId, excerptIds: ['other'] }] });
    const request = { action: 'place' as const, key: 'author' as const, replaceId: null, replaceSpotlight: false, move: false };
    const kept = planPlacement(saved('a2'), placed, request);
    expect(kept.ok && kept.sections[0]).toMatchObject({ entityId: 'a2', excerptIds: ['other', 'e'] });
    // Another author's spotlight still needs the explicit replacement, and then takes the first author.
    expect(planPlacement(saved('a9'), placed, request).ok).toBe(false);
    const replaced = planPlacement(saved('a9'), placed, { ...request, replaceSpotlight: true });
    expect(replaced.ok && replaced.sections[0]).toMatchObject({ entityId: 'a1', excerptIds: ['e'] });
  });
});
