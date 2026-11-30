import type { MiddlewareHandler } from 'astro';
import { authorizeAdministrator, requestHasSupabaseAuthCookie, type AdminAuthorization } from './admin-auth';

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

export function createRequestMiddleware(
  authorize: AdministratorAuthorizer = authorizeAdministrator,
): MiddlewareHandler {
  return async (context, next) => {
    const path = context.url.pathname;
    const isAdmin = path === '/admin' || path.startsWith('/admin/') || path.startsWith('/api/admin/');
    context.locals.showAdministration = false;

    if (isAdmin && !publicAdminPaths.has(path)) {
      const authorization = await authorize(context);
      if (!authorization.authorized) {
        if (path.startsWith('/api/')) {
          return new Response(JSON.stringify({ error: 'unauthorized' }), {
            status: authorization.reason === 'not-admin' ? 403 : 401,
            headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
          });
        }
        return context.redirect(authorization.reason === 'mfa-required' ? '/admin/mfa' : '/admin/login', 303);
      }
      context.locals.showAdministration = true;
    } else if (requestNeedsAdministratorNavigation(context.request, path)) {
      const authorization = await authorize(context);
      context.locals.showAdministration = authorization.authorized;
    }

    const response = await next();
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.headers.set('X-Frame-Options', 'DENY');
    response.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://*.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (context.url.protocol === 'https:') response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (isAdmin) response.headers.set('Cache-Control', 'private, no-store');
    return response;
  };
}
