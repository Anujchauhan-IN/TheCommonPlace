import { describe, expect, it } from 'vitest';
import {
  describeAuthFailure,
  developmentAuthMessage,
  isRetryableAuthFailure,
} from '../src/server/auth-diagnostics';

describe('administrator authentication diagnostics', () => {
  it('reports safe Supabase error fields without request secrets', () => {
    const diagnostic = describeAuthFailure('password-sign-in', {
      name: 'AuthApiError',
      code: 'invalid_credentials',
      status: 400,
      message: 'message deliberately omitted from diagnostics',
      cause: { code: 'UND_ERR_CONNECT_TIMEOUT' },
    });

    expect(diagnostic).toEqual({
      stage: 'password-sign-in',
      name: 'AuthApiError',
      code: 'invalid_credentials',
      status: 400,
      networkCode: 'UND_ERR_CONNECT_TIMEOUT',
    });
    expect(developmentAuthMessage(diagnostic)).toBe(
      'Development diagnostic: password-sign-in (invalid_credentials, HTTP 400, UND_ERR_CONNECT_TIMEOUT, AuthApiError).',
    );
    expect(JSON.stringify(diagnostic)).not.toContain('deliberately omitted');
  });

  it('distinguishes retryable transport failures from credential rejection', () => {
    expect(isRetryableAuthFailure(describeAuthFailure('password-sign-in', {
      name: 'AuthRetryableFetchError',
      status: 0,
    }))).toBe(true);
    expect(isRetryableAuthFailure(describeAuthFailure('password-sign-in', {
      name: 'AuthApiError',
      code: 'invalid_credentials',
      status: 400,
    }))).toBe(false);
  });
});
