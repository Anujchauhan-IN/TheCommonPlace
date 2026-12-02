import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { selectionHref } from '../src/lib/bulk';
import { applyBulkAction, loadSelectable, selectMode } from '../src/server/bulk-actions';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const OP = '10000000-0000-4000-8000-0000000000b1';
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const form = (items: string[], extra: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ admin_id: ADMIN, confirmed: 'yes', operation_id: OP, ...extra })) data.set(key, value);
  for (const item of items) data.append('item', item);
  return data;
};
const client = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as SupabaseClient<Database>;
const answering = (error: { code: string; message: string; details?: string } | null = null) => vi.fn(() => Promise.resolve({ data: null, error }));

describe('bulk actions', () => {
  it('sends the shown versions to one transactional function', async () => {
    const rpc = answering();
    expect(await applyBulkAction(client(rpc), form([`excerpt:${id(1)}:3:9:draft`, `excerpt:${id(2)}:1::published`, `author:${id(4)}:5::`]), ADMIN, 'recycle')).toEqual({ ok: true, count: 3 });
    expect(rpc).toHaveBeenCalledWith('admin_bulk_recycle', { p_items: [{ type: 'excerpt', id: id(1), revision: 3, draft_revision: 9, state: 'draft' }, { type: 'excerpt', id: id(2), revision: 1, draft_revision: null, state: 'published' }, { type: 'author', id: id(4), revision: 5 }], p_operation_id: OP });
    await applyBulkAction(client(rpc), form([`topic:${id(3)}:2::`]), ADMIN, 'restore');
    expect(rpc).toHaveBeenLastCalledWith('admin_bulk_restore', { p_items: [{ type: 'topic', id: id(3), revision: 2 }], p_operation_id: OP });
  });

  it('refuses unconfirmed, oversized, duplicate or malformed selections before any database call', async () => {
    const rpc = answering();
    const one = `excerpt:${id(1)}:1::draft`;
    for (const data of [form([one], { confirmed: '' }), form([one], { admin_id: OP }), form([]), form([one, one]), form([one, 'excerpt:nope:1::draft']), form([`excerpt:${id(2)}:1::`]), form([`edition:${id(2)}:1::`])]) {
      expect((await applyBulkAction(client(rpc), data, ADMIN, 'recycle')).ok).toBe(false);
    }
    const many = Array.from({ length: 101 }, (_, n) => `excerpt:${id(n)}:1::draft`);
    expect(await applyBulkAction(client(rpc), form(many), ADMIN, 'recycle')).toEqual({ ok: false, message: 'One action takes at most 100 records; 101 were selected. Nothing was changed.' });
    expect(rpc).not.toHaveBeenCalled();
    expect((await applyBulkAction(client(rpc), form(many.slice(0, 100)), ADMIN, 'recycle')).ok).toBe(true);
  });

  it('reports which record caused a whole refusal without leaking details', async () => {
    for (const [code, text] of [['40001', 'changed since'], ['23503', 'still recycled'], ['PGRST202', 'migration'], ['08006', 'Nothing was changed']] as const) {
      const result = await applyBulkAction(client(answering({ code, message: 'secret internals', details: id(1) })), form([`book:${id(1)}:1::`]), ADMIN, 'restore');
      expect(result.ok ? '' : result.message).toContain(text);
      expect(JSON.stringify(result)).not.toContain('secret');
    }
  });
});

describe('selection loading', () => {
  const loader = (total: number) => vi.fn((size: number = 20) => Promise.resolve({ total, items: Array.from({ length: Math.min(size, total) }) }));
  it('lists every match only within the limit and never truncates', async () => {
    const within = await loadSelectable('all', loader(100));
    expect(within).toMatchObject({ mode: 'all' });
    expect(within.listing.items).toHaveLength(100);
    const beyond = await loadSelectable('all', loader(101));
    expect(beyond.mode).toBe('page');
    expect(beyond.listing.items).toHaveLength(20);
  });
  it('keeps search and filters when entering or leaving selection', () => {
    const url = new URL('http://x/admin/excerpts?status=draft&q=a&page=3&recycled=2');
    expect(selectionHref(url, 'all')).toBe('/admin/excerpts?status=draft&q=a&select=all');
    expect(selectionHref(new URL('http://x/admin/recycle?select=all'), null)).toBe('/admin/recycle');
    expect(selectMode(new URL('http://x/?select=yes'))).toBeNull();
  });
});

describe('Phase 04.8 migration', () => {
  const sql = readFileSync('supabase/migrations/20261202040910_bulk_recycle_restore.sql', 'utf8');
  it('is additive, invoker-security, limited and narrowly granted', () => {
    expect(sql).not.toMatch(/alter table|create table|drop |truncate|security definer/i);
    expect(sql.match(/v_count > 100/g)).toHaveLength(2);
    expect(sql).toContain("values('20261202040910'");
    for (const signature of ['admin_bulk_recycle(jsonb,uuid)', 'admin_bulk_restore(jsonb,uuid)']) {
      expect(sql).toContain(`revoke all on function public.${signature} from public, anon`);
      expect(sql).toContain(`grant execute on function public.${signature} to authenticated`);
    }
  });
});
