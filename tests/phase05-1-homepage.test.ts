import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { applyEdit, draftFromForm, HOMEPAGE_KEYS, previewInput, saveHomepage, type DraftSection, type SavedHomepage } from '../src/server/homepage-editor';
import { slugRedirectsElsewhere } from '../src/server/redirected-slug';
import { resolvePublicRedirect } from '../src/server/public-redirects';

const redirect = vi.hoisted(() => ({ target: '' }));
vi.mock('../src/server/supabase', () => ({
  createPublicSupabaseClient: () => {
    const query = { select: () => query, eq: () => query, maybeSingle: () => Promise.resolve({ data: { new_path: redirect.target }, error: null }) };
    return { from: () => query };
  },
}));

const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const saved: SavedHomepage = {
  sections: HOMEPAGE_KEYS.map((key): DraftSection => ({ key, id: key, heading: key, itemCount: 10, revision: 2, enabled: true, entityId: null, excerptIds: key === 'featured' ? [a] : [] })),
  retiredIds: [],
};
const form = (extra: [string, string][] = [], order: readonly string[] = HOMEPAGE_KEYS) => {
  const data = new FormData();
  for (const key of order) { data.append('order', key); data.append(`revision_${key}`, '2'); data.append(`enabled_${key}`, 'yes'); }
  data.append('item_featured', a);
  for (const [name, value] of extra) data.append(name, value);
  return data;
};

describe('homepage editor draft', () => {
  it('round-trips the submitted arrangement and refuses a tampered one', () => {
    expect(draftFromForm(form(), saved)).toEqual(saved.sections);
    expect(draftFromForm(form([], ['featured', 'featured', 'author', 'bookshelf', 'recent']), saved)).toBeNull();
    expect(draftFromForm(form([['item_featured', 'x']]), saved)).toBeNull();
  });

  it('reorders without storing and refuses duplicate placements', () => {
    const moved = applyEdit(saved.sections, [], 'section:long-reading:up', form()).draft;
    expect(moved.map((section) => section.key).slice(0, 2)).toEqual(['long-reading', 'featured']);
    const duplicate = applyEdit(saved.sections, [], 'add:long-reading', form([['add_long-reading', a]]));
    expect(duplicate.refusal).toContain('already placed in featured');
    expect(duplicate.draft).toEqual(saved.sections);
    expect(applyEdit(saved.sections, [b], 'add:long-reading', form([['add_long-reading', b]])).refusal).toContain('retired');
    expect(applyEdit(saved.sections, [], 'add:author', form([['add_author', b]])).refusal).toContain('Choose the author');
    expect(applyEdit(saved.sections, [], 'remove:featured:' + a, form()).draft[0]?.excerptIds).toEqual([]);
  });

  it('leaves hidden sections out of the preview', () => {
    const hidden = saved.sections.map((section) => section.key === 'featured' ? { ...section, enabled: false } : section);
    expect(previewInput(hidden).sections.map((section) => section.section_key)).not.toContain('featured');
  });

  it('sends revisions with the whole arrangement and reports a stale save', async () => {
    const rpc = vi.fn(() => Promise.resolve({ error: { code: '40001' } }));
    const result = await saveHomepage({ rpc } as unknown as SupabaseClient<Database>, saved.sections);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('changed elsewhere') as unknown });
    expect(rpc).toHaveBeenCalledWith('admin_save_homepage', { p_sections: expect.arrayContaining([{ key: 'featured', revision: 2, enabled: true, entity_id: null, excerpt_ids: [a] }]) as unknown });
  });
});

describe('slug redirects', () => {
  it('redirects only to a public record of the same kind', async () => {
    const resolve = () => resolvePublicRedirect({} as never, '/excerpts/old', (slug) => slug === 'new');
    redirect.target = '/excerpts/new';
    expect(await resolve()).toBe('/excerpts/new');
    for (const target of ['/excerpts/withdrawn', '/authors/new', '//example.test/new']) {
      redirect.target = target;
      expect(await resolve()).toBeNull();
    }
  });

  it('keeps a redirected address for the record that held it', async () => {
    const client = (redirects: { new_path: string }[], own: { id: string }[]) => ({
      from: (table: string) => {
        const query = { select: () => query, eq: () => query, limit: () => Promise.resolve({ data: table === 'redirects' ? redirects : own, error: null }) };
        return query;
      },
    }) as unknown as SupabaseClient<Database>;
    expect(await slugRedirectsElsewhere(client([], []), 'books', 'walden', null)).toBe(false);
    expect(await slugRedirectsElsewhere(client([{ new_path: '/books/walden-pond' }], []), 'books', 'walden', null)).toBe(true);
    expect(await slugRedirectsElsewhere(client([{ new_path: '/books/walden-pond' }], []), 'books', 'walden', a)).toBe(true);
    expect(await slugRedirectsElsewhere(client([{ new_path: '/books/walden-pond' }], [{ id: a }]), 'books', 'walden', a)).toBe(false);
  });
});
