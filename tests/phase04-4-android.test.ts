import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { APIContext, MiddlewareHandler } from 'astro';
import type { Database } from '../database.types';
import { AutosaveEngine, type SaveResponse } from '../src/lib/autosave/engine';
import { toSnapshot } from '../src/lib/autosave/snapshot';
import { createDraftTransport } from '../src/lib/autosave/transport';
import { authorizeAdministrator } from '../src/server/admin-auth';
import { createRequestMiddleware } from '../src/server/request-middleware';
import { createRequestSupabaseClient } from '../src/server/supabase';
import { recycleDraftFromForm, showsWorkingCopy, type EditorState } from '../src/server/working-drafts';

vi.mock('../src/server/supabase', () => ({ createRequestSupabaseClient: vi.fn() }));
const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const ID = '10000000-0000-4000-8000-000000000001';

interface Answers { user?: unknown; userError?: unknown; member?: unknown; memberError?: unknown; memberStatus?: number; touch?: unknown; touchError?: unknown; touchStatus?: number }
function supabase(answers: Answers) {
  const member = { select: () => member, eq: () => member, maybeSingle: () => Promise.resolve({ data: answers.member === undefined ? { user_id: ADMIN } : answers.member, error: answers.memberError ?? null, status: answers.memberStatus ?? 200 }) };
  vi.mocked(createRequestSupabaseClient).mockReturnValue({
    auth: {
      getUser: () => Promise.resolve({ data: { user: answers.user === undefined ? { id: ADMIN } : answers.user }, error: answers.userError ?? null }),
      mfa: { getAuthenticatorAssuranceLevel: () => Promise.resolve({ data: { currentLevel: 'aal2' }, error: null }) },
    },
    from: () => member,
    rpc: () => Promise.resolve({ data: answers.touch ?? true, error: answers.touchError ?? null, status: answers.touchStatus ?? 200 }),
  } as unknown as ReturnType<typeof createRequestSupabaseClient>);
  return authorizeAdministrator({} as APIContext);
}

describe('connection failure is not authentication expiry', () => {
  const offline = { name: 'AuthRetryableFetchError', status: 0 };

  it.each<[string, Answers]>([
    ['user lookup without a network', { user: null, userError: offline }],
    ['provider error', { user: null, userError: { name: 'AuthApiError', status: 503 } }],
    ['membership lookup', { member: null, memberError: { message: 'TypeError: fetch failed' }, memberStatus: 0 }],
    ['session touch', { touch: false, touchError: { message: 'TypeError: fetch failed' }, touchStatus: 0 }],
  ])('reports an unreachable %s as unavailable', async (_name, answers) => {
    expect(await supabase(answers)).toEqual({ authorized: false, reason: 'unavailable' });
  });

  it.each<[Answers, string]>([
    [{ user: null, userError: { name: 'AuthApiError', status: 401 } }, 'anonymous'],
    [{ user: null, userError: { name: 'AuthSessionMissingError', status: 400 } }, 'anonymous'],
    [{ member: null }, 'not-admin'],
    [{ touch: false }, 'expired'],
  ])('still refuses a definite %o', async (answers, reason) => {
    expect(await supabase(answers)).toEqual({ authorized: false, reason });
  });

  const request = (path: string) => {
    const url = new URL(`https://site${path}`);
    const context = { url, request: new Request(url), locals: {}, redirect: (location: string) => new Response(null, { status: 303, headers: { location } }) };
    const next = vi.fn(() => Promise.resolve(new Response('private')));
    const middleware = createRequestMiddleware(() => Promise.resolve({ authorized: false, reason: 'unavailable' }));
    return { run: async () => await middleware(context as unknown as Parameters<MiddlewareHandler>[0], next) as Response, next };
  };

  it.each(['/api/admin/session', '/admin/excerpts'])('answers %s with 503, never private content or a login redirect', async (path) => {
    const { run, next } = request(path);
    const response = await run();
    expect([response.status, response.headers.get('location'), response.headers.get('cache-control')]).toEqual([503, null, 'private, no-store']);
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps upstream failures retryable in the browser', async () => {
    const pending = { mutationId: ADMIN, snapshot: toSnapshot({ body: 'x' }), base: null, draft: null };
    const upstream = createDraftTransport('t', () => Promise.resolve(new Response(JSON.stringify({ error: 'upstream', message: 'Unreachable.' }), { status: 503 })));
    expect(await upstream.save(ID, ADMIN, pending)).toEqual({ ok: false, reason: 'offline', message: 'Unreachable.' });
    const network = createDraftTransport('t', () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await network.save(ID, ADMIN, pending)).toMatchObject({ ok: false, reason: 'offline' });
  });
});

