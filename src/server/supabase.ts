import { createServerClient, type CookieOptionsWithName } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { APIContext, AstroCookies } from 'astro';
import { supabaseEnvironmentSchema } from '../config/env';

interface RuntimeWithEnv { runtime?: { env?: Record<string, unknown> } }

export type SupabaseConfiguration = {
  url: string;
  publishableKey: string;
  source: 'runtime' | 'build';
};

function hasSupabaseValue(source: Record<string, unknown>): boolean {
  return typeof source.PUBLIC_SUPABASE_URL === 'string' || typeof source.PUBLIC_SUPABASE_PUBLISHABLE_KEY === 'string';
}

export function getSupabaseConfiguration(context: APIContext): SupabaseConfiguration | null {
  const runtimeEnvironment = (context.locals as RuntimeWithEnv).runtime?.env;
  const buildEnvironment = import.meta.env as Record<string, unknown>;
  const source = runtimeEnvironment && hasSupabaseValue(runtimeEnvironment) ? runtimeEnvironment : buildEnvironment;
  const parsed = supabaseEnvironmentSchema.safeParse(source);
  if (!parsed.success) {
    if (import.meta.env.DEV) {
      console.error('[supabase configuration diagnostic]', {
        stage: 'configuration',
        source: source === runtimeEnvironment ? 'runtime' : 'build',
        issues: parsed.error.issues.map(({ code, path }) => ({ code, path })),
      });
    }
    return null;
  }
  if (!parsed.data.PUBLIC_SUPABASE_URL || !parsed.data.PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null;
  return {
    url: parsed.data.PUBLIC_SUPABASE_URL,
    publishableKey: parsed.data.PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    source: source === runtimeEnvironment ? 'runtime' : 'build',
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
