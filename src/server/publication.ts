import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { SNAPSHOT_FIELDS, type DraftSnapshot } from '../lib/autosave/snapshot';
import { actionAllowed, contentActions, effectiveState, publicPath, publicationActions, timedActions } from '../lib/publication/state';
import { availableSlug, excerptToValues, provisionalSlug, validateExcerptValues, type ExcerptValues } from './excerpt-records';
import { getEditorState } from './working-drafts';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;

/** `base` and `draft` are the committed and working-draft versions the administrator confirmed; the database rejects anything else. */
export const publicationRequestSchema = z.strictObject({
  action: z.enum(publicationActions),
  admin_id: z.uuid(),
  operation_id: z.uuid(),
  expected_state: z.enum(['draft', 'scheduled', 'published', 'unpublished']),
  base: z.number().int().positive(),
  draft: z.number().int().positive().nullable(),
  publish_at: z.iso.datetime({ offset: true }).nullable(),
}).superRefine((value, context) => {
  if (timedActions.includes(value.action) !== (value.publish_at !== null)) context.addIssue({ code: 'custom', path: ['publish_at'], message: 'Choose a date and time for a schedule; other actions take none.' });
});
export type PublicationRequest = z.infer<typeof publicationRequestSchema>;
export interface PublicationOutcome { status: number; body: Record<string, unknown> }

const answer = (status: number, error: string, message: string, extra: Record<string, unknown> = {}): PublicationOutcome => ({ status, body: { error, message, ...extra } });
const NOTHING = ' Nothing was changed.';

function failure(error: { code?: string; message: string }): PublicationOutcome {
  const text = error.message;
  if (error.code === 'PGRST202') return answer(409, 'migration', `Publication needs database migration 20261202040610.${NOTHING}`);
  if (error.code === '40001') return /state changed/.test(text)
    ? answer(409, 'state-changed', `This excerpt’s publication state changed, for example because a schedule came due.${NOTHING} Reload to see where it stands.`)
    : answer(409, 'conflict', `The excerpt or its working draft changed after you confirmed.${NOTHING} Reload to review the latest version.`);
  if (error.code === '55000') {
    if (/no working changes/.test(text)) return answer(409, 'protected', `There are no unpublished changes to apply.${NOTHING}`);
    if (/slug cannot change/.test(text)) return answer(409, 'protected', `The public address cannot change while the excerpt is live.${NOTHING}`);
    return answer(409, 'protected', `That action is not available for this excerpt in its current state.${NOTHING}`);
  }
  if (error.code === '23503' || error.code === 'P0002') return answer(409, 'unavailable', `This excerpt is recycled or missing, or a source it uses is no longer available.${NOTHING}`);
  if (error.code === '23505') return answer(400, 'invalid', `That slug or association already exists.${NOTHING}`);
  if (error.code === '22023' && /operation identifier reused/.test(text)) return answer(409, 'conflict', `This confirmation was already used for different details.${NOTHING} Reload and confirm again.`);
  if (['22023', '22P02', '23514'].includes(error.code ?? '')) return answer(400, 'invalid', `The excerpt could not be published with these values.${NOTHING}`);
  if (error.code === '42501') return answer(401, 'unauthorized', 'Sign in again to continue.');
  return answer(503, 'unavailable', `The server could not complete the change.${NOTHING} Confirming again is safe.`);
}

function snapshotValues(snapshot: DraftSnapshot): ExcerptValues {
  const values: ExcerptValues = { topic_ids: snapshot.topic_ids };
  for (const field of SNAPSHOT_FIELDS) values[field] = snapshot[field];
  return values;
}

/**
 * Applies one explicit publication action. Only an administrator's confirmation reaches this: autosave, recovery and reconnection never do.
 * Content actions apply the working draft the confirmation named; state actions leave working changes alone.
 */
export async function applyPublicationRequest(client: AdminClient, id: string, request: PublicationRequest, now: number = Date.now()): Promise<PublicationOutcome> {
  const rpc = client.rpc.bind(client) as unknown as Rpc;
  let state;
  try { state = await getEditorState(client, id); } catch { return answer(503, 'unavailable', `The excerpt could not be loaded.${NOTHING} Confirming again is safe.`); }
  if (!state) return answer(409, 'unavailable', `This excerpt no longer exists.${NOTHING}`);
  const { record, working } = state;
  const current = effectiveState(record, now);
  if (current === 'recycled') return answer(409, 'unavailable', `This excerpt is in the recycle bin.${NOTHING}`);
  if (current !== request.expected_state) return failure({ code: '40001', message: 'state changed' });
  if (!actionAllowed(current, request.action)) return failure({ code: '55000', message: 'action not available' });
  if (record.revision !== request.base) return failure({ code: '40001', message: 'stale revision' });
  if ((working?.draft ?? null) !== request.draft || (working && working.base !== record.revision)) return failure({ code: '40001', message: 'stale draft' });
  if (request.publish_at !== null && Date.parse(request.publish_at) <= now) return answer(400, 'invalid', `Choose a time in the future.${NOTHING}`, { fields: { publish_at: ['Choose a time in the future.'] } });

  const common = { p_id: id, p_action: request.action, p_operation_id: request.operation_id, p_expected_state: request.expected_state, p_base_revision: request.base, p_publish_at: request.publish_at };
  let result: Awaited<ReturnType<Rpc>>;
  if (contentActions.includes(request.action)) {
    const values = working ? snapshotValues(working.snapshot) : excerptToValues(record, state.topicIds);
    const parsed = validateExcerptValues(values);
    if (!parsed.success) {
      const fields = z.flattenError(parsed.error).fieldErrors;
      const first = Object.values(fields).flat()[0] ?? 'Check the excerpt fields.';
      return answer(400, 'invalid', `${first} Open the editor to correct it.${NOTHING}`, { fields });
    }
    const typed = parsed.data;
    const permanent = record.slug !== provisionalSlug(id);
    if (current === 'published' && typed.slug && typed.slug !== record.slug) return failure({ code: '55000', message: 'slug cannot change' });
    // A live or previously live address is never regenerated from a changed title.
    const requested = typed.slug === provisionalSlug(id) ? '' : typed.slug || (permanent && (record.first_published_at || current === 'published') ? record.slug : '');
    let slug: string;
    try { slug = await availableSlug(client, requested, typed.title, typed.body, id); }
    catch (error) {
      if (error instanceof Error && error.message === 'slug_conflict') return answer(400, 'invalid', `That slug is already in use.${NOTHING} Open the editor to choose another.`, { fields: { slug: ['That slug is already in use.'] } });
      return answer(503, 'unavailable', `The slug could not be checked.${NOTHING} Confirming again is safe.`);
    }
    result = await rpc('admin_publish_excerpt', { ...common, p_draft_revision: request.draft, p_slug: slug });
  } else {
    result = await rpc('admin_set_excerpt_state', common);
  }
  if (result.error) return failure(result.error);
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as { slug?: unknown; status?: unknown; publish_at?: unknown; deleted_at?: unknown; revision?: unknown } | null;
  if (!row || typeof row.slug !== 'string' || typeof row.status !== 'string' || typeof row.revision !== 'number') return failure({ message: 'empty response' });
  const publishAt = typeof row.publish_at === 'string' ? row.publish_at : null;
  const after = effectiveState({ status: row.status, publish_at: publishAt, deleted_at: typeof row.deleted_at === 'string' ? row.deleted_at : null }, now);
  return { status: 200, body: { ok: true, action: request.action, state: after, publish_at: publishAt, revision: row.revision, slug: row.slug, public_path: after === 'published' ? publicPath(row.slug) : null } };
}
