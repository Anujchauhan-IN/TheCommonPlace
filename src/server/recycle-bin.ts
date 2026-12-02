import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { effectiveState } from '../lib/publication/state';
import { setSourceRecycled, type SourceCollection } from './source-records';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;

export const binTypes = ['excerpt', 'author', 'book', 'edition', 'topic'] as const;
export type BinType = (typeof binTypes)[number];
export const BIN_LABELS: Record<BinType, string> = { excerpt: 'Excerpt', author: 'Author', book: 'Book', edition: 'Edition', topic: 'Topic' };
const COLLECTIONS: Record<Exclude<BinType, 'excerpt'>, SourceCollection> = { author: 'authors', book: 'books', edition: 'editions', topic: 'topics' };
export const PAGE_SIZE = 20;

export interface BinItem { type: BinType; id: string; label: string; detail: string; deletedAt: string; revision: number; blockers: number }
export interface BinListing { items: BinItem[]; total: number; page: number; pageCount: number; query: string; type: BinType | '' }

export const hrefFor = (item: Pick<BinItem, 'type' | 'id'>) => item.type === 'excerpt' ? `/admin/excerpts/${item.id}` : `/admin/${COLLECTIONS[item.type]}/${item.id}`;

export async function listRecycleBin(client: AdminClient, url: URL, size = PAGE_SIZE): Promise<BinListing> {
  const query = Array.from((url.searchParams.get('q') ?? '').trim()).slice(0, 200).join('');
  const requested = url.searchParams.get('type') ?? '';
  const type = (binTypes as readonly string[]).includes(requested) ? requested as BinType : '';
  const parsed = Number(url.searchParams.get('page'));
  const page = size === PAGE_SIZE && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
  const { data, error } = await (client.rpc.bind(client) as unknown as Rpc)('admin_recycle_bin', { p_query: query, p_type: type, p_limit: size, p_offset: (page - 1) * size });
  if (error) throw new Error(error.message);
  const rows = (Array.isArray(data) ? data : []) as Array<{ entity_type: BinType; id: string; label: string; detail: string; deleted_at: string; revision: number; blockers: number; total: number }>;
  const total = rows[0] ? Number(rows[0].total) : 0;
  return {
    items: rows.map((row) => ({ type: row.entity_type, id: row.id, label: row.label || 'Untitled', detail: row.detail, deletedAt: row.deleted_at, revision: Number(row.revision), blockers: Number(row.blockers) })),
    total, page, pageCount: Math.max(1, Math.ceil(total / size)), query, type,
  };
}

const requestSchema = z.object({
  action: z.enum(['restore', 'purge']), type: z.enum(binTypes), id: z.uuid(), revision: z.coerce.number().int().positive(), operation_id: z.uuid(), confirmation: z.string().max(20).optional(),
});
export interface BinResult { ok: boolean; message: string }

function purgeFailure(error: { code?: string; message: string }): string {
  if (error.code === 'PGRST202') return 'Deleting needs database migration 20261202040810. Nothing was changed.';
  if (error.code === '40001') return 'This record changed since the page loaded. Nothing was deleted. Reload and review it.';
  if (error.code === '23503') return 'Other records still use this one. Reassign or delete them first. Nothing was deleted.';
  if (error.code === '55000') return 'Only a recycled record can be deleted permanently. Nothing was changed.';
  if (error.code === 'P0002') return 'That record no longer exists.';
  if (error.code === '22023') return 'Type DELETE exactly to confirm. Nothing was deleted.';
  if (error.code === '42501') return 'Your administrator session is no longer authorized.';
  return 'The record could not be deleted. Nothing was changed; trying again is safe.';
}

