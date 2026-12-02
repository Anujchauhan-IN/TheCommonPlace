import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { toSnapshot, type DraftSnapshot } from '../lib/autosave/snapshot';
import { getExcerpt, type ExcerptRecord } from './excerpt-records';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;

/** Autosave accepts incomplete values; only size limits apply. Full validation happens on explicit save. */
const limited = (maximum: number) => z.string().refine((value) => Array.from(value).length <= maximum, `Use no more than ${maximum} characters.`);
export const snapshotSchema = z.strictObject({
  schema: z.literal(1), body: limited(100_000), title: limited(200), slug: limited(120), author_id: limited(36), book_id: limited(36), edition_id: limited(36),
  topic_ids: z.array(limited(36)).max(100), chapter: limited(500), page_reference: limited(500), source_url: limited(2048), context: limited(20_000),
  seo_title: limited(200), seo_description: limited(500), classification: limited(40), source_title: limited(300), source_date_label: limited(200),
});
const revision = z.number().int().positive().nullable();
export const draftRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), admin_id: z.uuid(), mutation_id: z.uuid(), base: revision, draft: revision, snapshot: snapshotSchema }),
  z.strictObject({ action: z.literal('discard'), admin_id: z.uuid(), draft: revision }),
  z.strictObject({ action: z.literal('delete'), admin_id: z.uuid(), draft: revision }),
  z.strictObject({ action: z.literal('recycle'), admin_id: z.uuid(), base: revision, draft: revision }),
]);
export type DraftRequest = z.infer<typeof draftRequestSchema>;

export interface DraftOutcome { status: number; body: Record<string, unknown> }

function failure(error: { code?: string; message: string }): DraftOutcome {
  const answer = (status: number, code: string, message: string) => ({ status, body: { error: code, message } });
  if (error.code === '40001') return answer(409, 'conflict', 'The saved version changed elsewhere. Your text has not replaced it.');
  if (error.code === '23503' || error.code === 'P0002') return answer(409, 'unavailable', 'This excerpt is recycled or no longer exists. Your text has been kept.');
  if (error.code === '55000') return answer(409, 'protected', 'That action is not available for this excerpt.');
  if (error.code === '42501') return answer(401, 'unauthorized', 'Sign in again to continue.');
  if (['22023', '22P02', '23505', '23514'].includes(error.code ?? '')) return answer(400, 'invalid', 'The draft could not be saved with these values.');
  return answer(503, 'unavailable', 'The server could not save the draft.');
}

export async function applyDraftRequest(client: AdminClient, id: string, request: DraftRequest): Promise<DraftOutcome> {
  const rpc = client.rpc.bind(client) as unknown as Rpc;
  if (request.action === 'recycle') {
    const { error } = await rpc('admin_recycle_excerpt_draft', { p_id: id, p_revision: request.base, p_draft_revision: request.draft });
    if (error?.code === 'PGRST202') return { status: 409, body: { error: 'unavailable', message: 'Recycling a saved draft needs database migration 20261201040510. Nothing was changed.' } };
    return error ? failure(error) : { status: 200, body: { base: 0, draft: 0 } };
  }
  if (request.action !== 'save') {
    const name = request.action === 'discard' ? 'admin_discard_working_draft' : 'admin_delete_new_draft';
    const { error } = await rpc(name, { p_id: id, p_draft_revision: request.draft });
    return error ? failure(error) : { status: 200, body: { base: 0, draft: 0 } };
  }
  const { data, error } = await rpc('admin_save_working_draft', { p_id: id, p_base_revision: request.base, p_draft_revision: request.draft, p_snapshot: toSnapshot(request.snapshot), p_mutation_id: request.mutation_id });
  if (error) return failure(error);
  const row = (Array.isArray(data) ? data[0] : data) as { base_revision?: unknown; draft_revision?: unknown } | null;
  return typeof row?.base_revision === 'number' && typeof row.draft_revision === 'number'
    ? { status: 200, body: { base: row.base_revision, draft: row.draft_revision } }
    : failure({ message: 'empty response' });
}

interface DraftRow { snapshot: unknown; base_revision: number; draft_revision: number; last_mutation_id?: string | null }
export interface WorkingDraft { snapshot: DraftSnapshot; base: number; draft: number; lastMutationId: string | null }
export interface EditorState { record: ExcerptRecord; topicIds: string[]; working: WorkingDraft | null; committed: boolean }

export async function getEditorState(client: AdminClient, id: string): Promise<EditorState | null> {
  const loaded = await getExcerpt(client, id);
  if (!loaded) return null;
  const [draft, history] = await Promise.all([
    client.from('excerpt_working_drafts').select('*').eq('excerpt_id', id).maybeSingle(),
    client.from('content_revisions').select('id', { count: 'exact', head: true }).eq('entity_type', 'excerpt').eq('entity_id', id),
  ]);
  if (draft.error || history.error) throw new Error(draft.error?.message ?? history.error?.message ?? 'Unable to load the working draft.');
  // `last_mutation_id` arrives with the Phase 04.4 migration; generated types are refreshed after it is applied.
  const row: DraftRow | null = draft.data;
  const working = row ? { snapshot: toSnapshot(row.snapshot as Record<string, unknown>), base: row.base_revision, draft: row.draft_revision, lastMutationId: row.last_mutation_id ?? null } : null;
  return { ...loaded, working, committed: loaded.record.status !== 'draft' || (history.count ?? 0) > 0 };
}

/** Never-published drafts are read from their latest working copy; anything published or scheduled shows committed content. */
export function showsWorkingCopy(state: EditorState): boolean {
  return Boolean(state.working) && !state.record.first_published_at && (state.record.status === 'draft' || state.record.status === 'unpublished');
}

/** Recycles a draft from a listing or detail page, using the versions that page displayed. */
export async function recycleDraftFromForm(client: AdminClient, form: FormData, adminId: string): Promise<{ ok: boolean; message: string }> {
  const id = z.uuid().safeParse(form.get('excerpt_id'));
  if (form.get('confirmed') !== 'yes') return { ok: false, message: 'Deleting needs confirmation. Enable JavaScript and try again.' };
  if (form.get('admin_id') !== adminId || !id.success) return { ok: false, message: 'The request could not be verified. Reload and try again.' };
  const state = await getEditorState(client, id.data);
  if (!state || state.record.status !== 'draft') return { ok: false, message: 'Only drafts can be deleted here. Nothing was changed.' };
  const draft = formRevision(form, 'draft_revision');
  const outcome = await applyDraftRequest(client, id.data, state.committed
    ? { action: 'recycle', admin_id: adminId, base: formRevision(form, 'revision'), draft }
    : { action: 'delete', admin_id: adminId, draft });
  return outcome.status === 200 ? { ok: true, message: 'Draft moved to the recycle bin.' } : { ok: false, message: String(outcome.body.message) };
}

/** Reads the version fields a form was rendered or flushed with. */
export function formRevision(form: FormData, name: 'revision' | 'draft_revision'): number | null {
  const value = Number(form.get(name));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}
