import { describe, expect, it } from 'vitest';
import { parsePublicEnvironment, parseServerEnvironment } from '../src/config/env';

describe('environment validation', () => {
  it('accepts the Phase 00 local environment', () => {
    expect(parsePublicEnvironment({ SITE_URL: 'http://localhost:4321' })).toEqual({
      SITE_URL: 'http://localhost:4321',
    });
  });

  it('rejects unsupported origins and short server secrets', () => {
    expect(() => parsePublicEnvironment({ SITE_URL: 'ftp://example.com' })).toThrow();
    expect(() =>
      parseServerEnvironment({ SITE_URL: 'https://example.com', ABUSE_HMAC_SECRET: 'short' }),
    ).toThrow();
  });
});
