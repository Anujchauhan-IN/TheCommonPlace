import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSupabaseFetch,
  developmentSupabaseFetchMessage,
  type SupabaseFetchTrace,
} from '../src/server/supabase-fetch';

afterEach(() => vi.unstubAllGlobals());

describe('Supabase request fetch wrapper', () => {
  it('buffers Auth responses and records only safe metadata', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ secret: 'not logged' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    }))));
    const trace: SupabaseFetchTrace = {};
    const wrapped = createSupabaseFetch(trace);
    const response = await wrapped('https://project.invalid/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email: 'private@example.com', password: 'private-password' }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ secret: 'not logged' });
    expect(trace.last).toMatchObject({ target: 'auth-token', phase: 'response', status: 400 });
    expect(JSON.stringify(trace)).not.toContain('private@example.com');
    expect(JSON.stringify(trace)).not.toContain('private-password');
    expect(JSON.stringify(trace)).not.toContain('not logged');
  });

  it('preserves the native transport code before the SDK can discard it', async () => {
    const transportError = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'UND_ERR_SOCKET' },
    });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(transportError)));
    const trace: SupabaseFetchTrace = {};

    await expect(createSupabaseFetch(trace)('https://project.invalid/auth/v1/token')).rejects.toBe(transportError);
    expect(trace.last).toMatchObject({
      target: 'auth-token',
      phase: 'transport',
      status: null,
      errorName: 'TypeError',
      errorCode: 'UND_ERR_SOCKET',
    });
    expect(developmentSupabaseFetchMessage(trace)).toContain('UND_ERR_SOCKET');
  });
});
