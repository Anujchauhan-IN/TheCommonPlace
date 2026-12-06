/** Checks what a session that is not a fully authorized administrator can reach. Tokens stay in memory and are never printed or saved. */
import { spawnSync } from 'node:child_process';
import type { BrowserContext } from '@playwright/test';
import { projectRef, Refused, targetOrigin } from './config.ts';

const fromBase64Url = (value: string) => new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0)));

/** The access token held in the browser's (possibly chunked) Supabase session cookie. */
export function accessTokenFrom(cookies: ReadonlyArray<{ name: string; value: string }>, ref: string): string {
  const base = `sb-${ref}-auth-token`;
  const parts = cookies.filter((cookie) => cookie.name === base || new RegExp(`^${base}\\.\\d+$`).test(cookie.name))
    .sort((a, b) => Number(a.name.split('.')[1] ?? 0) - Number(b.name.split('.')[1] ?? 0));
  const joined = decodeURIComponent(parts.map((part) => part.value).join(''));
  try {
    const text = joined.startsWith('base64-') ? fromBase64Url(joined.slice(7)) : joined;
    const token = (JSON.parse(text) as { access_token?: unknown }).access_token;
    if (typeof token === 'string' && token) return token;
  } catch { /* reported below without the value */ }
  throw new Refused('No access token could be read from the session cookie.');
}

/** Runs the direct PostgREST verifier with this token in the child's environment only. */
export async function verifyDirectAccess(context: BrowserContext, variable: 'PHASE03_NON_ADMIN_JWT' | 'PHASE03_ADMIN_AAL1_JWT' | 'PHASE03_ADMIN_AAL2_JWT'): Promise<boolean> {
  const token = accessTokenFrom(await context.cookies(), projectRef());
  return spawnSync(process.execPath, ['--env-file-if-exists=.env', 'scripts/verify-phase03-postgrest.mjs'], { stdio: 'inherit', env: { ...process.env, [variable]: token } }).status === 0;
}

/** Administration pages, the private API and the export must all refuse this session. */
export async function verifyRoutesRefused(context: BrowserContext, label: string): Promise<boolean> {
  const origin = targetOrigin();
  const failures: string[] = [];
  for (const path of ['/admin', '/admin/excerpts', '/admin/activity', '/admin/export', '/admin/recycle', '/admin/settings']) {
    const reply = await context.request.get(`${origin}${path}`, { maxRedirects: 0, timeout: 120_000 });
    if (reply.status() !== 303 || !/^\/admin\/(login|mfa)$/.test(reply.headers().location ?? '')) failures.push(`${path}: HTTP ${reply.status()}`);
  }
  const api = await context.request.get(`${origin}/api/admin/session`, { maxRedirects: 0 });
  if (![401, 403].includes(api.status())) failures.push(`/api/admin/session: HTTP ${api.status()}`);
  const posted = await context.request.post(`${origin}/admin/export`, { headers: { origin }, form: { csrf: 'none' }, maxRedirects: 0 });
  if (posted.status() !== 303 || posted.headers()['content-disposition']) failures.push(`export POST: HTTP ${posted.status()}`);
  console.log(failures.length ? `FAIL ${label} application routes: ${failures.join('; ')}` : `PASS ${label} application routes: administration, private API and export refused`);
  return failures.length === 0;
}
