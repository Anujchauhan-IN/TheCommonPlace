import type { APIRoute } from 'astro';
import { issueCsrfToken } from '../../../server/security';

/** Middleware has already required membership, AAL2 and an active administrator session. */
export const GET: APIRoute = (context) => new Response(
  JSON.stringify({ admin_id: context.locals.administratorId, csrf: issueCsrfToken(context) }),
  { headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } },
);
