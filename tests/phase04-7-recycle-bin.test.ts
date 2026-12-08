import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { applyBinAction, hrefFor, listRecycleBin, recycleExcerptFromForm, recycleOffer } from '../src/server/recycle-bin';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const ID = '10000000-0000-4000-8000-000000000001';
const OP = '10000000-0000-4000-8000-0000000000b1';
const read = (path: string) => readFileSync(path, 'utf8');
const form = (entries: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(entries)) data.set(key, value); return data; };
const base = { admin_id: ADMIN, action: 'purge', type: 'author', id: ID, revision: '3', operation_id: OP, confirmation: 'DELETE' };
const client = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as SupabaseClient<Database>;
const ok = () => vi.fn(() => Promise.resolve({ data: {}, error: null }));

describe('recycle bin listing', () => {
  it('asks the database for one page of the selected type and search', async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: [{ entity_type: 'book', id: ID, label: 'A Book', detail: 'a-book', deleted_at: '2026-12-02T10:00:00Z', revision: 4, blockers: 0, total: 41 }], error: null }));
    const listing = await listRecycleBin(client(rpc), new URL('http://x/admin/recycle?q=%20book%20&type=book&page=2'));
    expect(rpc).toHaveBeenCalledWith('admin_recycle_bin', { p_query: 'book', p_type: 'book', p_limit: 20, p_offset: 20 });
    expect(listing).toMatchObject({ total: 41, page: 2, pageCount: 3, type: 'book', items: [{ type: 'book', label: 'A Book', revision: 4 }] });
    const unknown = await listRecycleBin(client(rpc), new URL('http://x/admin/recycle?type=widget&page=-1'));
    expect(unknown).toMatchObject({ type: '', page: 1 });
    expect(hrefFor({ type: 'edition', id: ID })).toBe(`/admin/editions/${ID}`);
    expect(hrefFor({ type: 'excerpt', id: ID })).toBe(`/admin/excerpts/${ID}`);
  });
});

