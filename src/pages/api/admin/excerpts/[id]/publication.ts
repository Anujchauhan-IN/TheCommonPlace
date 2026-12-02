import type { APIRoute } from 'astro';
import { z } from 'zod';
import { verifyCsrfToken, verifySameOrigin } from '../../../../../server/security';
import { createRequestSupabaseClient } from '../../../../../server/supabase';
import { applyPublicationRequest, publicationRequestSchema } from '../../../../../server/publication';

const MAXIMUM_BYTES = 4096;
const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } });

/** Explicit publication only: one confirmed action per request, same-origin, CSRF-checked and bound to the confirmed versions. */
export const POST: APIRoute = async (context) => {
  if (!verifySameOrigin(context) || !verifyCsrfToken(context, context.request.headers.get('x-csrf-token'))) return json(403, { error: 'csrf' });
  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) return json(404, { error: 'not-found' });
  const bytes = await context.request.arrayBuffer();
  if (bytes.byteLength > MAXIMUM_BYTES) return json(413, { error: 'too-large', message: 'The request was too large.' });
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { return json(400, { error: 'invalid', message: 'The request was not valid.' }); }
  const request = publicationRequestSchema.safeParse(payload);
  if (!request.success) return json(400, { error: 'invalid', message: 'The request was not valid.', fields: z.flattenError(request.error).fieldErrors });
  if (request.data.admin_id !== context.locals.administratorId) return json(403, { error: 'different-admin' });
  const client = createRequestSupabaseClient(context);
  if (!client) return json(503, { error: 'unavailable', message: 'The database is unavailable. Nothing was changed.' });
  const outcome = await applyPublicationRequest(client, id.data, request.data);
  return json(outcome.status, outcome.body);
};
