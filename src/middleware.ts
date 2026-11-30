import { defineMiddleware } from 'astro:middleware';
import { authorizeAdministrator } from './server/admin-auth';

const publicAdminPaths = new Set([
  '/admin/login',
  '/admin/mfa',
  '/admin/recover',
  '/admin/recovery/callback',
  '/admin/recovery/verify',
]);

export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname;
  const isAdmin = path === '/admin' || path.startsWith('/admin/') || path.startsWith('/api/admin/');
  if (isAdmin && !publicAdminPaths.has(path)) {
    const authorization = await authorizeAdministrator(context);
    if (!authorization.authorized) {
      if (path.startsWith('/api/')) return new Response(JSON.stringify({ error: 'unauthorized' }), { status: authorization.reason === 'not-admin' ? 403 : 401, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } });
      return context.redirect(authorization.reason === 'mfa-required' ? '/admin/mfa' : '/admin/login', 303);
    }
  }
  const response = await next();
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://*.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (context.url.protocol === 'https:') response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (isAdmin) response.headers.set('Cache-Control', 'private, no-store');
  return response;
});
