import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const script = readFileSync(new URL('../scripts/verify-phase03-postgrest.mjs', import.meta.url), 'utf8');

describe('Phase 03 PostgREST verification script', () => {
  it('uses only public configuration and short-lived user tokens', () => {
    expect(script).toContain("required('PUBLIC_SUPABASE_URL')");
    expect(script).toContain("required('PUBLIC_SUPABASE_PUBLISHABLE_KEY')");
    expect(script).toContain('PHASE03_NON_ADMIN_JWT');
    expect(script).toContain('PHASE03_ADMIN_AAL1_JWT');
    expect(script).toContain('PHASE03_ADMIN_AAL2_JWT');
    expect(script).not.toContain('service_role');
    expect(script).not.toContain('SUPABASE_SECRET');
  });

  it('keeps the write probe non-destructive and never logs tokens', () => {
    expect(script).toContain("const impossibleId = '00000000-0000-0000-0000-000000000000'");
    expect(script).toContain("method: 'PATCH'");
    expect(script).not.toMatch(/console\.log\([^\n]*(token|publishableKey)/);
  });

  it('checks the four required PostgREST authorization states', () => {
    expect(script).toContain('PASS anon');
    expect(script).toContain("verifyAuthenticated('non-admin'");
    expect(script).toContain("verifyAuthenticated('administrator AAL1'");
    expect(script).toContain("verifyAuthenticated('administrator AAL2'");
    expect(script).toContain("payload.aal !== expectedAal");
    expect(script).toContain("memberships.length < 1 || sessions.length < 1");
  });
});
