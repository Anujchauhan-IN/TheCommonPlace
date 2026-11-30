import { describe, expect, it } from 'vitest';
import {
  parsePublicEnvironment,
  parseServerEnvironment,
  parseSupabaseEnvironment,
} from '../src/config/env';

describe('environment validation', () => {
  it('accepts the Phase 00 local environment', () => {
    expect(parsePublicEnvironment({ SITE_URL: 'http://localhost:4321' })).toEqual({
      SITE_URL: 'http://localhost:4321',
    });
  });

  it('accepts a complete canonical Supabase configuration', () => {
    expect(
      parseSupabaseEnvironment({
        PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
        PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test-key',
      }),
    ).toEqual({
      PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
      PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test-key',
    });
  });

  it('rejects partial or noncanonical Supabase configuration', () => {
    expect(() =>
      parseSupabaseEnvironment({ PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' }),
    ).toThrow(/configured together/);
    expect(() =>
      parseSupabaseEnvironment({
        PUBLIC_SUPABASE_URL: 'http://localhost:54321',
        PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test-key',
      }),
    ).toThrow(/canonical HTTPS Supabase project URL/);
  });

  it('rejects unsupported origins and short server secrets', () => {
    expect(() => parsePublicEnvironment({ SITE_URL: 'ftp://example.com' })).toThrow();
    expect(() =>
      parseServerEnvironment({ SITE_URL: 'https://example.com', ABUSE_HMAC_SECRET: 'short' }),
    ).toThrow();
  });
});
