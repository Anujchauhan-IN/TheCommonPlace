import { readFileSync } from 'node:fs';
import type { APIContext } from 'astro';
import { describe, expect, it, vi } from 'vitest';
import {
  clearRecoveryToken,
  exchangeRecoveryToken,
  fixedRecoveryCallback,
  genericRecoveryResponse,
  readRecoveryToken,
  recoveryEmailSchema,
  recoveryPasswordSchema,
  RECOVERY_TOKEN_COOKIE_PATH,
  storeRecoveryToken,
  validateNewPassword,
} from '../src/server/admin-recovery';

type StoredCookie = {
  value: string;
  options: Record<string, unknown>;
};

function recoveryContext(url: string, jar = new Map<string, StoredCookie>()) {
  const deleted: { name: string; options: Record<string, unknown> }[] = [];
  const context = {
    url: new URL(url),
    cookies: {
      get(name: string) {
        const cookie = jar.get(name);
        return cookie ? { value: cookie.value } : undefined;
      },
      set(name: string, value: string, options: Record<string, unknown>) {
        jar.set(name, { value, options });
      },
      delete(name: string, options: Record<string, unknown>) {
        jar.delete(name);
        deleted.push({ name, options });
      },
    },
  } as unknown as APIContext;
  return { context, jar, deleted };
}

describe('administrator password recovery', () => {
  it('uses a generic anti-enumeration response and bounded email validation', () => {
    expect(genericRecoveryResponse).not.toMatch(/exists|unknown|registered/i);
    expect(recoveryEmailSchema.safeParse(' admin@example.com ').success).toBe(true);
    expect(recoveryEmailSchema.safeParse('not-an-email').success).toBe(false);
    expect(recoveryEmailSchema.safeParse(`a@${'b'.repeat(320)}.com`).success).toBe(false);
  });

  it('requires confirmation and the configured password strength', () => {
    expect(validateNewPassword('Strong-password-42!', 'different')).toEqual({
      success: false,
      error: 'The passwords do not match.',
    });
    expect(recoveryPasswordSchema.safeParse('short').success).toBe(false);
    expect(recoveryPasswordSchema.safeParse('alllowercasepassword1!').success).toBe(false);
    expect(recoveryPasswordSchema.safeParse('Strong-password-42!').success).toBe(true);
  });

  it('preserves the token-hash callback across the cleanup redirect and exchanges it once', async () => {
    const tokenHash = 'A'.repeat(32);
    const jar = new Map<string, StoredCookie>();
    const incoming = recoveryContext(
      `http://localhost:4321/admin/recovery/callback?token_hash=${tokenHash}&type=recovery`,
      jar,
    );

    expect(incoming.context.url.searchParams.get('type')).toBe('recovery');
    expect(storeRecoveryToken(incoming.context, incoming.context.url.searchParams.get('token_hash') ?? '')).toBe(true);

    const stored = jar.get('commonplace_recovery_token');
    expect(stored?.options).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: RECOVERY_TOKEN_COOKIE_PATH,
      maxAge: 600,
    });

    const clean = recoveryContext('http://localhost:4321/admin/recovery/callback', jar);
    const recoveredToken = readRecoveryToken(clean.context);
    expect(recoveredToken).toBe(tokenHash);

    const verifyOtp = vi.fn(() => Promise.resolve({ data: { session: 'not-inspected' }, error: null }));
    await expect(exchangeRecoveryToken({ verifyOtp }, recoveredToken ?? '')).resolves.toEqual({ success: true });
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: tokenHash, type: 'recovery' });

    clearRecoveryToken(clean.context);
    expect(readRecoveryToken(clean.context)).toBeNull();
    expect(clean.deleted).toEqual([{
      name: 'commonplace_recovery_token',
      options: { path: RECOVERY_TOKEN_COOKIE_PATH },
    }]);
  });

  it('uses the request origin for redirects and Secure cookies only on HTTPS', () => {
    const local = recoveryContext('http://127.0.0.1:4321/admin/recover');
    const production = recoveryContext('https://example.com/admin/recover');

    expect(fixedRecoveryCallback(local.context)).toBe('http://127.0.0.1:4321/admin/recovery/callback');
    expect(fixedRecoveryCallback(production.context)).toBe('https://example.com/admin/recovery/callback');
    expect(storeRecoveryToken(production.context, 'B'.repeat(32))).toBe(true);
    expect(production.jar.get('commonplace_recovery_token')?.options).toMatchObject({
      sameSite: 'lax',
      secure: true,
      path: RECOVERY_TOKEN_COOKIE_PATH,
    });
  });

  it('keeps the complete callback-to-reset flow MFA-only and single-use', () => {
    const callbackPage = readFileSync('src/pages/admin/recovery/callback.astro', 'utf8');
    const verifyPage = readFileSync('src/pages/admin/recovery/verify.astro', 'utf8');
    const resetPage = readFileSync('src/pages/admin/recovery/reset.astro', 'utf8');
    const middleware = readFileSync('src/middleware.ts', 'utf8');

    expect(callbackPage).toContain("queryType === 'recovery'");
    expect(callbackPage).toContain("Astro.redirect('/admin/recovery/callback', 303)");
    expect(callbackPage).toContain('Continue recovery');
    expect(callbackPage).toContain('clearRecoveryToken(Astro)');
    expect(callbackPage).toContain('exchangeRecoveryToken(supabase.auth, token)');
    expect(verifyPage).toContain("factor.status === 'verified'");
    expect(verifyPage).not.toContain('.mfa.enroll');
    expect(verifyPage).toContain("supabase.rpc('establish_admin_session')");
    expect(resetPage).toContain('supabase.auth.updateUser({ password: validated.password })');
    expect(resetPage).toContain("supabase.rpc('revoke_admin_session')");
    expect(resetPage).toContain("supabase.auth.signOut({ scope: 'global' })");
    expect(middleware).not.toContain("'/admin/recovery/reset',");
  });

  it('does not log a recovery token when exchange fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const verifyOtp = vi.fn(() => Promise.resolve({ data: null, error: new Error('rejected') }));

    const result = await exchangeRecoveryToken({ verifyOtp }, 'C'.repeat(32));

    expect(result.success).toBe(false);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
