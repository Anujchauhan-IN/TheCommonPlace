import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { authorizeAdministrator } from '../src/server/admin-auth';
import { createRequestMiddleware } from '../src/server/request-middleware';
import { buildContentExport, EXPORT_TABLES, exportResponse, NEVER_EXPORTED } from '../src/server/content-export';

const empty = () => Object.fromEntries(EXPORT_TABLES.map((name) => [name, [] as unknown[]]));
const client = (data: unknown, error: { code: string; message: string } | null = null) => ({ rpc: vi.fn(() => Promise.resolve({ data, error })) }) as unknown as SupabaseClient<Database>;
const sql = readFileSync('supabase/migrations/20261202041010_content_export.sql', 'utf8');

const session = vi.hoisted(() => ({ user: true, aal: 'aal2', member: true, active: true }));
vi.mock('../src/server/supabase', () => ({
  createRequestSupabaseClient: () => {
    const query = { select: () => query, eq: () => query, maybeSingle: () => Promise.resolve({ data: session.member ? { user_id: 'u' } : null, error: null, status: 200 }) };
    return {
      auth: { getUser: () => Promise.resolve({ data: { user: session.user ? { id: 'u' } : null }, error: null }), mfa: { getAuthenticatorAssuranceLevel: () => Promise.resolve({ data: { currentLevel: session.aal }, error: null }) } },
      from: () => query,
      rpc: () => Promise.resolve({ data: session.active, error: null, status: 200 }),
    };
  },
}));

describe('export authorization', () => {
  const request = async (state: Partial<typeof session>) => {
    Object.assign(session, { user: true, aal: 'aal2', member: true, active: true }, state);
    const next = vi.fn(() => Promise.resolve(new Response('file')));
    const url = new URL('http://x/admin/export');
    const context = { url, request: new Request(url, { method: 'POST' }), locals: {}, redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }) };
    const response = await createRequestMiddleware(authorizeAdministrator)(context as never, next) as Response;
    return { reached: next.mock.calls.length > 0, location: response.headers.get('location') };
  };
  it('refuses anonymous, AAL1, non-administrator and inactive sessions before the page runs', async () => {
    expect(await request({ user: false })).toEqual({ reached: false, location: '/admin/login' });
    expect(await request({ aal: 'aal1' })).toEqual({ reached: false, location: '/admin/mfa' });
    expect(await request({ member: false })).toEqual({ reached: false, location: '/admin/login' });
    expect(await request({ active: false })).toEqual({ reached: false, location: '/admin/login' });
    expect(await request({})).toEqual({ reached: true, location: null });
  });
});

describe('content export', () => {
  it('produces a versioned UTF-8 JSON download that reads back unchanged', async () => {
    const data = { ...empty(), excerpts: [{ id: 'a', body: 'Zoë — नमस्ते\n\n"quoted"', deleted_at: null, revision: 3 }] };
    const result = await buildContentExport(client(data), new Date('2026-12-02T10:20:30.456Z'));
    if (!result.ok) throw new Error(result.message);
    expect(result.filename).toBe('commonplace-export-2026-12-02T10-20-30Z.json');
    const response = exportResponse(result);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="${result.filename}"`);
    expect(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await response.arrayBuffer()))).toEqual({ format: 'commonplace-export', schema_version: 1, exported_at: '2026-12-02T10:20:30.456Z', data });
  });

  it('creates no file when anything is missing, unexpected or refused', async () => {
    const missing = empty();
    delete missing.content_revisions;
    for (const data of [null, missing, { ...empty(), admin_sessions: [] }]) expect((await buildContentExport(client(data))).ok).toBe(false);
    const failed = await buildContentExport(client(null, { code: '42501', message: 'secret internals' }));
    expect(failed).toEqual({ ok: false, message: 'Your administrator session is no longer authorized.' });
  });

  it('fails safely when the database cannot be reached or a section is not a list', async () => {
    for (const result of [await buildContentExport(client(null, { code: '57014', message: 'statement timeout' })), await buildContentExport(client({ ...empty(), excerpts: null }))]) {
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('body');
    }
  });

  it('accounts for every public table, as exported or deliberately excluded', () => {
    const types = readFileSync('database.types.ts', 'utf8');
    const publicSchema = types.slice(types.indexOf('  public: {'));
    const section = publicSchema.slice(publicSchema.indexOf('Tables: {'), publicSchema.indexOf('Views: {'));
    const tables = [...section.matchAll(/^ {6}(\w+): \{$/gm)].map((match) => match[1]);
    expect(tables.sort()).toEqual([...EXPORT_TABLES, ...NEVER_EXPORTED].sort());
    for (const name of EXPORT_TABLES) expect(sql).toContain(`from public.${name} t`);
    for (const name of NEVER_EXPORTED) expect(sql).not.toContain(`public.${name}`);
  });

  it('is read-only, authorized, additive and posted from a protected page', () => {
    expect(sql).toMatch(/stable\s+security invoker/);
    expect(sql).not.toMatch(/alter table|create table|drop |truncate|delete from|update public|security definer/i);
    expect(sql).toContain('private.is_admin_authorized()');
    expect(sql).toContain('revoke all on function public.admin_export_content() from public, anon');
    const page = readFileSync('src/pages/admin/export.astro', 'utf8');
    for (const guard of ['verifySameOrigin', 'verifyCsrfToken', "'private, no-store'"]) expect(page).toContain(guard);
    expect(page).not.toMatch(/type="file"/);
  });
});
