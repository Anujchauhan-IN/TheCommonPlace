import { z } from 'zod';

const url = z.url().refine(
  (value) => {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  },
  { message: 'Must be an HTTP or HTTPS URL' },
);

export const publicEnvironmentSchema = z.object({
  SITE_URL: url,
  PUBLIC_SUPABASE_URL: url.optional(),
  PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  TURNSTILE_SITE_KEY: z.string().min(1).optional(),
});

export const serverEnvironmentSchema = publicEnvironmentSchema.extend({
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
  ABUSE_HMAC_SECRET: z.string().min(32).optional(),
});

export type PublicEnvironment = z.infer<typeof publicEnvironmentSchema>;
export type ServerEnvironment = z.infer<typeof serverEnvironmentSchema>;

export function parsePublicEnvironment(source: Record<string, unknown>): PublicEnvironment {
  return publicEnvironmentSchema.parse(source);
}

export function parseServerEnvironment(source: Record<string, unknown>): ServerEnvironment {
  return serverEnvironmentSchema.parse(source);
}
