import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { applyBulkAction } from '../src/server/bulk-actions';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const OP = '10000000-0000-4000-8000-0000000000b1';
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const form = (items: string[], extra: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ admin_id: ADMIN, confirmed: 'yes', confirmation: 'DELETE', operation_id: OP, ...extra })) data.set(key, value);
  for (const item of items) data.append('item', item);
  return data;
};
const client = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as SupabaseClient<Database>;
const answering = (error: { code: string; message: string; details?: string } | null = null) => vi.fn(() => Promise.resolve({ data: null, error }));

describe('bulk permanent deletion', () => {
  it('sends the confirmation, the shown revisions and the operation identifier to one function', async () => {
    const rpc = answering();
    expect(await applyBulkAction(client(rpc), form([`excerpt:${id(1)}:3::`, `edition:${id(2)}:5::`]), ADMIN, 'purge')).toEqual({ ok: true, count: 2 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('admin_bulk_purge', { p_confirmation: 'DELETE', p_items: [{ type: 'excerpt', id: id(1), revision: 3 }, { type: 'edition', id: id(2), revision: 5 }], p_operation_id: OP });
  });

  it('refuses before any database call without confirmation, the typed word, a valid selection or the limit', async () => {
    const rpc = answering();
    const one = `topic:${id(1)}:1::`;
    const many = Array.from({ length: 101 }, (_, n) => `topic:${id(n)}:1::`);
    for (const data of [form([one], { confirmation: '' }), form([one], { confirmation: 'delete' }), form([one], { confirmed: '' }), form([one], { admin_id: OP }), form([]), form([one, one]), form(many)]) {
      expect((await applyBulkAction(client(rpc), data, ADMIN, 'purge')).ok).toBe(false);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect((await applyBulkAction(client(rpc), form(many.slice(0, 100)), ADMIN, 'purge')).ok).toBe(true);
  });

  it('says nothing was deleted only when the database refused, and names the record', async () => {
    for (const [code, text] of [['40001', 'nothing was deleted'], ['23503', 'outside the selection'], ['22023', 'Reload'], ['PGRST202', '20261203060110'], ['40P01', 'busy']] as const) {
      const result = await applyBulkAction(client(answering({ code, message: 'secret internals', details: id(1) })), form([`book:${id(1)}:1::`]), ADMIN, 'purge');
      expect(result).toMatchObject({ ok: false, recordId: id(1) });
      expect(result.ok ? '' : result.message).toContain(text);
      expect(JSON.stringify(result)).not.toContain('secret');
    }
    const lost = await applyBulkAction(client(answering({ code: '', message: 'fetch failed' })), form([`book:${id(1)}:1::`]), ADMIN, 'purge');
    expect(lost.ok ? '' : lost.message).toContain('could not be confirmed');
  });

  it('adds one function that deletes only through the single-record function', () => {
    const sql = readFileSync('supabase/migrations/20261203060110_bulk_purge.sql', 'utf8');
    expect(sql).toContain('security invoker');
    expect(sql).toContain('perform public.admin_purge_recycled(');
    expect(sql).not.toMatch(/delete from|update public\.|create table|alter table|create policy|drop /i);
    expect(sql).toContain('revoke all on function public.admin_bulk_purge(jsonb,text,uuid) from public, anon;');
  });
});
