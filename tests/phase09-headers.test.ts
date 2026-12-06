import { describe, expect, it, vi } from 'vitest';
import { createRequestMiddleware } from '../src/server/request-middleware';

const run = async (path: string, authorized: boolean, next = () => Promise.resolve(new Response('ok'))) => {
  const url = new URL(`http://x${path}`);
  const context = { url, request: new Request(url), locals: {}, redirect: (location: string, status: number) => new Response(null, { status, headers: { location } }) };
  const authorize = () => Promise.resolve(authorized ? { authorized: true as const, userId: 'u' } : { authorized: false as const, reason: 'anonymous' as const });
  return await createRequestMiddleware(authorize, () => true)(context as never, vi.fn(next)) as Response;
};
const headers = (response: Response) => [response.headers.get('cache-control'), response.headers.get('x-content-type-options'), Boolean(response.headers.get('content-security-policy'))];

describe('response headers', () => {
  it('keeps administrative redirects and refusals private, uncached and hardened', async () => {
    for (const path of ['/admin', '/admin/export', '/api/admin/session']) {
      const response = await run(path, false);
      expect([response.status, ...headers(response)], path).toEqual([path.startsWith('/api') ? 401 : 303, 'private, no-store', 'nosniff', true]);
    }
  });

  it('marks every other dynamic response no-store, a not-found page included, and keeps a rule that a route set itself', async () => {
    expect(headers(await run('/nope', false, () => Promise.resolve(new Response('missing', { status: 404 }))))[0]).toBe('no-store');
    expect(headers(await run('/about', false))[0]).toBe('no-store');
    expect(headers(await run('/x', false, () => Promise.resolve(new Response('a', { headers: { 'cache-control': 'public, max-age=1' } }))))[0]).toBe('public, max-age=1');
  });
});
