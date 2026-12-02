import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { BULK_LIMIT, type SelectMode } from '../lib/bulk';
import { binTypes } from './recycle-bin';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string; details?: string | null } | null }>;
export type BulkAction = 'recycle' | 'restore';
export type BulkResult = { ok: true; count: number } | { ok: false; message: string; recordId?: string };

const version = z.coerce.number().int().positive();
/** A checkbox value: `type:id:revision:draftRevision:state`, as the page displayed them. The last two apply to excerpts being recycled. */
const itemSchema = z.tuple([z.enum(binTypes), z.uuid(), version, z.union([z.literal(''), version]), z.enum(['', 'draft', 'published', 'scheduled', 'unpublished'])]);
const recyclable = ([type, , , , state]: z.infer<typeof itemSchema>) => type === 'excerpt' ? state !== '' : type !== 'edition';

export const selectMode = (url: URL): SelectMode | null => {
  const value = url.searchParams.get('select');
  return value === 'page' || value === 'all' ? value : null;
};

/** Loads one page, or every match when all were asked for and they fit within the limit. A partial "all" is never returned. */
export async function loadSelectable<L extends { items: unknown[]; total: number }>(mode: SelectMode | null, load: (size?: number) => Promise<L>): Promise<{ listing: L; mode: SelectMode | null }> {
  if (mode === 'all') {
    const listing = await load(BULK_LIMIT);
    if (listing.total <= BULK_LIMIT && listing.items.length === listing.total) return { listing, mode };
    return { listing: await load(), mode: 'page' };
  }
  return { listing: await load(), mode };
}

/** Recycles or restores records in one database transaction. A longer selection is refused whole, never shortened. */
export async function applyBulkAction(client: AdminClient, form: FormData, adminId: string, action: BulkAction): Promise<BulkResult> {
  const refuse = (message: string, recordId?: string): BulkResult => ({ ok: false, message, ...(recordId ? { recordId } : {}) });
  if (form.get('admin_id') !== adminId) return refuse('A different administrator is signed in. Nothing was changed.');
  if (form.get('confirmed') !== 'yes') return refuse('A bulk action needs confirmation. Enable JavaScript and try again. Nothing was changed.');
  const values = form.getAll('item');
  if (!values.length) return refuse('Select at least one record. Nothing was changed.');
  if (values.length > BULK_LIMIT) return refuse(`One action takes at most ${BULK_LIMIT} records; ${values.length} were selected. Nothing was changed.`);
  const operation = z.uuid().safeParse(form.get('operation_id'));
  const parsed = values.map((value) => itemSchema.safeParse(typeof value === 'string' ? value.split(':') : []));
  const items = parsed.flatMap((result) => result.success ? [result.data] : []);
  if (!operation.success || items.length !== values.length || new Set(items.map((item) => item[1])).size !== items.length
    || (action === 'recycle' && !items.every(recyclable))) return refuse('The selection could not be verified. Reload and try again. Nothing was changed.');
  const { error } = await (client.rpc.bind(client) as unknown as Rpc)(action === 'recycle' ? 'admin_bulk_recycle' : 'admin_bulk_restore', {
    p_items: items.map(([type, id, revision, draft, state]) => action === 'recycle' && type === 'excerpt' ? { type, id, revision, draft_revision: draft === '' ? null : draft, state } : { type, id, revision }),
    p_operation_id: operation.data,
  });
  if (!error) return { ok: true, count: items.length };
  const recordId = z.uuid().safeParse(error.details).data;
  if (error.code === 'PGRST202') return refuse('Bulk actions need database migration 20261202040910. Nothing was changed.');
  if (error.code === '40001') return refuse('A selected record changed since the page loaded, so the whole action was refused. Nothing was changed. Review and select again.', recordId);
  if (error.code === '23503') return refuse(action === 'recycle'
    ? 'A selected record is still used by other records or the homepage, so the whole action was refused. Nothing was changed. Deselect it or reassign its uses.'
    : 'A selected record depends on one that is still recycled, so the whole action was refused. Restore both together. Nothing was changed.', recordId);
  if (error.code === '42501') return refuse('Your administrator session is no longer authorized.');
  return refuse('The bulk action failed. Nothing was changed.', recordId);
}