describe('device persistence and reconnection', () => {
  beforeEach(() => { vi.useRealTimers(); });
  const engine = (responses: SaveResponse[], fail = false, session: { adminId: string } | null = { adminId: ADMIN }) => {
    const save = vi.fn(() => Promise.resolve(responses.shift() ?? { ok: true as const, base: 1, draft: 1 }));
    const instance = new AutosaveEngine({ adminId: ADMIN, excerptId: ID, snapshot: toSnapshot({}), base: null, draft: null, idleDelay: 60_000, persistDelay: 60_000,
      transport: { save, session: () => Promise.resolve(session) },
      store: { list: () => Promise.resolve([]), put: () => fail ? Promise.reject(new Error('no storage')) : Promise.resolve(), remove: () => Promise.resolve() } });
    return { instance, save };
  };

  it('claims a device copy only for confirmed, current content', async () => {
    const { instance } = engine([{ ok: false, reason: 'offline' }]);
    instance.change(toSnapshot({ body: 'a' }));
    expect(instance.state.deviceSaved).toBe(false);
    await instance.flush();
    expect(instance.state).toMatchObject({ status: 'device', deviceSaved: true });
    instance.change(toSnapshot({ body: 'ab' }));
    expect(instance.state.deviceSaved).toBe(false);
    instance.stop();
    const broken = engine([{ ok: false, reason: 'offline' }], true).instance;
    broken.change(toSnapshot({ body: 'a' }));
    await broken.flush();
    expect(broken.state).toMatchObject({ status: 'device', deviceSaved: false });
    broken.stop();
  });

  it('retries on reconnection without a button, after confirming a paused sign-in', async () => {
    for (const reason of ['offline', 'auth'] as const) {
      const { instance, save } = engine([{ ok: false, reason }]);
      instance.change(toSnapshot({ body: 'a' }));
      await instance.flush();
      expect(await instance.reconnect()).toBe('saved');
      expect(save).toHaveBeenCalledTimes(2);
      instance.stop();
    }
  });

  it('stays paused when the session is gone or belongs to someone else', async () => {
    for (const session of [null, { adminId: ID }]) {
      const { instance, save } = engine([{ ok: false, reason: 'auth' }], false, session);
      instance.change(toSnapshot({ body: 'a' }));
      await instance.flush();
      expect(await instance.reconnect()).toBe(session ? 'wrong-admin' : 'signin');
      expect(save).toHaveBeenCalledTimes(1);
      instance.stop();
    }
  });
});

describe('draft detail and recycling', () => {
  const state = (status: string, first: string | null = null) => ({ record: { status, first_published_at: first }, working: { snapshot: toSnapshot({}) }, topicIds: [], committed: false }) as unknown as EditorState;

  it('shows the working copy only for never-published drafts', () => {
    expect(showsWorkingCopy(state('draft'))).toBe(true);
    expect(showsWorkingCopy(state('unpublished'))).toBe(true);
    expect(showsWorkingCopy(state('published', '2026-01-01'))).toBe(false);
    expect(showsWorkingCopy(state('scheduled', '2027-01-01'))).toBe(false);
    expect(showsWorkingCopy(state('scheduled'))).toBe(false);
    expect(showsWorkingCopy(state('unpublished', '2026-01-01'))).toBe(false);
  });

  const client = (revisions: number, status = 'draft', error: unknown = null) => {
    const rpc = vi.fn(() => Promise.resolve({ data: null, error }));
    const from = (table: string) => {
      const result = table === 'excerpts' ? { data: { id: ID, status }, error: null } : table === 'content_revisions' ? { count: revisions, error: null } : { data: null, error: null };
      const chain = { select: () => chain, eq: () => table === 'excerpt_topics' ? Promise.resolve({ data: [], error: null }) : chain, maybeSingle: () => Promise.resolve(result), then: (done: (value: unknown) => unknown) => Promise.resolve(result).then(done) };
      if (table === 'content_revisions') { let filters = 0; chain.eq = () => (++filters === 2 ? Promise.resolve(result) : chain) as typeof chain; }
      return chain;
    };
    return { value: { from, rpc } as unknown as SupabaseClient<Database>, rpc };
  };
  const form = (confirmed = 'yes') => { const data = new FormData(); for (const [key, value] of Object.entries({ excerpt_id: ID, admin_id: ADMIN, revision: '3', draft_revision: '', confirmed })) data.set(key, value); return data; };

  it('chooses the recycle operation from server state and sends the displayed versions', async () => {
    const saved = client(2);
    expect((await recycleDraftFromForm(saved.value, form(), ADMIN)).ok).toBe(true);
    expect(saved.rpc).toHaveBeenCalledWith('admin_recycle_excerpt_draft', { p_id: ID, p_revision: 3, p_draft_revision: null });
    const fresh = client(0);
    await recycleDraftFromForm(fresh.value, form(), ADMIN);
    expect(fresh.rpc).toHaveBeenCalledWith('admin_delete_new_draft', { p_id: ID, p_draft_revision: null });
  });

  it('refuses unconfirmed, other-administrator and non-draft requests, and explains a missing migration', async () => {
    for (const [target, data, admin] of [[client(1), form(''), ADMIN], [client(1), form(), ID], [client(1, 'published'), form(), ADMIN]] as const) {
      expect((await recycleDraftFromForm(target.value, data, admin)).ok).toBe(false);
      expect(target.rpc).not.toHaveBeenCalled();
    }
    expect((await recycleDraftFromForm(client(1, 'draft', { code: 'PGRST202', message: 'missing' }).value, form(), ADMIN)).message).toContain('20261201040510');
  });

  it('adds only a recycle function, never permanent deletion', () => {
    const migration = readFileSync('supabase/migrations/20261201040510_excerpt_draft_recycle.sql', 'utf8');
    expect(migration).toContain('security invoker');
    expect(migration).toContain('private.is_admin_authorized()');
    expect(migration).not.toMatch(/delete from|drop\s|security definer|create (table|sequence)|alter table/i);
    const verification = readFileSync('supabase/tests/phase04_4b.sql', 'utf8');
    expect(verification).toMatch(/^rollback;$/m);
    expect(verification).toContain('REPLACE_WITH_EXISTING_ADMIN_USER_UUID');
  });
});
