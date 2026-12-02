import type { APIRoute } from 'astro';
import { z } from 'zod';
import { verifyCsrfToken, verifySameOrigin } from '../../../../../server/security';
import { createRequestSupabaseClient } from '../../../../../server/supabase';
import { applyDraftRequest, draftRequestSchema } from '../../../../../server/working-drafts';

const MAXIMUM_BYTES = 1024 * 1024;
const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } });

export const POST: APIRoute = async (context) => {
  if (!verifySameOrigin(context) || !verifyCsrfToken(context, context.request.headers.get('x-csrf-token'))) return json(403, { error: 'csrf' });
  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) return json(404, { error: 'not-found' });
  if (Number(context.request.headers.get('content-length')) > MAXIMUM_BYTES) return json(413, { error: 'too-large', message: 'The draft exceeds the 1 MiB limit.' });
  const bytes = await context.request.arrayBuffer();
  if (bytes.byteLength > MAXIMUM_BYTES) return json(413, { error: 'too-large', message: 'The draft exceeds the 1 MiB limit.' });
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { return json(400, { error: 'invalid', message: 'The request was not valid.' }); }
  const request = draftRequestSchema.safeParse(payload);
  if (!request.success) return json(400, { error: 'invalid', message: 'The draft exceeds a field limit.', fields: z.flattenError(request.error).fieldErrors });
  // Saves started by one administrator never continue under another.
  if (request.data.admin_id !== context.locals.administratorId) return json(403, { error: 'different-admin' });
  const client = createRequestSupabaseClient(context);
  if (!client) return json(503, { error: 'unavailable' });
  const outcome = await applyDraftRequest(client, id.data, request.data);
  return json(outcome.status, outcome.body);
};
