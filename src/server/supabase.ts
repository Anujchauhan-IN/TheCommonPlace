import { createServerClient, type CookieOptionsWithName } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { APIContext, AstroCookies } from 'astro';
import type { Database } from '../../database.types';
import { supabaseEnvironmentSchema } from '../config/env';
import { createPublicReadFetch, createSupabaseFetch, type SupabaseFetchTrace } from './supabase-fetch';

export type SupabaseConfiguration = {
  url: string;
  publishableKey: string;
  source: 'astro-environment';
};

export function getSupabaseConfiguration(context: APIContext): SupabaseConfiguration | null {
  void context;
  const source = import.meta.env as Record<string, unknown>;
  const parsed = supabaseEnvironmentSchema.safeParse(source);
  if (!parsed.success) {
    if (import.meta.env.DEV) {
      console.error('[supabase configuration diagnostic]', {
        stage: 'configuration',
        source: 'astro-environment',
        issues: parsed.error.issues.map(({ code, path }) => ({ code, path })),
      });
    }
    return null;
  }
  if (!parsed.data.PUBLIC_SUPABASE_URL || !parsed.data.PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null;
  return {
    url: parsed.data.PUBLIC_SUPABASE_URL,
    publishableKey: parsed.data.PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    source: 'astro-environment',
  };
}

function readRequestCookies(request: Request): { name: string; value: string }[] {
  const header = request.headers.get('cookie');
  if (!header) return [];
  return header.split(';').map((part) => {
    const separator = part.indexOf('=');
    const name = (separator === -1 ? part : part.slice(0, separator)).trim();
    const value = separator === -1 ? '' : part.slice(separator + 1).trim();
    return { name, value };
  }).filter(({ name }) => name.length > 0);
}

/** The database ends an administrator session 12 hours after it starts; the browser keeps the cookie no longer than that. */
export const AUTH_COOKIE_MAX_AGE = 12 * 60 * 60;

/**
 * Only the server reads the sign-in cookies, so scripts never may. `lax` still sends them when the administrator follows a
 * link in, such as the password-recovery email, and not with another site's form posts. A removal (age 0) stays a removal.
 */
export function authCookieOptions(options: CookieOptionsWithName, url: URL) {
  return {
    ...options,
    path: options.path ?? '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: import.meta.env.PROD || url.protocol === 'https:',
    maxAge: options.maxAge === 0 ? 0 : AUTH_COOKIE_MAX_AGE,
  };
}

function cookieAdapter(request: Request, cookies: AstroCookies, url: URL) {
  return {
    getAll: () => readRequestCookies(request),
    setAll: (values: { name: string; value: string; options: CookieOptionsWithName }[]) => {
      for (const { name, value, options } of values) cookies.set(name, value, authCookieOptions(options, url));
    },
  };
}

export function createRequestSupabaseClient(context: APIContext, trace?: SupabaseFetchTrace) {
  const configuration = getSupabaseConfiguration(context);
  if (!configuration) return null;
  return createServerClient<Database>(configuration.url, configuration.publishableKey, {
    global: { fetch: createSupabaseFetch(trace) },
    cookies: cookieAdapter(context.request, context.cookies, context.url),
  });
}

export function createPublicSupabaseClient(context: APIContext) {
  const configuration = getSupabaseConfiguration(context);
  if (!configuration) return null;
  return createClient<Database>(configuration.url, configuration.publishableKey, {
    global: { fetch: createPublicReadFetch() },
    db: { retry: false },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
