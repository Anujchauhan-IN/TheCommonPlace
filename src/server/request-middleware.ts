import type { MiddlewareHandler } from 'astro';
import { loadSiteSettings } from '../lib/site-settings';
import { authorizeAdministrator, requestHasSupabaseAuthCookie, type AdminAuthorization } from './admin-auth';
import { getSupabaseConfiguration } from './supabase';

const publicAdminPaths = new Set([
  '/admin/login',
  '/admin/mfa',
  '/admin/recover',
  '/admin/recovery/callback',
  '/admin/recovery/verify',
]);

type AdministratorAuthorizer = (context: Parameters<MiddlewareHandler>[0]) => Promise<AdminAuthorization>;

export function requestNeedsAdministratorNavigation(request: Request, path: string): boolean {
  if (path === '/admin' || path.startsWith('/admin/') || path.startsWith('/api/')) return false;
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const acceptsHtml = request.headers.get('accept')?.includes('text/html') ?? false;
  const isDocument = request.headers.get('sec-fetch-dest') === 'document';
  return (acceptsHtml || isDocument) && requestHasSupabaseAuthCookie(request);
}

const UNAVAILABLE_PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Connection problem</title></head><body><main><h1>Connection problem</h1><p>The sign-in service cannot be reached, so this page could not be opened. You have not been signed out, and unsaved text on this device is kept.</p><p><a href="">Try again</a></p></main></body></html>';

function unavailableResponse(api: boolean): Response {
  const headers = { 'cache-control': 'private, no-store', 'retry-after': '5', 'content-type': api ? 'application/json' : 'text/html; charset=utf-8' };
  return new Response(api ? JSON.stringify({ error: 'upstream', message: 'The server cannot reach the sign-in service. Saving will resume automatically.' }) : UNAVAILABLE_PAGE, { status: 503, headers });
}

type ContentAvailability = (context: Parameters<MiddlewareHandler>[0]) => boolean;

/** Development may run on fixtures; production has no content other than the database. */
const publicContentAvailable: ContentAvailability = (context) => import.meta.env.DEV || getSupabaseConfiguration(context) !== null;

function notConfiguredResponse(): Response {
  const body = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Temporarily unavailable</title></head><body><main><h1>Temporarily unavailable</h1><p>The website cannot reach its content. Try again shortly.</p></main></body></html>';
  return new Response(body, { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '60', 'content-type': 'text/html; charset=utf-8' } });
}

// Public addresses that draw no header, so have no use for the site settings.
const noPagePaths = new Set(['/random', '/robots.txt', '/sitemap.xml', '/saved/passages']);

type Prepare = (context: Parameters<MiddlewareHandler>[0]) => void;
/** Starts the read every public page needs, so that it runs beside the page's own queries instead of after them. */
const prepareSettings: Prepare = (context) => {
  if (context.request.method === 'GET' && !noPagePaths.has(context.url.pathname)) void loadSiteSettings(context);
};

function harden(response: Response, url: URL, isAdmin: boolean): Response {
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://*.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  // Error responses, and everything administrative, stay out of search results.
  if (isAdmin || response.status >= 400) response.headers.set('X-Robots-Tag', 'noindex');
  if (url.protocol === 'https:') response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (isAdmin) response.headers.set('Cache-Control', 'private, no-store');
  // Every dynamic response is uncacheable, a not-found page included. A route that set its own rule keeps it.
  else if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function createRequestMiddleware(
  authorize: AdministratorAuthorizer = authorizeAdministrator,
  contentAvailable: ContentAvailability = publicContentAvailable,
  prepare: Prepare = prepareSettings,
): MiddlewareHandler {
  return async (context, next) => {
    const path = context.url.pathname;
    const isAdmin = path === '/admin' || path.startsWith('/admin/') || path.startsWith('/api/admin/');
    context.locals.showAdministration = false;

    if (isAdmin && !publicAdminPaths.has(path)) {
      const authorization = await authorize(context);
      if (!authorization.authorized) {
        // Access stays refused, but without claiming that the administrator is signed out.
        if (authorization.reason === 'unavailable') return harden(unavailableResponse(path.startsWith('/api/')), context.url, true);
        if (path.startsWith('/api/')) {
          return harden(new Response(JSON.stringify({ error: 'unauthorized' }), {
            status: authorization.reason === 'not-admin' ? 403 : 401,
            headers: { 'content-type': 'application/json' },
          }), context.url, true);
        }
        return harden(context.redirect(authorization.reason === 'mfa-required' ? '/admin/mfa' : '/admin/login', 303), context.url, true);
      }
      context.locals.showAdministration = true;
      context.locals.administratorId = authorization.userId;
    } else if (requestNeedsAdministratorNavigation(context.request, path)) {
      const authorization = await authorize(context);
      context.locals.showAdministration = authorization.authorized;
    }

    if (!isAdmin && !contentAvailable(context)) {
      console.error('[configuration] PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_PUBLISHABLE_KEY are required in production.');
      return harden(notConfiguredResponse(), context.url, false);
    }

    if (!isAdmin) prepare(context);
    return harden(await next(), context.url, isAdmin);
  };
}
