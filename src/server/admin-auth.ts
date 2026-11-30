import type { APIContext } from 'astro';
import { createRequestSupabaseClient } from './supabase';

export type AdminAuthorization =
  | { authorized: true; userId: string }
  | { authorized: false; reason: 'unconfigured' | 'anonymous' | 'mfa-required' | 'not-admin' | 'expired' };

export function requestHasSupabaseAuthCookie(request: Request): boolean {
  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return false;
  return cookieHeader.split(';').some((part) => {
    const name = part.slice(0, Math.max(0, part.indexOf('='))).trim();
    return /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i.test(name);
  });
}

export async function authorizeAdministrator(context: APIContext, touch = true): Promise<AdminAuthorization> {
  const supabase = createRequestSupabaseClient(context);
  if (!supabase) return { authorized: false, reason: 'unconfigured' };
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return { authorized: false, reason: 'anonymous' };
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance?.currentLevel !== 'aal2') return { authorized: false, reason: 'mfa-required' };
  const { data: membership } = await supabase.from('admin_users').select('user_id,enabled').eq('user_id', user.id).eq('enabled', true).maybeSingle();
  if (!membership) return { authorized: false, reason: 'not-admin' };
  if (touch) {
    const { data: active, error: touchError } = await supabase.rpc('touch_admin_session');
    if (touchError || active !== true) return { authorized: false, reason: 'expired' };
  }
  return { authorized: true, userId: user.id };
}