describe('recycle bin actions', () => {
  it('refuses a different administrator, a missing confirmation and malformed requests before any database call', async () => {
    const rpc = ok();
    expect((await applyBinAction(client(rpc), form({ ...base, admin_id: OP }), ADMIN)).ok).toBe(false);
    expect((await applyBinAction(client(rpc), form({ ...base, confirmation: 'delete' }), ADMIN)).message).toContain('Type DELETE');
    expect((await applyBinAction(client(rpc), form({ ...base, confirmation: '' }), ADMIN)).ok).toBe(false);
    expect((await applyBinAction(client(rpc), form({ ...base, type: 'widget' }), ADMIN)).ok).toBe(false);
    expect((await applyBinAction(client(rpc), form({ ...base, id: 'nope' }), ADMIN)).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('deletes through one function with the typed word, the shown revision and the operation identifier', async () => {
    const rpc = ok();
    expect((await applyBinAction(client(rpc), form(base), ADMIN)).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('admin_purge_recycled', { p_entity_type: 'author', p_id: ID, p_expected_revision: 3, p_confirmation: 'DELETE', p_operation_id: OP });
  });

  it('explains refusals without leaking details', async () => {
    for (const [code, text] of [['23503', 'trying again is safe'], ['42501', 'no longer authorized'], ['40001', 'changed'], ['55000', 'Only a recycled'], ['PGRST202', 'migration'], ['08006', 'trying again is safe']] as const) {
      const rpc = vi.fn(() => Promise.resolve({ data: null, error: { code, message: 'secret internals' } }));
      const result = await applyBinAction(client(rpc), form(base), ADMIN);
      expect(result.ok).toBe(false);
      expect(result.message).toContain(text);
      expect(result.message).not.toContain('secret');
    }
  });

  it('restores an excerpt through its own function and says it stays unpublished', async () => {
    const rpc = ok();
    const result = await applyBinAction(client(rpc), form({ ...base, action: 'restore', type: 'excerpt', confirmation: '' }), ADMIN);
    expect(rpc).toHaveBeenCalledWith('admin_restore_excerpt', { p_id: ID, p_expected_revision: 3, p_operation_id: OP });
    expect(result).toMatchObject({ ok: true });
    expect(result.message).toContain('not public');
  });

  it('restores sources through the existing revision-checked function', async () => {
    const rpc = ok();
    await applyBinAction(client(rpc), form({ ...base, action: 'restore', type: 'topic', confirmation: '' }), ADMIN);
    expect(rpc).toHaveBeenCalledWith('admin_set_source_recycled', { p_entity_type: 'topic', p_id: ID, p_expected_revision: 3, p_recycled: false });
  });
});

describe('Phase 04.7 migration and page', () => {
  const sql = read('supabase/migrations/20261202040810_recycle_bin.sql');
  it('is additive, invoker-security and narrowly granted', () => {
    expect(sql).not.toMatch(/alter table|create table|drop |truncate/i);
    expect(sql).not.toMatch(/security definer/);
    expect(sql).toContain("values('20261202040810'");
    for (const signature of ['admin_recycle_bin(text,text,integer,integer)', 'admin_restore_excerpt(uuid,bigint,uuid)', 'admin_purge_recycled(text,uuid,bigint,text,uuid)']) {
      expect(sql).toContain(`revoke all on function public.${signature} from public, anon`);
      expect(sql).toContain(`grant execute on function public.${signature} to authenticated`);
    }
  });
  it('never publishes on restore and never unlinks silently', () => {
    const restore = sql.slice(sql.indexOf('function public.admin_restore_excerpt'), sql.indexOf('function public.admin_purge_recycled'));
    expect(restore).toContain("else 'unpublished'");
    expect(restore).not.toMatch(/'published'|'scheduled'/);
    const purge = sql.slice(sql.indexOf('function public.admin_purge_recycled'), sql.indexOf('function public.admin_recycle_excerpt('));
    expect(purge.length).toBeGreaterThan(500);
    expect(purge).not.toMatch(/update public\.|delete from public\.(excerpt_topics|book_authors|homepage_selections)/);
    expect(purge).toContain("'confirmation required'");
  });
  it('adds the recycle bin to the sidebar and asks for a typed confirmation', () => {
    expect(read('src/layouts/AdminLayout.astro')).toContain("href: '/admin/recycle'");
    const page = read('src/pages/admin/recycle.astro');
    expect(read('src/components/admin/PurgeRecord.astro')).toContain("typed: 'DELETE'");
    expect(page).toContain('verifyCsrfToken');
    expect(page).toContain("'private, no-store'");
  });
});

describe('recycling published, scheduled and unpublished excerpts', () => {
  const request = { admin_id: ADMIN, revision: '4', state: 'scheduled', operation_id: OP, confirmed: 'yes' };
  it('needs explicit confirmation and the same administrator', async () => {
    const rpc = ok();
    expect((await recycleExcerptFromForm(client(rpc), form({ ...request, confirmed: '' }), ADMIN, ID)).ok).toBe(false);
    expect((await recycleExcerptFromForm(client(rpc), form({ ...request, admin_id: OP }), ADMIN, ID)).ok).toBe(false);
    expect((await recycleExcerptFromForm(client(rpc), form({ ...request, state: 'draft' }), ADMIN, ID)).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('binds the call to the confirmed state, revision and operation', async () => {
    const rpc = ok();
    expect((await recycleExcerptFromForm(client(rpc), form(request), ADMIN, ID)).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('admin_recycle_excerpt', { p_id: ID, p_expected_revision: 4, p_expected_state: 'scheduled', p_operation_id: OP });
    const stale = vi.fn(() => Promise.resolve({ data: null, error: { code: '40001', message: 'state changed' } }));
    expect((await recycleExcerptFromForm(client(stale), form(request), ADMIN, ID)).message).toContain('state changed since');
  });
  it('is offered for live, scheduled and unpublished excerpts only', () => {
    const row = (status: string, publish_at: string | null, deleted_at: string | null = null) => ({ status, publish_at, deleted_at });
    expect(recycleOffer(row('published', '2020-01-01T00:00:00Z'))?.state).toBe('published');
    expect(recycleOffer(row('scheduled', '2020-01-01T00:00:00Z'))?.state).toBe('published');
    expect(recycleOffer(row('scheduled', '2999-01-01T00:00:00Z'))?.warning).toContain('cancelled');
    expect(recycleOffer(row('unpublished', null))?.state).toBe('unpublished');
    expect(recycleOffer(row('draft', null))).toBeNull();
    expect(recycleOffer(row('published', '2020-01-01T00:00:00Z', '2026-01-01T00:00:00Z'))).toBeNull();
  });
  it('gives all five record types an entry point into the bin', () => {
    const excerpt = read('src/pages/admin/excerpts/[id].astro');
    expect(excerpt).toContain('value="recycle_excerpt"');
    expect(excerpt).toContain('<DraftRowActions');
    expect(read('src/pages/admin/[collection]/[id].astro')).toContain('Move to recycle bin');
    expect(read('src/server/source-records.ts')).toContain("sourceCollections = ['authors', 'books', 'editions', 'topics']");
  });
});
