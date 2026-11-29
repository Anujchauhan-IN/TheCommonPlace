import { createServerClient, type CookieOptionsWithName } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { APIContext, AstroCookies } from 'astro';

interface RuntimeWithEnv { runtime?: { env?: Record<string, unknown> } }

function runtimeValue(context: APIContext, name: string): string | undefined {
  const runtime = (context.locals as RuntimeWithEnv).runtime?.env?.[name];
  const buildEnvironment = import.meta.env as Record<string, unknown>;
  const value = typeof runtime === 'string' ? runtime : buildEnvironment[name];
  return typeof value === 'string' && value.length > 0 && !value.startsWith('replace-') && !value.includes('example.supabase.co') ? value : undefined;
}

export function getSupabaseConfiguration(context: APIContext) {
  const url = runtimeValue(context, 'PUBLIC_SUPABASE_URL');
  const publishableKey = runtimeValue(context, 'PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  return url && publishableKey ? { url, publishableKey } : null;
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

export function createRequestSupabaseClient(context: APIContext) {
  const configuration = getSupabaseConfiguration(context);
  if (!configuration) return null;
  return createServerClient(configuration.url, configuration.publishableKey, {
    cookies: cookieAdapter(context.request, context.cookies),
  });
}

export function createPublicSupabaseClient(context: APIContext) {
  const configuration = getSupabaseConfiguration(context);
  if (!configuration) return null;
  return createClient(configuration.url, configuration.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
