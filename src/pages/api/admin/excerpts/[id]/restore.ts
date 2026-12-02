import type { APIRoute } from 'astro';
import { z } from 'zod';
import { verifyCsrfToken, verifySameOrigin } from '../../../../../server/security';
import { createRequestSupabaseClient } from '../../../../../server/supabase';
import { restoreRequestSchema, restoreRevision } from '../../../../../server/revision-history';
import { getEditorState } from '../../../../../server/working-drafts';

const MAXIMUM_BYTES = 2048;
const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' } });

/** The working copy a restore would replace, so the page can keep it recoverable first. */
export const GET: APIRoute = async (context) => {
  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) return json(404, { error: 'not-found' });
  const client = createRequestSupabaseClient(context);
  if (!client) return json(503, { error: 'unavailable' });
  try {
    const state = await getEditorState(client, id.data);
    if (!state) return json(404, { error: 'not-found' });
    return json(200, { base: state.record.revision, draft: state.working?.draft ?? null, snapshot: state.working?.snapshot ?? null });
  } catch { return json(503, { error: 'unavailable', message: 'The working copy could not be read. Nothing was changed.' }); }
};

/** Restores a version into the private working draft only. Same-origin, CSRF-checked, administrator-bound and idempotent per operation. */
export const POST: APIRoute = async (context) => {
  if (!verifySameOrigin(context) || !verifyCsrfToken(context, context.request.headers.get('x-csrf-token'))) return json(403, { error: 'csrf' });
  const id = z.uuid().safeParse(context.params.id);
  if (!id.success) return json(404, { error: 'not-found' });
  const bytes = await context.request.arrayBuffer();
  if (bytes.byteLength > MAXIMUM_BYTES) return json(413, { error: 'too-large', message: 'The request was too large.' });
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { return json(400, { error: 'invalid', message: 'The request was not valid.' }); }
  const request = restoreRequestSchema.safeParse(payload);
  if (!request.success) return json(400, { error: 'invalid', message: 'The request was not valid.' });
  if (request.data.admin_id !== context.locals.administratorId) return json(403, { error: 'different-admin' });
  const client = createRequestSupabaseClient(context);
  if (!client) return json(503, { error: 'unavailable', message: 'The database is unavailable. Nothing was changed.' });
  const outcome = await restoreRevision(client, id.data, request.data);
  return json(outcome.status, outcome.body);
};
