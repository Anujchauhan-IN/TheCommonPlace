import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { toSnapshot } from '../src/lib/autosave/snapshot';
import { actionAllowed, actionSet, contentActions, describeState, effectiveState, formatIst, isoToIstInput, istInputToIso, publicPath, type EffectiveState } from '../src/lib/publication/state';
import { provisionalSlug } from '../src/server/excerpt-records';
import { applyPublicationRequest, publicationRequestSchema, type PublicationRequest } from '../src/server/publication';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const ID = '10000000-0000-4000-8000-000000000001';
const OP = '10000000-0000-4000-8000-0000000000b1';
const NOW = Date.parse('2026-12-02T10:00:00Z');
const past = '2026-12-01T10:00:00.000Z';
const future = '2026-12-10T10:00:00.000Z';

describe('effective publication state', () => {
  it('treats a due schedule as published and a recycled record as recycled', () => {
    expect(effectiveState({ status: 'scheduled', publish_at: past, deleted_at: null }, NOW)).toBe('published');
    expect(effectiveState({ status: 'scheduled', publish_at: future, deleted_at: null }, NOW)).toBe('scheduled');
    expect(effectiveState({ status: 'published', publish_at: past, deleted_at: null }, NOW)).toBe('published');
    expect(effectiveState({ status: 'published', publish_at: future, deleted_at: null }, NOW)).toBe('scheduled');
    expect(effectiveState({ status: 'draft', publish_at: null, deleted_at: null }, NOW)).toBe('draft');
    expect(effectiveState({ status: 'unpublished', publish_at: past, deleted_at: null }, NOW)).toBe('unpublished');
    expect(effectiveState({ status: 'published', publish_at: past, deleted_at: past }, NOW)).toBe('recycled');
  });

  it('reads a just-published record as live although the database stamped it after the reading clock', () => {
    const stamped = new Date(NOW + 900).toISOString();
    expect(effectiveState({ status: 'published', publish_at: stamped, deleted_at: null }, NOW)).toBe('published');
    expect(effectiveState({ status: 'scheduled', publish_at: stamped, deleted_at: null }, NOW)).toBe('scheduled');
  });

  it('offers exactly the approved actions for each state', () => {
    const summary = (state: EffectiveState) => { const set = actionSet(state); return set && [set.primary, ...set.menu]; };
    expect(summary('draft')).toEqual(['publish_now', 'schedule']);
    expect(summary('scheduled')).toEqual(['publish_now', 'reschedule', 'update_scheduled', 'return_to_draft']);
    expect(summary('published')).toEqual(['publish_changes', 'unpublish']);
    expect(summary('unpublished')).toEqual(['publish_now', 'schedule', 'return_to_draft']);
    expect(actionSet('recycled')).toBeNull();
  });

  it('never allows rescheduling or scheduling an effectively published excerpt', () => {
    for (const action of ['reschedule', 'schedule', 'publish_now', 'return_to_draft'] as const) expect(actionAllowed('published', action)).toBe(false);
    expect(actionAllowed('scheduled', 'reschedule')).toBe(true);
  });

  it('mirrors the database function', () => {
    const sql = readFileSync('supabase/migrations/20261202040610_excerpt_publication.sql', 'utf8');
    expect(sql).toContain("when p_status in ('published','scheduled') and p_publish_at is not null and p_publish_at <= now() then 'published'");
    expect(sql).toContain("when p_deleted_at is not null then 'recycled'");
  });
});

describe('administration time', () => {
  it('converts IST input to UTC and back without daylight-saving drift', () => {
    expect(istInputToIso('2026-12-10T09:00')).toBe('2026-12-10T03:30:00.000Z');
    expect(istInputToIso('2026-07-01T00:15')).toBe('2026-06-30T18:45:00.000Z');
    expect(isoToIstInput('2026-12-10T03:30:00.000Z')).toBe('2026-12-10T09:00');
    expect(istInputToIso('2026-02-30T10:00')).toBeNull();
    expect(istInputToIso('tomorrow')).toBeNull();
    expect(formatIst('2026-12-10T03:30:00.000Z')).toMatch(/9:30?0? ?am IST$|9:00 am IST$/i);
    expect(describeState('scheduled', future)).toMatch(/^Scheduled for .* IST$/);
    expect(publicPath('a b')).toBe('/excerpts/a%20b');
  });
});

