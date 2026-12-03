import { HOMEPAGE_KEYS, holdsExcerpts, isSpotlight, PLACEMENT_LIMIT, type DraftSection, type HomepageKey, type SavedHomepage } from './homepage-editor';

/** The sections an excerpt can be placed in directly. */
export const PLACEMENT_KEYS = HOMEPAGE_KEYS.filter(holdsExcerpts);

export interface PlacedExcerpt {
  id: string;
  /** Only published excerpts can be newly placed. */
  published: boolean;
  /** The first attributed author. */
  authorId: string | null;
  /** Every attributed author, in the work's order. */
  coauthorIds?: string[];
  bookId: string | null;
}

export interface Placement { key: HomepageKey | 'retired'; heading: string; hidden: boolean }

export function placementsOf(saved: SavedHomepage, excerptId: string): Placement[] {
  const found: Placement[] = saved.sections.filter((section) => section.excerptIds.includes(excerptId))
    .map((section) => ({ key: section.key, heading: section.heading, hidden: !section.enabled }));
  if (saved.retiredIds.includes(excerptId)) found.push({ key: 'retired', heading: 'the retired topic section', hidden: true });
  return found;
}

/** A spotlight already on one of the co-authors keeps that author; otherwise the first is used. */
export const entityFor = (key: HomepageKey, excerpt: PlacedExcerpt, current: string | null): string | null => {
  if (key === 'author') return current && excerpt.coauthorIds?.includes(current) ? current : excerpt.authorId;
  return key === 'bookshelf' ? excerpt.bookId : null;
};

export interface PlacementChoices {
  /** Why this section cannot take the excerpt at all. */
  unavailable: string | null;
  /** The other section it would leave. */
  movesFrom: string | null;
  /** The spotlight currently shows a different author or book, and its passages. */
  replacesSpotlight: boolean;
  /** The section is full, so one passage has to be chosen to make room. */
  full: boolean;
}

export function placementChoices(saved: SavedHomepage, excerpt: PlacedExcerpt, key: HomepageKey): PlacementChoices {
  const section = saved.sections.find((item) => item.key === key);
  const none = { movesFrom: null, replacesSpotlight: false, full: false };
  if (!section || !holdsExcerpts(key)) return { ...none, unavailable: 'This section takes no chosen excerpts.' };
  if (section.excerptIds.includes(excerpt.id)) return { ...none, unavailable: 'Already placed here.' };
  if (!excerpt.published) return { ...none, unavailable: 'Only a published excerpt can be placed.' };
  if (saved.retiredIds.includes(excerpt.id)) return { ...none, unavailable: 'It is still held by the retired topic section.' };
  const entity = entityFor(key, excerpt, section.entityId);
  if (isSpotlight(key) && !entity) return { ...none, unavailable: key === 'author' ? 'This excerpt has no author.' : 'This excerpt has no book.' };
  const replacesSpotlight = isSpotlight(key) && section.entityId !== null && section.entityId !== entity;
  return {
    unavailable: null,
    movesFrom: saved.sections.find((item) => item.key !== key && item.excerptIds.includes(excerpt.id))?.heading ?? null,
    replacesSpotlight,
    full: !replacesSpotlight && section.excerptIds.length >= PLACEMENT_LIMIT,
  };
}

export interface PlacementRequest {
  action: 'place' | 'remove';
  key: HomepageKey;
  replaceId: string | null;
  replaceSpotlight: boolean;
  move: boolean;
}

export type PlacementPlan = { ok: true; sections: DraftSection[]; done: string } | { ok: false; message: string };

/** The whole homepage after one change. Nothing leaves a section without the matching explicit decision. */
export function planPlacement(saved: SavedHomepage, excerpt: PlacedExcerpt, request: PlacementRequest): PlacementPlan {
  const refuse = (message: string): PlacementPlan => ({ ok: false, message: `${message} Nothing was changed.` });
  const section = saved.sections.find((item) => item.key === request.key);
  if (!section) return refuse('That section does not exist.');
  const edit = (change: (item: DraftSection) => DraftSection) => saved.sections.map(change);
  if (request.action === 'remove') {
    if (!section.excerptIds.includes(excerpt.id)) return refuse('The excerpt is not placed there.');
    return { ok: true, done: `Removed from ${section.heading}. The excerpt itself is unchanged.`, sections: edit((item) => item.key === section.key ? { ...item, excerptIds: item.excerptIds.filter((id) => id !== excerpt.id) } : item) };
  }
  const choices = placementChoices(saved, excerpt, request.key);
  if (choices.unavailable) return refuse(choices.unavailable);
  if (choices.movesFrom && !request.move) return refuse(`The excerpt is in ${choices.movesFrom}. Confirm that it should move.`);
  if (choices.replacesSpotlight && !request.replaceSpotlight) return refuse(`${section.heading} is already in use. Confirm that it should be replaced.`);
  const replaced = choices.full ? section.excerptIds.indexOf(request.replaceId ?? '') : -1;
  if (choices.full && replaced < 0) return refuse(`${section.heading} is full. Choose the passage to replace.`);
  const next = choices.replacesSpotlight ? [excerpt.id]
    : replaced >= 0 ? section.excerptIds.map((id, index) => index === replaced ? excerpt.id : id)
    : [...section.excerptIds, excerpt.id];
  return {
    ok: true,
    done: `Placed in ${section.heading}.${section.enabled ? '' : ' That section is hidden at present.'}`,
    sections: edit((item) => item.key === section.key
      ? { ...item, entityId: entityFor(item.key, excerpt, item.entityId), excerptIds: next }
      : { ...item, excerptIds: item.excerptIds.filter((id) => id !== excerpt.id) }),
  };
}
