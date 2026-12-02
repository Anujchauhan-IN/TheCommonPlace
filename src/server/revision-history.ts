import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import type { Names } from '../lib/history/diff';
import type { ExcerptOptions } from './excerpt-records';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;

export interface RevisionEntry { revision: number; action: string | null; createdAt: string; current: boolean }
const OPERATION_LABELS: Record<string, string> = {
  publish_now: 'published', schedule: 'scheduled', update_scheduled: 'scheduled content updated', publish_changes: 'changes published',
  unpublish: 'unpublished', return_to_draft: 'returned to draft', reschedule: 'rescheduled',
};

/** Newest first, at most the 50 the database keeps. Entries written before labels existed are named from their audit row when one exists. */
export async function listRevisions(client: AdminClient, id: string): Promise<RevisionEntry[]> {
  const [revisions, activity] = await Promise.all([
    client.from('content_revisions').select('revision,action,created_at').eq('entity_type', 'excerpt').eq('entity_id', id).order('revision', { ascending: false }).limit(50),
    client.from('admin_activity').select('action,metadata').eq('entity_type', 'excerpt').eq('entity_id', id).in('action', ['excerpt.publication', 'excerpt.committed']).limit(200),
  ]);
  if (revisions.error) throw new Error(revisions.error.message);
  const derived = new Map<number, string>();
  for (const row of activity.data ?? []) {
    const metadata = row.metadata as { revision?: unknown; operation?: unknown; unchanged?: unknown } | null;
    if (typeof metadata?.revision !== 'number' || metadata.unchanged) continue;
    derived.set(metadata.revision, row.action === 'excerpt.committed' ? 'saved' : OPERATION_LABELS[String(metadata.operation)] ?? 'saved');
  }
  const rows = revisions.data ?? [];
  return rows.map((row, index) => ({ revision: row.revision, action: row.action ?? derived.get(row.revision) ?? null, createdAt: row.created_at, current: index === 0 }));
}

export async function getRevision(client: AdminClient, id: string, revision: number): Promise<{ snapshot: unknown; action: string | null; createdAt: string } | null> {
  if (!Number.isSafeInteger(revision) || revision < 1) return null;
  const { data, error } = await client.from('content_revisions').select('snapshot,action,created_at').eq('entity_type', 'excerpt').eq('entity_id', id).eq('revision', revision).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { snapshot: data.snapshot, action: data.action, createdAt: data.created_at } : null;
}

export function namesFrom(options: ExcerptOptions): Names {
  const label = (list: Array<{ id: string; label: string }>) => (id: string) => list.find((item) => item.id === id)?.label ?? 'Unavailable record';
  return { author: label(options.authors), book: label(options.books), edition: label(options.editions), topic: label(options.topics) };
}

export const restoreRequestSchema = z.strictObject({
  admin_id: z.uuid(), operation_id: z.uuid(), revision: z.number().int().positive(), base: z.number().int().positive(), draft: z.number().int().positive().nullable(),
});
export type RestoreRequest = z.infer<typeof restoreRequestSchema>;
export interface RestoreOutcome { status: number; body: Record<string, unknown> }
const answer = (status: number, error: string, message: string): RestoreOutcome => ({ status, body: { error, message } });
const NOTHING = ' Nothing was changed.';

export async function restoreRevision(client: AdminClient, id: string, request: RestoreRequest): Promise<RestoreOutcome> {
  const rpc = client.rpc.bind(client) as unknown as Rpc;
  const { data, error } = await rpc('admin_restore_excerpt_revision', { p_id: id, p_revision: request.revision, p_base_revision: request.base, p_draft_revision: request.draft, p_operation_id: request.operation_id });
  if (error) {
    if (error.code === 'PGRST202') return answer(409, 'migration', `Restoring needs database migration 20261202040710.${NOTHING}`);
    if (error.code === '40001') return answer(409, 'conflict', `The excerpt or its working copy changed after you opened this page.${NOTHING} Reload and try again.`);
    if (error.code === 'P0002') return answer(409, 'unavailable', `That version or excerpt is no longer available.${NOTHING}`);
    if (error.code === '23503') return answer(409, 'unavailable', `This excerpt is in the recycle bin.${NOTHING}`);
    if (error.code === '22023') return answer(400, 'invalid', `That version cannot be restored.${NOTHING}`);
    if (error.code === '42501') return answer(401, 'unauthorized', 'Sign in again to continue.');
    return answer(503, 'unavailable', `The server could not restore the version.${NOTHING} Trying again is safe.`);
  }
  const row = (Array.isArray(data) ? data[0] : data) as { draft_revision?: unknown } | null;
  return typeof row?.draft_revision === 'number' ? { status: 200, body: { ok: true, draft: row.draft_revision } } : answer(503, 'unavailable', `The server returned no working copy.${NOTHING}`);
}