/** Restores or permanently deletes one recycled record from a form post. Deletion needs the typed word DELETE and the revision the page showed. */
export async function applyBinAction(client: AdminClient, form: FormData, adminId: string): Promise<BinResult> {
  if (form.get('admin_id') !== adminId) return { ok: false, message: 'A different administrator is signed in. Nothing was changed.' };
  const parsed = requestSchema.safeParse(Object.fromEntries(form.entries()));
  if (!parsed.success) return { ok: false, message: 'The request could not be verified. Reload and try again.' };
  const request = parsed.data;
  const rpc = client.rpc.bind(client) as unknown as Rpc;
  if (request.action === 'purge') {
    if (request.confirmation !== 'DELETE') return { ok: false, message: 'Type DELETE exactly to confirm. Nothing was deleted.' };
    const { error } = await rpc('admin_purge_recycled', { p_entity_type: request.type, p_id: request.id, p_expected_revision: request.revision, p_confirmation: request.confirmation, p_operation_id: request.operation_id });
    return error ? { ok: false, message: purgeFailure(error) } : { ok: true, message: `${BIN_LABELS[request.type]} deleted permanently.` };
  }
  if (request.type === 'excerpt') {
    const { error } = await rpc('admin_restore_excerpt', { p_id: request.id, p_expected_revision: request.revision, p_operation_id: request.operation_id });
    if (error) return { ok: false, message: error.code === 'PGRST202' ? 'Restoring needs database migration 20261202040810. Nothing was changed.' : error.code === '40001' ? 'This excerpt changed since the page loaded. Nothing was restored. Reload and try again.' : error.code === '22023' ? 'This excerpt is not in the recycle bin.' : 'The excerpt could not be restored. Nothing was changed; trying again is safe.' };
    return { ok: true, message: 'Excerpt restored. It is not public: restored excerpts stay unpublished or draft until you publish them.' };
  }
  const result = await setSourceRecycled(client, COLLECTIONS[request.type], request.id, request.revision, false);
  return result.ok ? { ok: true, message: `${BIN_LABELS[request.type]} restored.` } : { ok: false, message: result.message ?? `The ${request.type} could not be restored. Nothing was changed.` };
}

const recycleSchema = z.object({ id: z.uuid(), revision: z.coerce.number().int().positive(), state: z.enum(['published', 'scheduled', 'unpublished']), operation_id: z.uuid() });

/** Moves a published, scheduled or unpublished excerpt to the bin. The confirmation is bound to the state and revision the page showed. */
export async function recycleExcerptFromForm(client: AdminClient, form: FormData, adminId: string, excerptId: string): Promise<BinResult> {
  if (form.get('admin_id') !== adminId) return { ok: false, message: 'A different administrator is signed in. Nothing was changed.' };
  if (form.get('confirmed') !== 'yes') return { ok: false, message: 'Tick the confirmation box first. Nothing was changed.' };
  const parsed = recycleSchema.safeParse({ ...Object.fromEntries(form.entries()), id: excerptId });
  if (!parsed.success) return { ok: false, message: 'The request could not be verified. Reload and try again.' };
  const request = parsed.data;
  const { error } = await (client.rpc.bind(client) as unknown as Rpc)('admin_recycle_excerpt', { p_id: request.id, p_expected_revision: request.revision, p_expected_state: request.state, p_operation_id: request.operation_id });
  if (!error) return { ok: true, message: 'Excerpt moved to the recycle bin. It is no longer public and will not be published automatically.' };
  if (error.code === 'PGRST202') return { ok: false, message: 'Recycling needs database migration 20261202040810. Nothing was changed.' };
  if (error.code === '40001') return { ok: false, message: 'This excerpt or its publication state changed since the page loaded. Nothing was changed. Reload and review it.' };
  if (error.code === '22023' || error.code === 'P0002') return { ok: false, message: 'This excerpt is already recycled or no longer exists.' };
  return { ok: false, message: 'The excerpt could not be recycled. Nothing was changed; trying again is safe.' };
}

/** What the confirmation says, by effective state; null where this action does not apply (drafts and recycled excerpts). */
export function recycleOffer(row: { status: string; publish_at: string | null; deleted_at: string | null }): { state: 'published' | 'scheduled' | 'unpublished'; warning: string } | null {
  const state = effectiveState(row);
  if (state === 'published') return { state, warning: 'The excerpt leaves the public site immediately.' };
  if (state === 'scheduled') return { state, warning: 'The scheduled publication is cancelled.' };
  return state === 'unpublished' ? { state, warning: 'The excerpt stays private.' } : null;
}
