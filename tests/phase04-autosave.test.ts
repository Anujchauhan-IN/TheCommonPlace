import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { APIContext } from 'astro';
import type { Database } from '../database.types';
import { AutosaveEngine, type EngineOptions, type SaveResponse, type Transport } from '../src/lib/autosave/engine';
import { classifyRecovery } from '../src/lib/autosave/recovery';
import { sameSnapshot, toSnapshot } from '../src/lib/autosave/snapshot';
import { bufferKey, ConcurrentWriteError, type DraftRecord, type DraftStore, type PendingSave } from '../src/lib/autosave/store';
import { createDraftTransport } from '../src/lib/autosave/transport';
import { POST } from '../src/pages/api/admin/excerpts/[id]/draft';
import { emptyExcerptValues, excerptValuesFromForm, provisionalSlug, saveExcerpt } from '../src/server/excerpt-records';
import { applyDraftRequest } from '../src/server/working-drafts';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const OTHER = '10000000-0000-4000-8000-0000000000a2';
const ID = '10000000-0000-4000-8000-000000000001';
const snap = (body: string) => toSnapshot({ body });

function memoryStore() {
  const records = new Map<string, DraftRecord>();
  const control: { failure: Error | null } = { failure: null };
  const guard = () => { if (control.failure) throw control.failure; };
  const store: DraftStore = {
    list: (adminId) => { guard(); return Promise.resolve([...records.values()].filter((record) => record.adminId === adminId)); },
    put: (record, expected) => Promise.resolve().then(() => {
      guard();
      const stored = records.get(record.key);
      if (stored && stored.stamp !== expected) throw new ConcurrentWriteError();
      records.set(record.key, structuredClone(record));
    }),
    remove: (key, expected) => Promise.resolve().then(() => { guard(); if (records.get(key)?.stamp === expected) records.delete(key); }),
  };
  return { store, records, control };
}

/** Applies the same version and retry rules as `admin_save_working_draft`. */
function fakeServer() {
  let sequence = 0;
  const state = { row: null as number | null, draft: null as { revision: number; snapshot: PendingSave['snapshot']; mutation: string } | null, writes: 0 };
  const apply = (request: PendingSave): SaveResponse => {
    if (state.draft?.mutation === request.mutationId) return { ok: true, base: state.row!, draft: state.draft.revision };
    if (state.row === null) { if (request.base !== null) return { ok: false, reason: 'conflict' }; state.row = 1; }
    else if (request.base !== state.row || request.draft !== (state.draft?.revision ?? null)) return { ok: false, reason: 'conflict' };
    state.draft = { revision: ++sequence, snapshot: request.snapshot, mutation: request.mutationId };
    state.writes += 1;
    return { ok: true, base: state.row, draft: sequence };
  };
  return { state, apply };
}

