import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  genericRecoveryResponse,
  recoveryEmailSchema,
  recoveryPasswordSchema,
  validateNewPassword,
} from '../src/server/admin-recovery';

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

  it('keeps recovery MFA-only and globally signs out after reset', () => {
    const verifyPage = readFileSync('src/pages/admin/recovery/verify.astro', 'utf8');
    const resetPage = readFileSync('src/pages/admin/recovery/reset.astro', 'utf8');
    const middleware = readFileSync('src/middleware.ts', 'utf8');

    expect(verifyPage).toContain("factor.status === 'verified'");
    expect(verifyPage).not.toContain('.mfa.enroll');
    expect(verifyPage).toContain("supabase.rpc('establish_admin_session')");
    expect(resetPage).toContain("supabase.rpc('revoke_admin_session')");
    expect(resetPage).toContain("supabase.auth.signOut({ scope: 'global' })");
    expect(middleware).not.toContain("'/admin/recovery/reset',");
  });
});
