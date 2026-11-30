import { describe, expect, it, vi } from 'vitest';
import {
  restartTotpEnrollment,
  startTotpEnrollment,
  type TotpMfaApi,
} from '../src/server/mfa-enrollment';

type TestFactor = {
  id: string;
  friendly_name: string;
  factor_type: 'totp';
  status: 'verified' | 'unverified';
  created_at: string;
  updated_at: string;
};

function factor(id: string, status: TestFactor['status']): TestFactor {
  return {
    id,
    friendly_name: 'The Commonplace administrator',
    factor_type: 'totp',
    status,
    created_at: '2026-11-29T00:00:00.000Z',
    updated_at: '2026-11-29T00:00:00.000Z',
  };
}

function statefulApi(initial: TestFactor[] = []) {
  const factors = [...initial];
  let nextId = 1;
  const api = {
    listFactors: vi.fn(() => Promise.resolve({ data: { all: [...factors] }, error: null })),
    getAuthenticatorAssuranceLevel: vi.fn(() => Promise.resolve({
      data: { currentLevel: 'aal1' },
      error: null,
    })),
    enroll: vi.fn(() => {
      if (factors.some((item) => item.friendly_name === 'The Commonplace administrator')) {
        return Promise.resolve({
          data: null,
          error: { name: 'AuthApiError', code: 'mfa_factor_name_conflict', status: 422 },
        });
      }
      const created = factor(`fresh-${nextId++}`, 'unverified');
      factors.push(created);
      return Promise.resolve({
        data: {
          id: created.id,
          totp: { qr_code: 'data:image/svg+xml,fresh', secret: 'fresh-secret' },
        },
        error: null,
      });
    }),
    unenroll: vi.fn(({ factorId }: { factorId: string }) => {
      const index = factors.findIndex((item) => item.id === factorId);
      if (index === -1) {
        return Promise.resolve({ data: null, error: { code: 'mfa_factor_not_found', status: 404 } });
      }
      factors.splice(index, 1);
      return Promise.resolve({ data: { id: factorId }, error: null });
    }),
  } satisfies TotpMfaApi;
  return { api, factors };
}

describe('administrator TOTP enrollment lifecycle', () => {
  it('resumes interrupted enrollment without creating a duplicate factor', async () => {
    const { api } = statefulApi([factor('abandoned', 'unverified')]);

    const result = await startTotpEnrollment(api);

    expect(result.status).toBe('enrollment-in-progress');
    expect(api.enroll).not.toHaveBeenCalled();
    if (result.status === 'enrollment-in-progress') {
      expect(result.snapshot.unverified.map(({ id }) => id)).toEqual(['abandoned']);
    }
  });

  it('makes sequential duplicate submissions idempotent', async () => {
    const { api } = statefulApi();

    const first = await startTotpEnrollment(api);
    const duplicate = await startTotpEnrollment(api);

    expect(first.status).toBe('enrolled');
    expect(duplicate.status).toBe('enrollment-in-progress');
    expect(api.enroll).toHaveBeenCalledTimes(1);
  });

  it('recovers safely when a concurrent enrollment wins the friendly-name conflict', async () => {
    const concurrent = factor('concurrent', 'unverified');
    const listFactors = vi
      .fn()
      .mockResolvedValueOnce({ data: { all: [] }, error: null })
      .mockResolvedValueOnce({ data: { all: [concurrent] }, error: null });
    const api = {
      listFactors,
      getAuthenticatorAssuranceLevel: vi.fn(() => Promise.resolve({
        data: { currentLevel: 'aal1' },
        error: null,
      })),
      enroll: vi.fn(() => Promise.resolve({
        data: null,
        error: { name: 'AuthApiError', code: 'mfa_factor_name_conflict', status: 422 },
      })),
      unenroll: vi.fn(),
    } satisfies TotpMfaApi;

    const result = await startTotpEnrollment(api);

    expect(result.status).toBe('enrollment-in-progress');
    expect(api.enroll).toHaveBeenCalledTimes(1);
    expect(listFactors).toHaveBeenCalledTimes(2);
  });

  it('never removes or replaces a verified factor during restart', async () => {
    const { api } = statefulApi([
      factor('verified', 'verified'),
      factor('unfinished', 'unverified'),
    ]);

    const result = await restartTotpEnrollment(api);

    expect(result.status).toBe('verified-factor-exists');
    expect(api.unenroll).not.toHaveBeenCalled();
    expect(api.enroll).not.toHaveBeenCalled();
  });

  it('blocks restart from a stale AAL2 request so a concurrently verified factor cannot be removed', async () => {
    const { api } = statefulApi([factor('unfinished', 'unverified')]);
    api.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: 'aal2' },
      error: null,
    });

    const result = await restartTotpEnrollment(api);

    expect(result.status).toBe('restart-requires-aal1');
    expect(api.unenroll).not.toHaveBeenCalled();
    expect(api.enroll).not.toHaveBeenCalled();
  });

  it('explicitly removes an abandoned factor before generating a fresh secret', async () => {
    const { api, factors } = statefulApi([factor('abandoned', 'unverified')]);

    const result = await restartTotpEnrollment(api);

    expect(api.unenroll).toHaveBeenCalledWith({ factorId: 'abandoned' });
    expect(result.status).toBe('enrolled');
    expect(factors.map(({ id }) => id)).toEqual(['fresh-1']);
    if (result.status === 'enrolled') {
      expect(result.enrollment.id).toBe('fresh-1');
      expect(result.enrollment.secret).toBe('fresh-secret');
    }
  });
});
