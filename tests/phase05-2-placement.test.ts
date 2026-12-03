import { describe, expect, it } from 'vitest';
import { HOMEPAGE_KEYS, type DraftSection, type SavedHomepage } from '../src/server/homepage-editor';
import { placementChoices, placementsOf, planPlacement, type PlacedExcerpt, type PlacementRequest } from '../src/server/homepage-placement';

const excerpt: PlacedExcerpt = { id: 'new', published: true, authorId: 'author-a', bookId: null };
const saved = (over: Partial<Record<string, Partial<DraftSection>>> = {}): SavedHomepage => ({
  retiredIds: [],
  sections: HOMEPAGE_KEYS.map((key) => ({ key, id: key, heading: key, itemCount: 10, revision: 1, enabled: true, entityId: null, excerptIds: [], ...over[key] })),
});
const request = (over: Partial<PlacementRequest>): PlacementRequest => ({ action: 'place', key: 'featured', replaceId: null, replaceSpotlight: false, move: false, ...over });
const items = (plan: ReturnType<typeof planPlacement>, key: string) => plan.ok ? plan.sections.find((section) => section.key === key)?.excerptIds : plan.message;
const six = ['a', 'b', 'c', 'd', 'e', 'f'];

describe('homepage placement shortcuts', () => {
  it('appends to a section with room and leaves everything else alone', () => {
    const plan = planPlacement(saved({ featured: { excerptIds: ['a'] } }), excerpt, request({}));
    expect(items(plan, 'featured')).toEqual(['a', 'new']);
    expect(items(plan, 'long-reading')).toEqual([]);
  });

  it('replaces in a full section only the chosen passage, in its place', () => {
    const full = saved({ featured: { excerptIds: six } });
    expect(placementChoices(full, excerpt, 'featured').full).toBe(true);
    expect(planPlacement(full, excerpt, request({}))).toMatchObject({ ok: false });
    expect(planPlacement(full, excerpt, request({ replaceId: 'elsewhere' }))).toMatchObject({ ok: false });
    expect(items(planPlacement(full, excerpt, request({ replaceId: 'c' })), 'featured')).toEqual(['a', 'b', 'new', 'd', 'e', 'f']);
  });

  it('never replaces another spotlight silently', () => {
    const other = saved({ author: { entityId: 'author-b', excerptIds: ['a'] } });
    expect(planPlacement(other, excerpt, request({ key: 'author' }))).toMatchObject({ ok: false });
    const plan = planPlacement(other, excerpt, request({ key: 'author', replaceSpotlight: true }));
    expect(plan.ok && plan.sections.find((section) => section.key === 'author')).toMatchObject({ entityId: 'author-a', excerptIds: ['new'] });
    expect(placementChoices(other, excerpt, 'bookshelf').unavailable).toBe('This excerpt has no book.');
  });

  it('moves only when asked, keeping one placement', () => {
    const placed = saved({ 'long-reading': { excerptIds: ['new'] } });
    expect(planPlacement(placed, excerpt, request({}))).toMatchObject({ ok: false });
    const plan = planPlacement(placed, excerpt, request({ move: true }));
    expect([items(plan, 'featured'), items(plan, 'long-reading')]).toEqual([['new'], []]);
  });

  it('removes an unpublished excerpt but never newly places one', () => {
    const hidden = { ...excerpt, published: false };
    const placed = saved({ featured: { excerptIds: ['new'], enabled: false } });
    expect(placementsOf(placed, 'new')).toEqual([{ key: 'featured', heading: 'featured', hidden: true }]);
    expect(planPlacement(placed, hidden, request({ key: 'long-reading', move: true }))).toMatchObject({ ok: false });
    expect(items(planPlacement(placed, hidden, request({ action: 'remove' })), 'featured')).toEqual([]);
  });
});
