import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../database.types';
import { ACTIVITY_PAGE_SIZE, describeActivity, listActivity } from '../src/server/activity-log';

const row = (action: string, entity_type: string | null = 'excerpt') => ({ id: 'a', action, entity_type, entity_id: 'e1', created_at: '2026-12-03T00:00:00Z' });

/** Records the calls so that column selection and paging can be asserted. */
function stub(total: number) {
  const calls: unknown[][] = [];
  const select = vi.fn((columns: string, options?: { head: boolean }) => {
    calls.push(['select', columns]);
    if (options?.head) return Promise.resolve({ count: total, error: null });
    const query = { order: () => query, range: (from: number, to: number) => { calls.push(['range', from, to]); return Promise.resolve({ data: [row('excerpt.committed')], error: null }); } };
    return query;
  });
  return { client: { from: () => ({ select }) } as unknown as SupabaseClient<Database>, calls };
}

describe('activity log', () => {
  it('pages newest first, clamps the page and never reads metadata or the actor', async () => {
    const { client, calls } = stub(45);
    const listing = await listActivity(client, new URL('http://x/admin/activity?page=99'));
    expect([listing.page, listing.pageCount, listing.total]).toEqual([3, 3, 45]);
    expect(calls).toContainEqual(['range', 2 * ACTIVITY_PAGE_SIZE, 3 * ACTIVITY_PAGE_SIZE - 1]);
    expect(calls.filter(([name]) => name === 'select').flatMap(([, columns]) => String(columns).split(','))).not.toContain('metadata');
    expect(JSON.stringify(calls)).not.toContain('actor_id');
    expect((await listActivity(stub(0).client, new URL('http://x/admin/activity?page=-2'))).page).toBe(1);
  });

  it('names actions and links only records that can still exist', () => {
    expect(describeActivity(row('excerpt.committed'))).toMatchObject({ label: 'Draft saved', href: '/admin/excerpts/e1' });
    expect(describeActivity(row('book.recycled', 'book'))).toMatchObject({ label: 'Book moved to the recycle bin', href: '/admin/books/e1' });
    expect(describeActivity(row('recycle.purged')).href).toBeNull();
    expect(describeActivity(row('bulk.purged', 'bulk')).href).toBeNull();
    expect(describeActivity(row('something.new', null))).toMatchObject({ label: 'something.new', href: null });
  });

  it('labels every action the database records', () => {
    for (const action of ['excerpt.created', 'excerpt.updated', 'excerpt.draft_created', 'excerpt.draft_discarded', 'excerpt.committed', 'excerpt.publication', 'excerpt.recycled', 'excerpt.restored', 'excerpt.restored_from_bin', 'recycle.purged', 'bulk.recycled', 'bulk.restored', 'bulk.purged', 'homepage.saved', 'settings.saved', 'edition.restored', 'topic.updated']) {
      expect(describeActivity(row(action)).label, action).not.toBe(action);
    }
  });

  it('is read-only', () => {
    const page = readFileSync('src/pages/admin/activity.astro', 'utf8');
    expect(page).toContain("status:405");
    expect(page).not.toContain('<form');
    expect(readFileSync('src/server/activity-log.ts', 'utf8')).not.toMatch(/\.(insert|update|delete|upsert|rpc)\(/);
  });
});

describe('access verification', () => {
  it('reads the token from a chunked session cookie without including it in errors', async () => {
    const { accessTokenFrom } = await import('../harness/e2e/access.ts');
    const value = `base64-${btoa(JSON.stringify({ access_token: 'header.payload.signature' })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    const chunks = [{ name: 'sb-ref-auth-token.1', value: value.slice(10) }, { name: 'sb-ref-auth-token.0', value: value.slice(0, 10) }, { name: 'sb-ref-auth-token-code-verifier', value: 'x' }];
    expect(accessTokenFrom(chunks, 'ref')).toBe('header.payload.signature');
    expect(() => accessTokenFrom([{ name: 'sb-ref-auth-token', value: 'base64-!!secret' }], 'ref')).toThrow(/^No access token/);
  });
});

describe('ended administrator sessions', () => {
  const sql = readFileSync('supabase/migrations/20261203090210_admin_session_no_revival.sql', 'utf8');

  it('are never revived by establishing again, and the sign-in page starts over', () => {
    expect(sql).toContain('on conflict(session_id) do nothing');
    expect(sql).not.toContain('revoked_at=null');
    expect(sql).toContain("errcode='55000'");
    expect(readFileSync('src/pages/admin/mfa.astro', 'utf8')).toContain("established.error?.code === '55000'");
  });
});
