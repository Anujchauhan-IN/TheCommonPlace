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

  it('guards the public administration link with the existing full authorization check', async () => {
    const layout = await readFile('src/layouts/BaseLayout.astro', 'utf8');
    const header = await readFile('src/components/SiteHeader.astro', 'utf8');

    expect(layout).toContain('requestHasSupabaseAuthCookie(Astro.request)');
    expect(layout).toContain('await authorizeAdministrator(Astro)');
    expect(layout).toContain('showAdministration = authorization.authorized');
    expect(layout).toContain('<SiteHeader showAdministration={showAdministration} />');
    expect(layout).toContain("Astro.response.headers.set('Cache-Control', 'no-store')");
    expect(layout).toContain("Astro.response.headers.set('Vary', 'Cookie')");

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
