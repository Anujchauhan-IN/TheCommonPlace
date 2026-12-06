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

function cookieAdapter(request: Request, cookies: AstroCookies) {
  return {
    getAll: () => readRequestCookies(request),
    setAll: (values: { name: string; value: string; options: CookieOptionsWithName }[]) => {
      for (const { name, value, options } of values) cookies.set(name, value, { ...options, path: options.path ?? '/' });
    },
  };
}

export function createRequestSupabaseClient(context: APIContext, trace?: SupabaseFetchTrace) {
  const configuration = getSupabaseConfiguration(context);
  if (!configuration) return null;
  return createServerClient<Database>(configuration.url, configuration.publishableKey, {
    global: { fetch: createSupabaseFetch(trace) },
    cookies: cookieAdapter(context.request, context.cookies),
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
