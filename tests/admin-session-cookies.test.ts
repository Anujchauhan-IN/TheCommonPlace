import type { APIContext } from 'astro';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_COOKIE_MAX_AGE, authCookieOptions, createRequestSupabaseClient } from '../src/server/supabase';

// The real Supabase library writes these cookies; only the network is replaced.
const REF = 'abcdefghijklmnopqrst';
const COOKIE = `sb-${REF}-auth-token`;
interface Written { value: string; options: Record<string, unknown> }

const encode = (value: object) => btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const user = { id: '10000000-0000-4000-8000-0000000000a1', aud: 'authenticated', email: 'admin@example.test', factors: [] };
const session = (name: string, expiresIn = 3600) => {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  return { access_token: `${encode({ alg: 'HS256' })}.${encode({ sub: user.id, exp: expiresAt, aal: 'aal2', amr: [], name })}.sig`, refresh_token: `refresh-${name}`, token_type: 'bearer', expires_in: expiresIn, expires_at: expiresAt, user };
};
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
const stored = (value: object) => `${COOKIE}=base64-${encode(value)}`;

function context(url: string, cookie = '') {
  const written = new Map<string, Written>();
  const value = {
    url: new URL(url),
    request: new Request(url, { headers: cookie ? { cookie } : {} }),
    cookies: { set: (name: string, content: string, options: Record<string, unknown>) => { written.set(name, { value: content, options }); } },
  } as unknown as APIContext;
  return { value, written };
}

const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  vi.stubEnv('PUBLIC_SUPABASE_URL', `https://${REF}.supabase.co`);
  vi.stubEnv('PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const address = new URL(input instanceof Request ? input.url : input);
    calls.push(`${address.pathname}${address.search}`);
    if (address.pathname === '/auth/v1/token') return json(session(address.searchParams.get('grant_type') === 'refresh_token' ? 'refreshed' : 'signed-in'));
    if (address.pathname === '/auth/v1/user') return json(user);
    if (address.pathname === '/auth/v1/logout') return Promise.resolve(new Response(null, { status: 204 }));
    if (address.pathname.endsWith('/verify')) return json(session('mfa'));
    if (address.pathname.endsWith('/challenge')) return json({ id: 'challenge', type: 'totp', expires_at: 0 });
    return json({});
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const protectedCookie = (cookie: Written | undefined, secure = true) => {
  expect(cookie?.options).toMatchObject({ httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: AUTH_COOKIE_MAX_AGE });
};

describe('administrator sign-in cookies', () => {
  it('last no longer than the twelve-hour administrator session the database allows', () => {
    expect(AUTH_COOKIE_MAX_AGE).toBe(43_200);
  });

  it('are HttpOnly, Secure and SameSite=Lax after a password sign-in', async () => {
    const { value, written } = context('https://digitalcommonplace.com/admin/login');
    const result = await createRequestSupabaseClient(value)!.auth.signInWithPassword({ email: user.email, password: 'password' });
    expect(result.error).toBeNull();
    await vi.waitFor(() => expect(written.get(COOKIE)).toBeDefined());
    protectedCookie(written.get(COOKIE));
  });

  it('keep the same protection when the session is refreshed', async () => {
    const { value, written } = context('https://digitalcommonplace.com/admin', stored(session('old', -60)));
    const { data } = await createRequestSupabaseClient(value)!.auth.getSession();
    expect(data.session?.refresh_token).toBe('refresh-refreshed');
    expect(calls.some((call) => call.includes('grant_type=refresh_token'))).toBe(true);
    await vi.waitFor(() => expect(written.get(COOKIE)).toBeDefined());
    protectedCookie(written.get(COOKIE));
  });

  it('keep the same protection when the second factor is verified', async () => {
    const { value, written } = context('https://digitalcommonplace.com/admin/mfa', stored(session('aal1')));
    const result = await createRequestSupabaseClient(value)!.auth.mfa.challengeAndVerify({ factorId: 'factor', code: '123456' });
    expect(result.error).toBeNull();
    await vi.waitFor(() => expect(written.get(COOKIE)).toBeDefined());
    protectedCookie(written.get(COOKIE));
  });

  it('are still removed by signing out', async () => {
    const { value, written } = context('https://digitalcommonplace.com/admin/logout', stored(session('active')));
    const { error } = await createRequestSupabaseClient(value)!.auth.signOut();
    // The service answers 204 with no body; the app's fetch wrapper must pass that through, or the cookie is never removed.
    expect(error).toBeNull();
    await vi.waitFor(() => expect(written.get(COOKIE)).toBeDefined());
    expect(written.get(COOKIE)).toMatchObject({ value: '', options: { maxAge: 0, httpOnly: true, secure: true, path: '/' } });
  });

  it('are Secure in production whatever address the request shows, and usable over http only in development', () => {
    const url = new URL('http://localhost:4321/admin');
    expect(authCookieOptions({}, url).secure).toBe(false);
    vi.stubEnv('PROD', true);
    expect(authCookieOptions({}, url).secure).toBe(true);
  });

  it('cannot be weakened by the options the library passes in', () => {
    expect(authCookieOptions({ httpOnly: false, secure: false, sameSite: 'none', maxAge: 400 * 24 * 60 * 60 }, new URL('https://x.example/')))
      .toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', maxAge: AUTH_COOKIE_MAX_AGE });
  });
});
