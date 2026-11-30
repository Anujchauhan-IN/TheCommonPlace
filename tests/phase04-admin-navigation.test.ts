import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { requestHasSupabaseAuthCookie } from '../src/server/admin-auth';

function requestWithCookie(cookie?: string) {
  return cookie
    ? new Request('https://example.com/excerpts', { headers: { cookie } })
    : new Request('https://example.com/excerpts');
}

describe('Phase 04.1 administrator navigation refinement', () => {
  it('does not probe authentication for requests without a Supabase session cookie', () => {
    expect(requestHasSupabaseAuthCookie(requestWithCookie())).toBe(false);
    expect(requestHasSupabaseAuthCookie(requestWithCookie('theme=dark; commonplace_csrf=value'))).toBe(false);
    expect(requestHasSupabaseAuthCookie(requestWithCookie('sb-project-auth-token-code-verifier=value'))).toBe(false);
  });

  it('recognizes complete and chunked Supabase authentication cookies', () => {
    expect(requestHasSupabaseAuthCookie(requestWithCookie('sb-abcdefghijklmnopqrst-auth-token=value'))).toBe(true);
    expect(requestHasSupabaseAuthCookie(requestWithCookie('other=value; sb-abcdefghijklmnopqrst-auth-token.1=value'))).toBe(true);
  });

  it('consumes middleware-resolved authorization without mutating cookies during layout rendering', async () => {
    const layout = await readFile('src/layouts/BaseLayout.astro', 'utf8');
    const middleware = await readFile('src/server/request-middleware.ts', 'utf8');
    const header = await readFile('src/components/SiteHeader.astro', 'utf8');

    expect(layout).toContain('const showAdministration = Astro.locals.showAdministration');
    expect(layout).not.toContain('authorizeAdministrator');
    expect(layout).not.toContain('createRequestSupabaseClient');
    expect(layout).toContain('<SiteHeader showAdministration={showAdministration} />');
    expect(layout).toContain("Astro.response.headers.set('Cache-Control', 'no-store')");
    expect(layout).toContain("Astro.response.headers.set('Vary', 'Cookie')");
    expect(middleware).toContain('const authorization = await authorize(context)');
    expect(middleware).toContain('context.locals.showAdministration = authorization.authorized');
    expect(middleware.indexOf('await authorize(context)')).toBeLessThan(middleware.indexOf('await next()'));

    expect(header).toContain('{showAdministration && (');
    expect(header).toContain('Administration</p>');
    expect(header).toContain('href="/admin"');
    expect(header).toContain('Editorial desk');
    expect(header).not.toMatch(/href="\/admin"[^>]*target=/);
  });

  it('uses a visible same-tab View website link in the administration header', async () => {
    const layout = await readFile('src/layouts/AdminLayout.astro', 'utf8');
    expect(layout).toContain('class="admin-website-link" href="/"');
    expect(layout).toContain('<span>View website</span>');
    expect(layout).not.toMatch(/class="admin-website-link"[^>]*target=/);
    expect(layout).not.toContain('aria-label="View public site"');
  });
});
