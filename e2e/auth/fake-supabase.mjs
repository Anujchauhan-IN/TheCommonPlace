/**
 * A stand-in for the parts of Supabase the administrator sign-in uses, loaded into the test server with `node --import`.
 * It replaces `fetch` for one made-up project address and refuses every other host except this machine, so the tests
 * cannot reach a real project. It is not Supabase: it proves what the application does with these answers, nothing more.
 * Tests steer it through a small control server on 127.0.0.1.
 */
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import process from 'node:process';
import { URL } from 'node:url';

const { Request, Response } = globalThis;

const HOST = 'zzzzzzzzzzzzzzzzzzzz.supabase.co';
const USER_ID = '10000000-0000-4000-8000-0000000000a1';
const FACTOR_ID = '20000000-0000-4000-8000-0000000000f1';
const EMAIL = 'admin@example.test';
const PASSWORD = 'Correct-horse-battery-9!';
const TOTP = '123456';
let state;
const reset = () => {
  state = { password: PASSWORD, accessTtl: 3600, sessions: new Map(), refresh: new Map(), recovery: new Set(), admin: new Map(), mail: [], calls: [], blocked: [] };
};
reset();

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const user = () => ({
  id: USER_ID, aud: 'authenticated', role: 'authenticated', email: EMAIL, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
  factors: [{ id: FACTOR_ID, factor_type: 'totp', status: 'verified', friendly_name: 'The Commonplace administrator', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }],
});
function issue(session) {
  const now = Math.floor(Date.now() / 1000);
  const refresh = `refresh-${randomUUID()}`;
  state.refresh.set(refresh, session.id);
  const payload = { sub: USER_ID, session_id: session.id, aal: session.aal, amr: [], iat: now, exp: now + state.accessTtl, jti: randomUUID() };
  return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.c2ln`, refresh_token: refresh, token_type: 'bearer', expires_in: state.accessTtl, expires_at: payload.exp, user: user() };
}
const newSession = () => { const session = { id: randomUUID(), aal: 'aal1', revoked: false }; state.sessions.set(session.id, session); return session; };
function bearer(request) {
  const part = (request.headers.get('authorization') ?? '').split('.')[1];
  if (!part) return null;
  const payload = JSON.parse(Buffer.from(part, 'base64url').toString());
  const session = state.sessions.get(payload.session_id);
  return session && !session.revoked && payload.exp > Date.now() / 1000 ? { session, aal: payload.aal } : null;
}

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const refuse = (status, code, message = code) => json({ code, error_code: code, message, msg: message }, status, { 'x-supabase-api-version': '2024-01-01' });
const empty = () => new Response(null, { status: 204 });

async function auth(path, url, request, body) {
  if (path === 'token') {
    if (url.searchParams.get('grant_type') === 'password') return body.email === EMAIL && body.password === state.password ? json(issue(newSession())) : refuse(400, 'invalid_credentials', 'Invalid login credentials');
    const session = state.sessions.get(state.refresh.get(body.refresh_token));
    return session && !session.revoked ? json(issue(session)) : refuse(400, 'refresh_token_not_found');
  }
  if (path === 'recover') {
    // The email the real service would send is recorded; the tests build its link as the documented template does.
    if (body.email === EMAIL) {
      const token = `recovery${randomUUID().replaceAll('-', '')}`;
      state.recovery.add(token);
      state.mail.push({ redirectTo: url.searchParams.get('redirect_to'), token });
    }
    return json({});
  }
  if (path === 'verify') {
    if (body.type !== 'recovery' || !state.recovery.delete(body.token_hash)) return refuse(403, 'otp_expired');
    return json(issue(newSession()));
  }
  const current = bearer(request);
  if (!current) return refuse(403, 'session_not_found');
  if (path === 'user') {
    if (request.method === 'PUT') state.password = body.password;
    return json(user());
  }
  if (path === 'logout') {
    for (const session of state.sessions.values()) if (url.searchParams.get('scope') !== 'local' || session === current.session) session.revoked = true;
    return empty();
  }
  if (path === `factors/${FACTOR_ID}/challenge`) return json({ id: randomUUID(), type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
  if (path === `factors/${FACTOR_ID}/verify`) {
    if (body.code !== TOTP) return refuse(422, 'mfa_verification_failed', 'Invalid TOTP code entered');
    current.session.aal = 'aal2';
    return json(issue(current.session));
  }
  return refuse(404, 'not_found');
}

function rest(path, request) {
  const current = bearer(request);
  const full = current?.aal === 'aal2';
  const own = current ? state.admin.get(current.session.id) : undefined;
  if (path === 'rpc/establish_admin_session') {
    if (!full) return refuse(403, '42501');
    if (own?.ended) return refuse(400, '55000');
    state.admin.set(current.session.id, { ended: false });
    return json(true);
  }
  if (path === 'rpc/touch_admin_session') return json(Boolean(full && own && !own.ended));
  if (path === 'rpc/revoke_admin_session') { if (own) own.ended = true; return json(true); }
  if (path === 'admin_users') {
    const rows = full ? [{ user_id: USER_ID, enabled: true }] : [];
    return json((request.headers.get('accept') ?? '').includes('vnd.pgrst.object') ? rows[0] ?? null : rows);
  }
  // Everything else the dashboard reads is an empty archive.
  return json([], 200, { 'content-range': '*/0' });
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const address = new URL(input instanceof Request ? input.url : String(input));
  if (address.protocol === 'data:' || ['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname)) return realFetch(input, init);
  if (address.hostname !== HOST) {
    state.blocked.push(address.hostname);
    throw new TypeError(`The sign-in tests allow no outside request: ${address.hostname}`);
  }
  const request = new Request(input, init);
  const text = request.method === 'GET' || request.method === 'HEAD' ? '' : await request.text();
  state.calls.push(`${request.method} ${address.pathname}${address.searchParams.get('grant_type') ? `?grant_type=${address.searchParams.get('grant_type')}` : ''}`);
  if (address.pathname.startsWith('/auth/v1/')) return auth(address.pathname.slice('/auth/v1/'.length), address, request, text ? JSON.parse(text) : {});
  return rest(address.pathname.slice('/rest/v1/'.length), request);
};

const control = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/reset') reset();
  if (url.pathname === '/end-admin-sessions') for (const session of state.admin.values()) session.ended = true;
  if (url.pathname === '/revoke-sessions') for (const session of state.sessions.values()) session.revoked = true;
  if (url.pathname === '/access-ttl') state.accessTtl = Number(url.searchParams.get('seconds'));
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ calls: state.calls, blocked: state.blocked, mail: state.mail, adminSessions: [...state.admin.values()] }));
});
control.listen(Number(process.env.FAKE_SUPABASE_CONTROL_PORT ?? 4330), '127.0.0.1');
control.unref();