describe('publication request schema', () => {
  const base = { action: 'publish_now', admin_id: ADMIN, operation_id: OP, expected_state: 'draft', base: 1, draft: null, publish_at: null };
  it('requires a time for schedules and forbids one elsewhere', () => {
    expect(publicationRequestSchema.safeParse(base).success).toBe(true);
    expect(publicationRequestSchema.safeParse({ ...base, action: 'schedule' }).success).toBe(false);
    expect(publicationRequestSchema.safeParse({ ...base, action: 'schedule', publish_at: future }).success).toBe(true);
    expect(publicationRequestSchema.safeParse({ ...base, action: 'reschedule', expected_state: 'scheduled', publish_at: future }).success).toBe(true);
    expect(publicationRequestSchema.safeParse({ ...base, publish_at: future }).success).toBe(false);
    expect(publicationRequestSchema.safeParse({ ...base, expected_state: 'recycled' }).success).toBe(false);
    expect(publicationRequestSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(publicationRequestSchema.safeParse({ ...base, operation_id: 'not-a-uuid' }).success).toBe(false);
  });
});

interface World { record: Record<string, unknown>; draft?: { snapshot: Record<string, unknown>; base_revision: number; draft_revision: number } | null; topics?: string[] }
function fakeClient(world: World, outcome: { data?: unknown; error?: { code?: string; message: string } | null } = {}) {
  const rpc = vi.fn(() => Promise.resolve({ data: outcome.data ?? null, error: outcome.error ?? null }));
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    const result = () => table === 'excerpt_topics' ? { data: (world.topics ?? []).map((topic_id) => ({ topic_id })), error: null }
      : table === 'content_revisions' ? { count: 1, data: null, error: null } : { data: [], error: null };
    for (const method of ['select', 'eq', 'neq', 'is', 'in', 'limit']) chain[method] = () => chain;
    chain.maybeSingle = () => Promise.resolve(table === 'excerpts' ? { data: world.record, error: null } : { data: world.draft ?? null, error: null });
    chain.then = (resolve: (value: unknown) => unknown) => resolve(result());
    return chain;
  };
  return { client: { from, rpc } as unknown as SupabaseClient<Database>, rpc };
}
const record = (overrides: Record<string, unknown> = {}) => ({ id: ID, slug: 'a-slug', title: null, body: 'Committed', status: 'draft', publish_at: null, first_published_at: null, deleted_at: null, revision: 3, author_id: null, book_id: null, edition_id: null, chapter: null, page_reference: null, source_url: null, context: null, seo_title: null, seo_description: null, classification: null, source_title: null, source_date_label: null, ...overrides });
const working = (body = 'Working text', overrides: Record<string, string> = {}) => ({ snapshot: toSnapshot({ body, slug: 'a-slug', ...overrides }), base_revision: 3, draft_revision: 11 });
const request = (overrides: Partial<PublicationRequest> = {}): PublicationRequest => ({ action: 'publish_now', admin_id: ADMIN, operation_id: OP, expected_state: 'draft', base: 3, draft: 11, publish_at: null, ...overrides });
const saved = (overrides: Record<string, unknown> = {}) => ({ data: record({ status: 'published', publish_at: new Date(NOW).toISOString(), revision: 4, ...overrides }) });

