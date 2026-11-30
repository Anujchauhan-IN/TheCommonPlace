import { z } from 'zod';

const url = z.url().refine(
  (value) => {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  },
  { message: 'Must be an HTTP or HTTPS URL' },
);

const supabaseUrl = url.refine(
  (value) => {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && /^[a-z0-9]{20}\.supabase\.co$/.test(parsed.hostname) && parsed.pathname === '/';
  },
  { message: 'Must be a canonical HTTPS Supabase project URL' },
);

const supabasePublishableKey = z
  .string()
  .trim()
  .refine((value) => value.startsWith('sb_publishable_') || value.startsWith('eyJ'), {
    message: 'Must be a Supabase publishable or legacy anon key',
  });

export const supabaseEnvironmentSchema = z
  .object({
    PUBLIC_SUPABASE_URL: supabaseUrl.optional(),
    PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabasePublishableKey.optional(),
  })
  .superRefine((environment, context) => {
    const configured = Boolean(environment.PUBLIC_SUPABASE_URL || environment.PUBLIC_SUPABASE_PUBLISHABLE_KEY);
    if (configured && (!environment.PUBLIC_SUPABASE_URL || !environment.PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
      context.addIssue({
        code: 'custom',
        message: 'Supabase URL and publishable key must be configured together',
      });
    }
  });

const publicEnvironmentShape = {
  SITE_URL: url,
  PUBLIC_SUPABASE_URL: supabaseUrl.optional(),
  PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabasePublishableKey.optional(),
  TURNSTILE_SITE_KEY: z.string().min(1).optional(),
};

function requireCompleteSupabaseConfiguration(
  environment: {
    PUBLIC_SUPABASE_URL?: string | undefined;
    PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string | undefined;
  },
  context: z.core.$RefinementCtx,
) {
  const configured = Boolean(environment.PUBLIC_SUPABASE_URL || environment.PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  if (configured && (!environment.PUBLIC_SUPABASE_URL || !environment.PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
    context.addIssue({
      code: 'custom',
      message: 'Supabase URL and publishable key must be configured together',
    });
  }
}

export const publicEnvironmentSchema = z
  .object(publicEnvironmentShape)
  .superRefine(requireCompleteSupabaseConfiguration);

export const serverEnvironmentSchema = z
  .object({
    ...publicEnvironmentShape,
    TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
    ABUSE_HMAC_SECRET: z.string().min(32).optional(),
  })
  .superRefine(requireCompleteSupabaseConfiguration);

export type PublicEnvironment = z.infer<typeof publicEnvironmentSchema>;
export type ServerEnvironment = z.infer<typeof serverEnvironmentSchema>;

export function parsePublicEnvironment(source: Record<string, unknown>): PublicEnvironment {
  return publicEnvironmentSchema.parse(source);
}

export function parseServerEnvironment(source: Record<string, unknown>): ServerEnvironment {
  return serverEnvironmentSchema.parse(source);
}

export function parseSupabaseEnvironment(source: Record<string, unknown>) {
  return supabaseEnvironmentSchema.parse(source);
}
