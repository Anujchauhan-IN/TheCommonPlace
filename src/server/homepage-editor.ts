import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import type { PublicArchive } from '../lib/content-repository';
import type { HomepageSectionConfiguration, HomepageSelection } from '../lib/homepage-repository';
import { isAttributedTo } from '../lib/public-content';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ error: { code?: string; details?: string | null } | null }>;

export const HOMEPAGE_KEYS = ['featured', 'long-reading', 'author', 'bookshelf', 'recent'] as const;
export const PLACEMENT_LIMIT = 6;
export type HomepageKey = (typeof HOMEPAGE_KEYS)[number];

export interface DraftSection {
  key: HomepageKey;
  id: string;
  heading: string;
  itemCount: number;
  revision: number;
  enabled: boolean;
  entityId: string | null;
  excerptIds: string[];
}

export interface SavedHomepage {
  sections: DraftSection[];
  /** Excerpts still held by the retired topic section, which cannot be placed again. */
  retiredIds: string[];
}

const isKey = (value: unknown): value is HomepageKey => HOMEPAGE_KEYS.includes(value as HomepageKey);
export const isSpotlight = (key: HomepageKey) => key === 'author' || key === 'bookshelf';
export const holdsExcerpts = (key: HomepageKey) => key !== 'recent';

export async function loadSavedHomepage(client: AdminClient): Promise<SavedHomepage> {
  const [sections, selections] = await Promise.all([
    client.from('homepage_sections').select('id,section_key,heading,position,item_count,revision,enabled').order('position'),
    client.from('homepage_selections').select('section_id,position,excerpt_id,author_id,book_id').order('position'),
  ]);
  if (sections.error || selections.error) throw new Error('homepage_unavailable');
  const rowsOf = (id: string) => selections.data.filter((row) => row.section_id === id);
  const managed = sections.data.flatMap((row): DraftSection[] => isKey(row.section_key) ? [{
    key: row.section_key,
    id: row.id,
    heading: row.heading,
    itemCount: row.item_count,
    revision: row.revision,
    enabled: row.enabled,
    entityId: rowsOf(row.id).map((item) => item.author_id ?? item.book_id).find(Boolean) ?? null,
    excerptIds: rowsOf(row.id).flatMap((item) => item.excerpt_id ? [item.excerpt_id] : []),
  }] : []);
  if (managed.length !== HOMEPAGE_KEYS.length) throw new Error('homepage_incomplete');
  const retired = sections.data.filter((row) => !isKey(row.section_key)).flatMap((row) => rowsOf(row.id));
  return { sections: managed, retiredIds: retired.flatMap((row) => row.excerpt_id ? [row.excerpt_id] : []) };
}

const uuid = z.uuid();
const revision = z.coerce.number().int().positive();

/** Rebuilds the unsaved arrangement from the submitted form. Nothing is stored. Null when the form cannot be trusted. */
export function draftFromForm(form: FormData, saved: SavedHomepage): DraftSection[] | null {
  const order = form.getAll('order');
  if (order.length !== HOMEPAGE_KEYS.length || new Set(order).size !== order.length || !order.every(isKey)) return null;
  const draft: DraftSection[] = [];
  for (const key of order) {
    const stored = saved.sections.find((section) => section.key === key);
    const shown = revision.safeParse(form.get(`revision_${key}`));
    const entity = form.get(`entity_${key}`);
    const ids = form.getAll(`item_${key}`);
    if (!stored || !shown.success || !ids.every((id) => uuid.safeParse(id).success) || ids.length > PLACEMENT_LIMIT
      || (typeof entity === 'string' && entity !== '' && !uuid.safeParse(entity).success)) return null;
    draft.push({
      ...stored,
      revision: shown.data,
      enabled: form.get(`enabled_${key}`) === 'yes',
      entityId: isSpotlight(key) && typeof entity === 'string' && entity !== '' ? entity : null,
      excerptIds: holdsExcerpts(key) ? ids.map(String) : [],
    });
  }
  return draft;
}

const move = <T>(list: T[], index: number, direction: string): T[] => {
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target] as T, next[index] as T];
  return next;
};

export const placementOf = (draft: DraftSection[], retiredIds: string[], excerptId: string): string | null =>
  draft.find((section) => section.excerptIds.includes(excerptId))?.heading ?? (retiredIds.includes(excerptId) ? 'the retired topic section' : null);

/** Applies one button press to the unsaved arrangement. A refusal leaves it unchanged. */
export function applyEdit(draft: DraftSection[], retiredIds: string[], op: string, form: FormData): { draft: DraftSection[]; refusal?: string } {
  const [action, key, first = '', second = ''] = op.split(':');
  if (action === 'section') return { draft: move(draft, draft.findIndex((section) => section.key === key), first) };
  const section = draft.find((item) => item.key === key);
  if (!section) return { draft };
  const replace = (excerptIds: string[]) => ({ draft: draft.map((item) => item.key === key ? { ...item, excerptIds } : item) });
  if (action === 'move') return replace(move(section.excerptIds, section.excerptIds.indexOf(first), second));
  if (action === 'remove') return replace(section.excerptIds.filter((id) => id !== first));
  if (action !== 'add' || !holdsExcerpts(section.key)) return { draft };
  const added = uuid.safeParse(form.get(`add_${section.key}`));
  if (!added.success) return { draft, refusal: `Choose an excerpt to add to ${section.heading}.` };
  const existing = placementOf(draft, retiredIds, added.data);
  if (existing) return { draft, refusal: `That excerpt is already placed in ${existing}. Remove it there first.` };
  if (isSpotlight(section.key) && !section.entityId) return { draft, refusal: `Choose the ${section.key === 'author' ? 'author' : 'book'} for ${section.heading} first.` };
  if (section.excerptIds.length >= PLACEMENT_LIMIT) return { draft, refusal: `${section.heading} holds at most ${PLACEMENT_LIMIT} excerpts.` };
  return replace([...section.excerptIds, added.data]);
}