describe('applying a publication request', () => {
  it('applies the confirmed working draft through one database call and offers the public link', async () => {
    const { client, rpc } = fakeClient({ record: record(), draft: working() }, saved());
    const result = await applyPublicationRequest(client, ID, request(), NOW);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ ok: true, state: 'published', slug: 'a-slug', public_path: '/excerpts/a-slug', revision: 4 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('admin_publish_excerpt', { p_id: ID, p_action: 'publish_now', p_operation_id: OP, p_expected_state: 'draft', p_base_revision: 3, p_draft_revision: 11, p_publish_at: null, p_slug: 'a-slug' });
  });

  it('offers the public link when the database time is later than the request time', async () => {
    const { client } = fakeClient({ record: record(), draft: working() }, saved({ publish_at: new Date(NOW + 900).toISOString() }));
    expect((await applyPublicationRequest(client, ID, request(), NOW)).body).toMatchObject({ state: 'published', public_path: '/excerpts/a-slug' });
  });

  it('keeps every optional field optional', async () => {
    const { client, rpc } = fakeClient({ record: record(), draft: working('Only a passage', { slug: '' }) }, saved());
    expect((await applyPublicationRequest(client, ID, request(), NOW)).status).toBe(200);
    expect(rpc).toHaveBeenCalled();
  });

  it('derives a permanent slug for a provisional one', async () => {
    const { client, rpc } = fakeClient({ record: record({ slug: provisionalSlug(ID) }), draft: working('Body', { slug: provisionalSlug(ID), title: 'A Title' }) }, saved({ slug: 'a-title' }));
    await applyPublicationRequest(client, ID, request(), NOW);
    expect(rpc).toHaveBeenCalledWith('admin_publish_excerpt', expect.objectContaining({ p_slug: 'a-title' }));
  });

  it('publishes the committed version when there are no working changes', async () => {
    const { client, rpc } = fakeClient({ record: record(), draft: null }, saved());
    await applyPublicationRequest(client, ID, request({ draft: null }), NOW);
    expect(rpc).toHaveBeenCalledWith('admin_publish_excerpt', expect.objectContaining({ p_draft_revision: null, p_slug: 'a-slug' }));
  });

  it('refuses a confirmation bound to an older snapshot or revision without calling the database', async () => {
    for (const changed of [{ draft: 10 }, { draft: null }, { base: 2 }]) {
      const { client, rpc } = fakeClient({ record: record(), draft: working() });
      const result = await applyPublicationRequest(client, ID, request(changed), NOW);
      expect(result).toMatchObject({ status: 409, body: { error: 'conflict' } });
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it('rechecks the effective state: a schedule that came due cannot be rescheduled or updated as scheduled', async () => {
    const due = record({ status: 'scheduled', publish_at: past, first_published_at: past });
    for (const [action, expected] of [['reschedule', 'scheduled'], ['reschedule', 'published'], ['update_scheduled', 'scheduled'], ['schedule', 'published']] as const) {
      const { client, rpc } = fakeClient({ record: due, draft: working() });
      const result = await applyPublicationRequest(client, ID, request({ action, expected_state: expected, publish_at: action === 'update_scheduled' ? null : future }), NOW);
      expect(result.status).toBe(409);
      expect(rpc).not.toHaveBeenCalled();
    }
    const { client, rpc } = fakeClient({ record: due, draft: working() }, saved({ status: 'published', publish_at: past }));
    const result = await applyPublicationRequest(client, ID, request({ action: 'publish_changes', expected_state: 'published' }), NOW);
    expect(result.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('admin_publish_excerpt', expect.objectContaining({ p_action: 'publish_changes', p_expected_state: 'published' }));
  });

  it('never changes the address of a live excerpt', async () => {
    const live = record({ status: 'published', publish_at: past, first_published_at: past });
    const { client, rpc } = fakeClient({ record: live, draft: working('Edited', { slug: 'another-slug' }) });
    expect((await applyPublicationRequest(client, ID, request({ action: 'publish_changes', expected_state: 'published' }), NOW)).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
    // A blank (automatic) slug keeps the live address instead of regenerating it from a changed title.
    const kept = fakeClient({ record: live, draft: working('Edited', { slug: '', title: 'A Different Title' }) }, saved({ publish_at: past }));
    await applyPublicationRequest(kept.client, ID, request({ action: 'publish_changes', expected_state: 'published' }), NOW);
    expect(kept.rpc).toHaveBeenCalledWith('admin_publish_excerpt', expect.objectContaining({ p_slug: 'a-slug' }));
  });

  it('rejects an incomplete excerpt and a past schedule before the database is touched', async () => {
    const empty = fakeClient({ record: record(), draft: working('') });
    expect(await applyPublicationRequest(empty.client, ID, request(), NOW)).toMatchObject({ status: 400, body: { error: 'invalid' } });
    const early = fakeClient({ record: record(), draft: working() });
    expect(await applyPublicationRequest(early.client, ID, request({ action: 'schedule', publish_at: past }), NOW)).toMatchObject({ status: 400 });
    expect(empty.rpc).not.toHaveBeenCalled();
    expect(early.rpc).not.toHaveBeenCalled();
  });

  it('leaves working changes alone for state-only changes', async () => {
    const { client, rpc } = fakeClient({ record: record({ status: 'published', publish_at: past, first_published_at: past }), draft: working() }, { data: record({ status: 'unpublished', publish_at: past, revision: 4 }) });
    const result = await applyPublicationRequest(client, ID, request({ action: 'unpublish', expected_state: 'published' }), NOW);
    expect(result.body).toMatchObject({ state: 'unpublished', public_path: null });
    expect(rpc).toHaveBeenCalledWith('admin_set_excerpt_state', { p_id: ID, p_action: 'unpublish', p_operation_id: OP, p_expected_state: 'published', p_base_revision: 3, p_publish_at: null });
  });

  it('answers recycled and missing excerpts without publishing', async () => {
    const recycled = fakeClient({ record: record({ deleted_at: past }), draft: working() });
    expect((await applyPublicationRequest(recycled.client, ID, request(), NOW)).status).toBe(409);
    expect(recycled.rpc).not.toHaveBeenCalled();
  });

  it('maps database refusals to safe answers', async () => {
    const cases: Array<[{ code?: string; message: string }, number, string]> = [
      [{ code: '40001', message: 'state changed' }, 409, 'state-changed'], [{ code: '40001', message: 'stale draft' }, 409, 'conflict'],
      [{ code: '55000', message: 'action not available' }, 409, 'protected'], [{ code: '23503', message: 'author unavailable' }, 409, 'unavailable'],
      [{ code: 'PGRST202', message: 'missing' }, 409, 'migration'], [{ code: '22023', message: 'operation identifier reused' }, 409, 'conflict'],
      [{ code: '42501', message: 'not authorized' }, 401, 'unauthorized'], [{ code: '08006', message: 'connection' }, 503, 'unavailable'],
    ];
    for (const [error, status, code] of cases) {
      const { client } = fakeClient({ record: record(), draft: working() }, { error });
      expect(await applyPublicationRequest(client, ID, request(), NOW)).toMatchObject({ status, body: { error: code } });
    }
  });

  it('classifies content actions as the ones that apply the working draft', () => {
    expect([...contentActions].sort()).toEqual(['publish_changes', 'publish_now', 'schedule', 'update_scheduled']);
  });
});

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => { const path = join(directory, name); return statSync(path).isDirectory() ? sources(path) : /\.(ts|astro)$/.test(name) ? [path] : []; });
}

describe('publication is explicit only', () => {
  const files = sources('src');
  it('is reachable from no autosave, recovery or reconnection code', () => {
    const callers = files.filter((file) => /admin_publish_excerpt|admin_set_excerpt_state/.test(readFileSync(file, 'utf8'))).map((file) => file.replaceAll('\\', '/'));
    expect(callers).toEqual(['src/server/publication.ts']);
    for (const file of ['src/lib/autosave/engine.ts', 'src/lib/autosave/transport.ts', 'src/lib/autosave/recovery.ts', 'src/lib/autosave/store.ts', 'src/server/working-drafts.ts', 'src/pages/api/admin/excerpts/[id]/draft.ts']) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/publication|publish_|admin_publish/);
    }
  });

  it('starts publication only from a user click in the dialog, with a stable operation identifier', () => {
    const client = readFileSync('src/lib/publication/client.ts', 'utf8');
    expect(client).toContain("addEventListener('click'");
    expect(client).not.toMatch(/addEventListener\('(online|visibilitychange|focus|pageshow)'|setInterval|setTimeout/);
    expect(client).toContain('operation.key !== key');
    const binding = readFileSync('src/lib/autosave/editor-binding.ts', 'utf8');
    const reconnect = binding.slice(binding.indexOf('const reconnect'), binding.indexOf('const reconnect') + 200);
    expect(reconnect).not.toMatch(/publish/i);
  });

  it('keeps the publication endpoint same-origin, CSRF-checked, size-limited and administrator-bound', () => {
    const route = readFileSync('src/pages/api/admin/excerpts/[id]/publication.ts', 'utf8');
    expect(route).toContain('verifySameOrigin');
    expect(route).toContain('verifyCsrfToken');
    expect(route).toContain('MAXIMUM_BYTES');
    expect(route).toContain('locals.administratorId');
    expect(route).toContain("'cache-control': 'private, no-store'");
  });

  it('serves due scheduled content without a job or a stale cache', () => {
    const migration = readFileSync('supabase/migrations/20261129030300_authorization_and_publication.sql', 'utf8');
    expect(migration).toContain('publish_at <= now()');
    expect(migration).toContain('create policy excerpts_public_read');
    expect(readFileSync('src/layouts/BaseLayout.astro', 'utf8')).toContain("'Cache-Control', 'no-store'");
    expect(readFileSync('supabase/migrations/20261202040610_excerpt_publication.sql', 'utf8')).not.toMatch(/pg_cron|cron\.schedule/);
  });
});

describe('Phase 04.5 migration', () => {
  const sql = readFileSync('supabase/migrations/20261202040610_excerpt_publication.sql', 'utf8');
  it('is additive, invoker-security and narrowly granted', () => {
    expect(sql).not.toMatch(/drop |alter table|create table|delete from public\.(excerpts|authors|books)\b|truncate/i);
    expect(sql.match(/security invoker/g)?.length).toBe(2);
    expect(sql).not.toMatch(/security definer/);
    expect(sql).toContain('revoke all on function public.admin_publish_excerpt(uuid,text,uuid,text,bigint,bigint,timestamptz,text) from public, anon');
    expect(sql).toContain('grant execute on function public.admin_set_excerpt_state(uuid,text,uuid,text,bigint,timestamptz) to authenticated');
    expect(sql).toContain("values('20261202040610'");
  });
  it('rechecks authorization, state, revisions and the confirmed snapshot under the per-excerpt lock', () => {
    for (const fragment of ['private.is_admin_authorized()', 'pg_advisory_xact_lock', "raise exception 'state changed'", "raise exception 'stale revision'", "raise exception 'stale draft'", "raise exception 'excerpt unavailable'", 'for update']) expect(sql).toContain(fragment);
    expect(sql).toContain("(p_action='reschedule' and v_state='scheduled')");
    expect(sql).toContain("raise exception 'the slug cannot change while published'");
  });
});
