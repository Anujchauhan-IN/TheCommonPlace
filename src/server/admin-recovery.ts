import type { APIContext } from 'astro';
import { z } from 'zod';

const RECOVERY_TOKEN_COOKIE = 'commonplace_recovery_token';
export const RECOVERY_TOKEN_COOKIE_PATH = '/admin/recovery/callback';
const recoveryToken = z.string().min(20).max(512).regex(/^[A-Za-z0-9_-]+$/);

export const recoveryEmailSchema = z.string().trim().pipe(z.email().max(320));
export const recoveryPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(128, 'Use no more than 128 characters.')
  .regex(/[a-z]/, 'Include a lowercase letter.')
  .regex(/[A-Z]/, 'Include an uppercase letter.')
  .regex(/[0-9]/, 'Include a number.')
  .regex(/[^A-Za-z0-9]/, 'Include a symbol.');

export const genericRecoveryResponse =
  'If that address belongs to an administrator account, a password-reset email will be sent when permitted.';

export function fixedRecoveryCallback(context: APIContext): string {
  return new URL('/admin/recovery/callback', context.url.origin).toString();
}

export function readRecoveryToken(context: APIContext): string | null {
  const value = context.cookies.get(RECOVERY_TOKEN_COOKIE)?.value;
  const parsed = recoveryToken.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function recoveryTokenCookieOptions(context: APIContext) {
  return {
    httpOnly: true,
    // Recovery starts from a cross-site email navigation. Lax permits the
    // top-level GET and its cleanup redirect while same-origin CSRF still
    // protects the POST that exchanges the one-time token.
    sameSite: 'lax' as const,
    secure: context.url.protocol === 'https:',
    path: RECOVERY_TOKEN_COOKIE_PATH,
    maxAge: 10 * 60,
  };
}

export function storeRecoveryToken(context: APIContext, value: string): boolean {
  const parsed = recoveryToken.safeParse(value);
  if (!parsed.success) return false;
  context.cookies.set(RECOVERY_TOKEN_COOKIE, parsed.data, recoveryTokenCookieOptions(context));
  return true;
}

export function clearRecoveryToken(context: APIContext): void {
  context.cookies.delete(RECOVERY_TOKEN_COOKIE, { path: RECOVERY_TOKEN_COOKIE_PATH });
}

interface RecoveryOtpApi {
  verifyOtp(params: { token_hash: string; type: 'recovery' }): Promise<{ data: unknown; error: unknown }>;
}

export async function exchangeRecoveryToken(api: RecoveryOtpApi, value: string) {
  const parsed = recoveryToken.safeParse(value);
  if (!parsed.success) return { success: false as const, error: new Error('Invalid recovery token') };
  try {
    const result = await api.verifyOtp({ token_hash: parsed.data, type: 'recovery' });
    return result.error
      ? { success: false as const, error: result.error }
      : { success: true as const };
  } catch (error) {
    return { success: false as const, error };
  }
}

export function validateNewPassword(password: string, confirmation: string) {
  if (password !== confirmation) return { success: false as const, error: 'The passwords do not match.' };
  const parsed = recoveryPasswordSchema.safeParse(password);
  if (!parsed.success) {
    return {
      success: false as const,
      error: parsed.error.issues[0]?.message ?? 'Choose a stronger password.',
    };
  }
  return { success: true as const, password: parsed.data };
}