/** The draft in the shape the public homepage reads, with hidden sections left out. */
export function previewInput(draft: DraftSection[]): { sections: HomepageSectionConfiguration[]; selections: HomepageSelection[] } {
  const row = (section_id: string, position: number, values: Partial<HomepageSelection>): HomepageSelection =>
    ({ section_id, position, excerpt_id: null, author_id: null, book_id: null, topic_id: null, ...values });
  return {
    sections: draft.flatMap((section, position) => section.enabled ? [{ id: section.id, section_key: section.key, heading: section.heading, position, item_count: section.itemCount }] : []),
    selections: draft.flatMap((section) => [
      ...(section.entityId ? [row(section.id, 0, section.key === 'author' ? { author_id: section.entityId } : { book_id: section.entityId })] : []),
      ...section.excerptIds.map((excerpt_id, index) => row(section.id, index + 1, { excerpt_id })),
    ]),
  };
}

/**
 * The spotlight choices: authors a public passage names, as the save requires. Co-writing a book is not enough.
 * The section's present choice stays listed, so that opening and publishing the editor never drops it.
 */
export function authorSpotlightOptions(archive: PublicArchive, selected: string | null, hidden: Map<string, string>): { id: string; label: string }[] {
  const options = archive.authors.filter((author) => archive.getExcerptsByAuthor(author.slug).length > 0)
    .map((author) => ({ id: author.id ?? '', label: author.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (selected && !options.some((option) => option.id === selected)) {
    const known = archive.getAuthorById(selected);
    options.unshift({ id: selected, label: known ? `${known.name} (no published excerpts)` : `${hidden.get(selected) ?? 'Unavailable record'} (not public)` });
  }
  return options;
}

/** Why a chosen passage does not appear publicly, or null when it does. */
export function passageWarning(archive: PublicArchive, section: DraftSection, excerptId: string): string | null {
  const excerpt = archive.getExcerptById(excerptId);
  if (!excerpt) return 'Not published: hidden on the website until it is published again.';
  if (section.key === 'author' && (!section.entityId || !isAttributedTo(excerpt, archive.getAuthorById(section.entityId)?.slug))) return 'Not by the selected author: not shown.';
  if (section.key === 'bookshelf' && (!section.entityId || archive.getBookById(section.entityId)?.slug !== excerpt.bookSlug)) return 'Not from the selected book: not shown.';
  return null;
}

/** Names for saved choices that are no longer public, which the public archive cannot supply. */
export async function loadHiddenLabels(client: AdminClient, archive: PublicArchive, draft: DraftSection[]): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const excerptIds = draft.flatMap((section) => section.excerptIds).filter((id) => !archive.getExcerptById(id));
  const authorIds = draft.flatMap((section) => section.key === 'author' && section.entityId && !archive.getAuthorById(section.entityId) ? [section.entityId] : []);
  const bookIds = draft.flatMap((section) => section.key === 'bookshelf' && section.entityId && !archive.getBookById(section.entityId) ? [section.entityId] : []);
  if (excerptIds.length) {
    const { data } = await client.from('excerpts').select('id,title,body').in('id', excerptIds);
    for (const row of data ?? []) labels.set(row.id, excerptLabel(row.title, row.body));
  }
  if (authorIds.length) {
    const { data } = await client.from('authors').select('id,name').in('id', authorIds);
    for (const row of data ?? []) labels.set(row.id, row.name);
  }
  if (bookIds.length) {
    const { data } = await client.from('books').select('id,title').in('id', bookIds);
    for (const row of data ?? []) labels.set(row.id, row.title);
  }
  return labels;
}

export function excerptLabel(title: string | null | undefined, body: string): string {
  if (title?.trim()) return title.trim();
  const text = Array.from(body.replace(/\s+/g, ' ').trim());
  return text.length > 70 ? `${text.slice(0, 70).join('')}…` : text.join('');
}

/** Publishes the whole arrangement in one transaction. */
export async function saveHomepage(client: AdminClient, draft: DraftSection[]): Promise<{ ok: true } | { ok: false; message: string; recordId?: string }> {
  const { error } = await (client.rpc.bind(client) as unknown as Rpc)('admin_save_homepage', {
    p_sections: draft.map((section) => ({ key: section.key, revision: section.revision, enabled: section.enabled, entity_id: section.entityId, excerpt_ids: section.excerptIds })),
  });
  if (!error) return { ok: true };
  const recordId = uuid.safeParse(error.details).data;
  const refuse = (message: string) => ({ ok: false as const, message, ...(recordId ? { recordId } : {}) });
  if (error.code === 'PGRST202') return refuse('The homepage editor needs database migration 20261202050110. Nothing was changed.');
  if (error.code === '40001') return refuse('The homepage was changed elsewhere. Reset to load it, then make your changes again. Nothing was changed.');
  if (error.code === '23505') return refuse('An excerpt can hold only one homepage placement. Nothing was changed.');
  if (error.code === '23514') return refuse('A choice is not published or does not belong to its spotlight. Remove it, then try again. Nothing was changed.');
  if (error.code === '22023') return refuse('Check the flagged sections: a spotlight with passages needs its author or book. Nothing was changed.');
  if (error.code === '42501') return refuse('Your administrator session is no longer authorized.');
  return refuse('The homepage could not be saved. Nothing was changed.');
}
