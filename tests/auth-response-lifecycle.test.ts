import type { MiddlewareHandler } from 'astro';
import { describe, expect, it } from 'vitest';
import { createRequestMiddleware, requestNeedsAdministratorNavigation } from '../src/server/request-middleware';

type MiddlewareContext = Parameters<MiddlewareHandler>[0];

function publicDocumentRequest(cookie?: string) {
  const headers = new Headers({ accept: 'text/html,application/xhtml+xml' });
  if (cookie) headers.set('cookie', cookie);
  return new Request('https://example.com/', { headers });
}

function createLifecycleContext(request: Request) {
  const events: string[] = [];
  const cookieWrites: string[] = [];
  let responseStarted = false;
  const context = {
    request,
    url: new URL(request.url),
    locals: { showAdministration: false },
    cookies: {
      set(name: string) {
        if (responseStarted) throw new Error('ResponseSentError: cookies already sent');
        cookieWrites.push(name);
        events.push('cookie-refresh');
      },
    },
    redirect(location: string, status: number) {
      return new Response(null, { status, headers: { location } });
    },
  } as unknown as MiddlewareContext;
  const next = () => {
    events.push('next');
    responseStarted = true;
    return Promise.resolve(new Response('<html></html>', { headers: { 'content-type': 'text/html' } }));
  };
  return { context, next, events, cookieWrites };
}

const authCookie = 'sb-abcdefghijklmnopqrst-auth-token=expired-session';

describe('Astro/Supabase authentication response lifecycle', () => {
  it('skips authentication entirely for anonymous public documents', async () => {
    const request = publicDocumentRequest();
    const lifecycle = createLifecycleContext(request);
    let authorizationCalls = 0;
    const middleware = createRequestMiddleware(() => {
      authorizationCalls += 1;
      return Promise.resolve({ authorized: false, reason: 'anonymous' });
    });

    await middleware(lifecycle.context, lifecycle.next);

    expect(authorizationCalls).toBe(0);
    expect(lifecycle.events).toEqual(['next']);
    expect(lifecycle.context.locals.showAdministration).toBe(false);
  });

  it('refreshes an expired access token before response rendering begins', async () => {
    const request = publicDocumentRequest(authCookie);
    const lifecycle = createLifecycleContext(request);
    const middleware = createRequestMiddleware(async (context) => {
      await Promise.resolve();
      context.cookies.set('sb-abcdefghijklmnopqrst-auth-token', 'refreshed-session');
      return { authorized: true, userId: 'administrator-id' };
    });

    await expect(middleware(lifecycle.context, lifecycle.next)).resolves.toBeInstanceOf(Response);
    expect(lifecycle.events).toEqual(['cookie-refresh', 'next']);
    expect(lifecycle.cookieWrites).toEqual(['sb-abcdefghijklmnopqrst-auth-token']);
    expect(lifecycle.context.locals.showAdministration).toBe(true);
  });

  it('allows refresh cookie writes before rendering while withholding navigation when authorization fails', async () => {
    const request = publicDocumentRequest(authCookie);
    const lifecycle = createLifecycleContext(request);
    const middleware = createRequestMiddleware((context) => {
      context.cookies.set('sb-abcdefghijklmnopqrst-auth-token', 'refreshed-aal1-session');
      return Promise.resolve({ authorized: false, reason: 'mfa-required' });
    });

    await middleware(lifecycle.context, lifecycle.next);

    expect(lifecycle.events).toEqual(['cookie-refresh', 'next']);
    expect(lifecycle.context.locals.showAdministration).toBe(false);
  });

  it('limits public administrator resolution to authenticated HTML document requests', () => {
    expect(requestNeedsAdministratorNavigation(publicDocumentRequest(authCookie), '/')).toBe(true);
    expect(requestNeedsAdministratorNavigation(publicDocumentRequest(), '/')).toBe(false);
    expect(requestNeedsAdministratorNavigation(new Request('https://example.com/site.css', {
      headers: { accept: 'text/css', cookie: authCookie },
    }), '/site.css')).toBe(false);
    expect(requestNeedsAdministratorNavigation(publicDocumentRequest(authCookie), '/admin')).toBe(false);
  });
});
