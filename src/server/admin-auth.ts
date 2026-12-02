import type { APIContext } from 'astro';
import { createRequestSupabaseClient } from './supabase';

export type AdminAuthorization =
  | { authorized: true; userId: string }
  | { authorized: false; reason: 'unconfigured' | 'anonymous' | 'mfa-required' | 'not-admin' | 'expired' | 'unavailable' };

export function requestHasSupabaseAuthCookie(request: Request): boolean {
  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return false;
  return cookieHeader.split(';').some((part) => {
    const name = part.slice(0, Math.max(0, part.indexOf('='))).trim();
    return /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i.test(name);
  });
}

/** Network and provider failures say nothing about the session; only a definite answer may end it. */
function unreachable(error: unknown, status?: number): boolean {
  if (!error) return false;
  const { name, status: own } = error as { name?: string; status?: number };
  const code = status ?? own;
  return name === 'AuthRetryableFetchError' || name === 'AuthUnknownError' || code === 0 || code === 429 || (typeof code === 'number' && code >= 500);
}
const unavailable = { authorized: false, reason: 'unavailable' } as const;

export async function authorizeAdministrator(context: APIContext, touch = true): Promise<AdminAuthorization> {
  const supabase = createRequestSupabaseClient(context);
  if (!supabase) return { authorized: false, reason: 'unconfigured' };
  const { data: { user }, error } = await supabase.auth.getUser();
  if (unreachable(error)) return unavailable;
  if (error || !user) return { authorized: false, reason: 'anonymous' };
  const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (unreachable(assuranceError)) return unavailable;
  if (assurance?.currentLevel !== 'aal2') return { authorized: false, reason: 'mfa-required' };
  const { data: membership, error: membershipError, status: membershipStatus } = await supabase.from('admin_users').select('user_id,enabled').eq('user_id', user.id).eq('enabled', true).maybeSingle();
  if (unreachable(membershipError, membershipStatus)) return unavailable;
  if (!membership) return { authorized: false, reason: 'not-admin' };
  if (touch) {
    const { data: active, error: touchError, status: touchStatus } = await supabase.rpc('touch_admin_session');
    if (unreachable(touchError, touchStatus)) return unavailable;
    if (touchError || active !== true) return { authorized: false, reason: 'expired' };
  }
  return { authorized: true, userId: user.id };
}