function setup(overrides: Partial<EngineOptions> = {}, server = fakeServer(), device = memoryStore()) {
  const requests: PendingSave[] = [];
  const behaviour: { next: Array<(request: PendingSave) => Promise<SaveResponse> | SaveResponse>; session: { adminId: string } | null } = { next: [], session: { adminId: ADMIN } };
  const transport: Transport = {
    save: async (_id, _admin, request) => { requests.push(structuredClone(request)); return (behaviour.next.shift() ?? server.apply)(request); },
    session: () => Promise.resolve(behaviour.session),
  };
  const engine = new AutosaveEngine({ adminId: ADMIN, excerptId: ID, snapshot: snap(''), base: null, draft: null, store: device.store, transport, ...overrides });
  const buffer = () => device.records.get(bufferKey(ADMIN, ID));
  return { engine, server, device, requests, behaviour, transport, buffer };
}
const lose = (server: ReturnType<typeof fakeServer>) => (request: PendingSave): SaveResponse => { server.apply(request); throw new Error('connection lost'); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('autosave ordering and idempotency', () => {
  it('buffers input quickly and saves after 1200ms idle', async () => {
    const { engine, requests, buffer } = setup();
    engine.change(snap('a'));
    await vi.advanceTimersByTimeAsync(300);
    expect(buffer()?.snapshot.body).toBe('a');
    expect(requests).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(900);
    expect(requests).toHaveLength(1);
    expect(engine.state.status).toBe('saved');
    expect(buffer()).toBeUndefined();
  });

  it('keeps one request in flight and sends only the latest queued content', async () => {
    const { engine, server, requests, behaviour, buffer } = setup();
    let release = () => {};
    behaviour.next.push((request) => new Promise<SaveResponse>((resolve) => { release = () => resolve(server.apply(request)); }));
    engine.change(snap('one'));
    await vi.advanceTimersByTimeAsync(1200);
    engine.change(snap('two'));
    engine.change(snap('three'));
    await vi.advanceTimersByTimeAsync(5000);
    void engine.save();
    expect(requests).toHaveLength(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    // The acknowledged snapshot is not the current generation, so the buffer stays.
    expect(buffer()?.snapshot.body).toBe('three');
    expect(engine.state.unsynced).toBe(true);
    await vi.advanceTimersByTimeAsync(1200);
    expect(requests.map((request) => request.snapshot.body)).toEqual(['one', 'three']);
    expect(requests[1]).toMatchObject({ base: 1, draft: 1 });
    expect(buffer()).toBeUndefined();
  });

  it('repeats the identical request after a lost response, then continues without a false conflict', async () => {
    const context = setup();
    context.behaviour.next.push(lose(context.server));
    context.engine.change(snap('one'));
    await vi.advanceTimersByTimeAsync(1200);
    expect(context.engine.state.status).toBe('device');
    expect(context.buffer()?.pending?.snapshot.body).toBe('one');
    context.engine.change(snap('two'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(context.requests[1]).toEqual(context.requests[0]);
    expect(context.requests.at(-1)?.snapshot.body).toBe('two');
    expect(context.server.state.writes).toBe(2);
    expect(context.engine.state.status).toBe('saved');
  });

  it('replays an unacknowledged creation after a restart without creating a second draft', async () => {
    const first = setup();
    first.behaviour.next.push(lose(first.server));
    first.engine.change(snap('new work'));
    await vi.advanceTimersByTimeAsync(1200);
    first.engine.stop();
    const record = first.buffer()!;
    const stored = first.server.state.draft!;
    expect(classifyRecovery(record, { snapshot: snap('older'), base: 1, draft: stored.revision, lastMutationId: stored.mutation })).toBe('resumable');
    const second = setup({ adopt: record, base: 1, draft: stored.revision }, first.server, first.device);
    await vi.advanceTimersByTimeAsync(5000);
    expect(second.requests[0]?.mutationId).toBe(record.pending?.mutationId);
    expect(first.server.state.writes).toBe(1);
    expect(second.buffer()).toBeUndefined();
  });

  it('flushes everything before an explicit submission and reports when it cannot', async () => {
    const context = setup();
    context.engine.change(snap('pending'));
    expect(await context.engine.flush()).toBe('saved');
    context.behaviour.next.push(() => ({ ok: false, reason: 'offline' }));
    context.engine.change(snap('more'));
    expect(await context.engine.flush()).toBe('device');
    expect(context.buffer()?.snapshot.body).toBe('more');
  });

  it('keeps an empty new excerpt on the device only', async () => {
    const context = setup();
    context.engine.change(toSnapshot({ title: 'Only a title' }));
    expect(await context.engine.flush()).toBe('empty');
    expect(context.requests).toHaveLength(0);
    expect(context.buffer()?.snapshot.title).toBe('Only a title');
    context.engine.stop();
  });
});

describe('conflicts, tabs, sessions and storage', () => {
  it('stops on a conflict and retains the local content through later edits', async () => {
    const context = setup({ base: 1, snapshot: snap('committed') });
    context.server.state.row = 2;
    context.engine.change(snap('mine'));
    await vi.advanceTimersByTimeAsync(1200);
    expect(context.engine.state.status).toBe('conflict');
    context.engine.change(snap('mine, continued'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(context.requests).toHaveLength(1);
    expect(context.server.state.draft).toBeNull();
    expect(context.buffer()).toMatchObject({ snapshot: { body: 'mine, continued' }, copy: true });
    expect(classifyRecovery(context.buffer()!, { snapshot: snap('theirs'), base: 2, draft: null, lastMutationId: null })).toBe('diverged');
  });

  it('keeps both buffers when two tabs write the same excerpt', async () => {
    const device = memoryStore(); const server = fakeServer();
    const offline = () => ({ ok: false, reason: 'offline' }) as const;
    const first = setup({}, server, device); const second = setup({}, server, device);
    first.behaviour.next.push(offline, offline, offline); second.behaviour.next.push(offline);
    first.engine.change(snap('first tab'));
    await vi.advanceTimersByTimeAsync(300);
    second.engine.change(snap('second tab'));
    await vi.advanceTimersByTimeAsync(300);
    expect([...device.records.values()].map((record) => record.snapshot.body).sort()).toEqual(['first tab', 'second tab']);
    expect(second.engine.state.status).toBe('conflict');
    expect(second.requests).toHaveLength(0);
    first.engine.stop(); second.engine.stop();
  });

  it('resumes after sign-in only for the same administrator', async () => {
    const context = setup();
    context.behaviour.next.push(() => ({ ok: false, reason: 'auth' }));
    context.engine.change(snap('kept'));
    await vi.advanceTimersByTimeAsync(1200);
    expect(context.engine.state.status).toBe('signin');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(context.requests).toHaveLength(1);
    context.behaviour.session = null;
    expect(await context.engine.resume()).toBe('signin');
    context.behaviour.session = { adminId: OTHER };
    expect(await context.engine.resume()).toBe('wrong-admin');
    expect(await context.engine.save()).toBe('wrong-admin');
    expect(context.requests).toHaveLength(1);
    expect(context.buffer()?.snapshot.body).toBe('kept');
    context.behaviour.session = { adminId: ADMIN };
    expect(await context.engine.resume()).toBe('saved');
    expect(context.requests[1]).toEqual(context.requests[0]);
  });

  it.each([['QuotaExceededError', 'full'], ['SecurityError', 'unavailable']])('warns on %s and still saves to the server', async (name, warning) => {
    const context = setup();
    context.device.control.failure = Object.assign(new Error(name), { name });
    context.engine.change(snap('text'));
    await vi.advanceTimersByTimeAsync(300);
    expect(context.engine.state.storage).toBe(warning);
    await vi.advanceTimersByTimeAsync(1200);
    expect(context.engine.state.status).toBe('saved');
    expect(context.server.state.draft?.snapshot.body).toBe('text');
  });

  it('classifies recovery from server versions, never device time', () => {
    const record: DraftRecord = { key: 'k', adminId: ADMIN, excerptId: ID, snapshot: snap('local'), base: 1, draft: 4, pending: null, copy: false, stamp: 's', savedAt: '1990-01-01T00:00:00Z' };
    const server = { snapshot: snap('server'), base: 1, draft: 4, lastMutationId: null };
    expect(classifyRecovery(record, server)).toBe('resumable');
    expect(classifyRecovery({ ...record, savedAt: '2999-01-01T00:00:00Z' }, { ...server, draft: 5 })).toBe('diverged');
    expect(classifyRecovery({ ...record, copy: true }, server)).toBe('diverged');
    expect(classifyRecovery(record, { ...server, snapshot: snap('local') })).toBe('same');
    expect(classifyRecovery({ ...record, base: null, draft: null }, { ...server, base: null, draft: null })).toBe('resumable');
  });

  it('treats newline and topic order differences as the same content', () => {
    expect(sameSnapshot(toSnapshot({ body: 'a\r\n\r\nb', topic_ids: ['2', '1'] }), toSnapshot({ body: 'a\n\nb', topic_ids: ['1', '2'] }))).toBe(true);
    const form = new FormData(); form.set('body', 'a\r\nb');
    expect(excerptValuesFromForm(form).body).toBe('a\nb');
  });
});

describe('draft transport and server contract', () => {
  const pending: PendingSave = { mutationId: OTHER, snapshot: snap('x'), base: null, draft: null };

  it.each([[401, { error: 'unauthorized' }, 'auth'], [403, { error: 'csrf' }, 'auth'], [403, { error: 'different-admin' }, 'wrong-admin'], [409, { error: 'conflict' }, 'conflict'], [400, { error: 'invalid' }, 'invalid'], [503, {}, 'offline']])('maps HTTP %s %o to %s', async (status, body, reason) => {
    const transport = createDraftTransport('token', () => Promise.resolve(new Response(JSON.stringify(body), { status })));
    expect(await transport.save(ID, ADMIN, pending)).toMatchObject({ ok: false, reason });
  });

  it('uses the refreshed CSRF token after sign-in', async () => {
    const sent: string[] = [];
    const transport = createDraftTransport('old', (url, init) => {
      if (url === '/api/admin/session') return Promise.resolve(new Response(JSON.stringify({ admin_id: ADMIN, csrf: 'new' })));
      sent.push(new Headers(init?.headers).get('x-csrf-token') ?? '');
      return Promise.resolve(new Response(JSON.stringify({ base: 1, draft: 2 })));
    });
    expect(await transport.session()).toEqual({ adminId: ADMIN });
    expect(await transport.save(ID, ADMIN, pending)).toEqual({ ok: true, base: 1, draft: 2 });
    expect(sent).toEqual(['new']);
  });

  const call = (body: unknown, headers: Record<string, string> = { origin: 'http://site', 'x-csrf-token': 'token' }) => POST({
    url: new URL(`http://site/api/admin/excerpts/${ID}/draft`), params: { id: ID }, locals: { administratorId: ADMIN, showAdministration: true },
    cookies: { get: () => ({ value: 'token' }) }, request: new Request(`http://site/api/admin/excerpts/${ID}/draft`, { method: 'POST', headers, body: JSON.stringify(body) }),
  } as unknown as APIContext);
  const body = { action: 'save', admin_id: ADMIN, mutation_id: OTHER, base: null, draft: null, snapshot: snap('x') };

  it('rejects cross-origin, missing-token, other-administrator and oversized requests', async () => {
    expect((await call(body, { origin: 'http://evil', 'x-csrf-token': 'token' })).status).toBe(403);
    expect((await call(body, { origin: 'http://site' })).status).toBe(403);
    const other = await call({ ...body, admin_id: OTHER });
    expect([other.status, await other.json()]).toEqual([403, { error: 'different-admin' }]);
    expect((await call({ ...body, snapshot: { ...snap('x'), title: 'a'.repeat(201) } })).status).toBe(400);
    expect((await call({ ...body, snapshot: { ...snap('x'), status: 'published' } })).status).toBe(400);
    const large = await call({ ...body, padding: 'a'.repeat(1024 * 1024) });
    expect(large.status).toBe(413);
    expect(large.headers.get('cache-control')).toBe('private, no-store');
  });

  it('calls only draft functions and maps database refusals', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: { base_revision: 1, draft_revision: 7 }, error: null }).mockResolvedValue({ data: null, error: { code: '40001', message: 'stale' } });
    const client = { rpc } as unknown as SupabaseClient<Database>;
    const request = { ...body, action: 'save' as const, snapshot: snap('x') };
    expect(await applyDraftRequest(client, ID, request)).toEqual({ status: 200, body: { base: 1, draft: 7 } });
    expect((await applyDraftRequest(client, ID, request)).status).toBe(409);
    await applyDraftRequest(client, ID, { action: 'discard', admin_id: ADMIN, draft: 7 });
    await applyDraftRequest(client, ID, { action: 'delete', admin_id: ADMIN, draft: 7 });
    expect(rpc.mock.calls.map((item) => item[0] as string)).toEqual(['admin_save_working_draft', 'admin_save_working_draft', 'admin_discard_working_draft', 'admin_delete_new_draft']);
  });

  it('commits with the mutation identifier and replaces a provisional slug', async () => {
    const chain = { select: () => chain, eq: () => chain, neq: () => chain, limit: () => Promise.resolve({ data: [], error: null }) };
    const rpc = vi.fn(() => Promise.resolve({ data: { id: ID, revision: 2 }, error: null }));
    const client = { from: () => chain, rpc } as unknown as SupabaseClient<Database>;
    const form = new FormData();
    for (const [key, value] of Object.entries({ ...emptyExcerptValues(), body: 'Body', title: 'A final title', slug: provisionalSlug(ID) })) if (typeof value === 'string') form.set(key, value);
    await saveExcerpt(client, form, { id: ID, revision: 1, draftRevision: 9, mutationId: OTHER });
    expect(rpc).toHaveBeenLastCalledWith('admin_commit_working_draft', expect.objectContaining({ p_id: ID, p_base_revision: 1, p_draft_revision: 9, p_mutation_id: OTHER, p_slug: 'a-final-title' }));
  });

  it('submits the same automatic slug when a commit is retried after its base becomes free', async () => {
    // This excerpt was saved as "title-2" while another held "title"; that other slug has since been released.
    let column = '';
    const chain = { select: (value: string) => { column = value; return chain; }, eq: () => chain, neq: () => chain, limit: () => Promise.resolve({ data: column === 'slug' ? [{ slug: 'a-title-2' }] : [], error: null }) };
    const rpc = vi.fn(() => Promise.resolve({ data: { id: ID, revision: 2 }, error: null }));
    const form = new FormData(); form.set('body', 'Body'); form.set('title', 'A title');
    await saveExcerpt({ from: () => chain, rpc } as unknown as SupabaseClient<Database>, form, { id: ID, revision: 1, draftRevision: 9, mutationId: OTHER });
    expect(rpc).toHaveBeenLastCalledWith('admin_commit_working_draft', expect.objectContaining({ p_slug: 'a-title-2' }));
  });

  it('defines append-only functions that never publish and never write an existing excerpt on autosave', () => {
    const migration = readFileSync('supabase/migrations/20261201040410_excerpt_working_drafts.sql', 'utf8');
    const autosave = migration.slice(migration.indexOf('function public.admin_save_working_draft'), migration.indexOf('function public.admin_commit_working_draft'));
    expect(autosave).not.toMatch(/update public\.excerpts\s+set|content_revisions|admin_record_source_revision/);
    expect(migration).not.toMatch(/security definer|service_role|publish_at|status\s*=\s*'(published|scheduled)'|drop\s+(table|column|function)/i);
    expect(migration.match(/security invoker/g)).toHaveLength(4);
    expect(migration.match(/if not private\.is_admin_authorized\(\)/g)).toHaveLength(4);
    const verification = readFileSync('supabase/tests/phase04_4.sql', 'utf8');
    expect(verification).toMatch(/^rollback;$/m);
    expect(verification.slice(verification.indexOf('\nrollback;') + 10)).not.toMatch(/\b(insert|update|delete|begin)\b/i);
    expect(verification).not.toMatch(/\bcommit\s*;/i);
    expect(verification).toContain('REPLACE_WITH_EXISTING_ADMIN_USER_UUID');
  });
});
