import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { applyEditionAction, editionReturn } from '../src/server/book-editions';

const BOOK = '10000000-0000-4000-8000-000000000001';
const OTHER = '10000000-0000-4000-8000-000000000002';
const ID = '10000000-0000-4000-8000-000000000003';
const form = (entries: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(entries)) data.set(key, value); return data; };
const client = (owner: string, rpc = vi.fn(() => Promise.resolve({ data: { id: ID }, error: null }))) => {
  const query = { select: () => query, eq: () => query, maybeSingle: () => Promise.resolve({ data: { book_id: owner }, error: null }) };
  return { rpc, client: { rpc, from: () => query } as unknown as SupabaseClient<Database> };
};

describe('book edition actions', () => {
  it('creates an edition of this book with every field optional, ignoring a submitted book', async () => {
    const { rpc, client: db } = client(BOOK);
    expect(await applyEditionAction(db, BOOK, form({ edition_action: 'create', book_id: OTHER }))).toEqual({ ok: true, saved: 'created' });
    expect(rpc).toHaveBeenCalledWith('admin_save_edition', { p_id: null, p_expected_revision: null, p_book_id: BOOK, p_title: null, p_translator: null, p_publisher: null, p_publication_year: null, p_date_label: null, p_source_url: null });
  });

  it('updates, recycles and restores with the shown revision through the existing functions', async () => {
    const { rpc, client: db } = client(BOOK);
    const target = { edition_id: ID, edition_revision: '4' };
    await applyEditionAction(db, BOOK, form({ ...target, edition_action: 'update', title: 'Second' }));
    expect(rpc).toHaveBeenLastCalledWith('admin_save_edition', expect.objectContaining({ p_id: ID, p_expected_revision: 4, p_book_id: BOOK, p_title: 'Second' }));
    for (const [action, recycled] of [['recycle', true], ['restore', false]] as const) {
      await applyEditionAction(db, BOOK, form({ ...target, edition_action: action }));
      expect(rpc).toHaveBeenLastCalledWith('admin_set_source_recycled', { p_entity_type: 'edition', p_id: ID, p_expected_revision: 4, p_recycled: recycled });
    }
  });

  it('refuses another book\u2019s edition, malformed requests and invalid values before any write', async () => {
    const foreign = client(OTHER);
    expect((await applyEditionAction(foreign.client, BOOK, form({ edition_action: 'recycle', edition_id: ID, edition_revision: '1' }))).ok).toBe(false);
    expect(foreign.rpc).not.toHaveBeenCalled();
    const own = client(BOOK);
    for (const entries of [{ edition_action: 'purge' }, { edition_action: 'update', edition_id: ID }]) expect((await applyEditionAction(own.client, BOOK, form(entries))).ok).toBe(false);
    const invalid = await applyEditionAction(own.client, BOOK, form({ edition_action: 'create', source_url: 'ftp://x', title: 'Kept' }));
    expect(invalid).toMatchObject({ ok: false, values: { title: 'Kept' } });
    expect(own.rpc).not.toHaveBeenCalled();
  });
});

describe('administration integration', () => {
  it('has no standalone Editions destination and returns edition work to its book', () => {
    expect(readFileSync('src/layouts/AdminLayout.astro', 'utf8')).not.toContain("href: '/admin/editions'");
    expect(editionReturn(BOOK, 'recycled')).toBe('/admin/books/' + BOOK + '/edit?saved=recycled&edition=1#editions');
    const editor = readFileSync('src/components/admin/ExcerptEditor.astro', 'utf8');
    const section = editor.slice(editor.indexOf('data-reference'), editor.indexOf('SEO metadata'));
    expect(section).toContain('kind="edition"');
    expect(section).toContain('data-inline-create="edition"');
  });
});
