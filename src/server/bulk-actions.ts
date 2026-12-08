import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { BULK_LIMIT, type SelectMode } from '../lib/bulk';
import { BIN_LABELS, binTypes, type BinType } from './recycle-bin';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message: string; details?: string | null } | null }>;
export type BulkAction = 'recycle' | 'restore' | 'purge';
/** One selected record's outcome. A skipped record carries the reason it was left alone. */
export interface BulkOutcome { type: BinType; id: string; label: string; reason?: string }
/** `ok: false` means the whole request was refused before anything happened; otherwise each record has its own outcome. */
export type BulkResult = { ok: true; count: number; processed: BulkOutcome[]; skipped: BulkOutcome[]; repeated: boolean } | { ok: false; message: string; recordId?: string };

const version = z.coerce.number().int().positive();
/** A checkbox value: `type:id:revision:draftRevision:state`, as the page displayed them. The last two apply to excerpts being recycled. */
const itemSchema = z.tuple([z.enum(binTypes), z.uuid(), version, z.union([z.literal(''), version]), z.enum(['', 'draft', 'published', 'scheduled', 'unpublished'])]);
// An excerpt needs the state the page showed; every other record can always be recycled.
const recyclable = ([type, , , , state]: z.infer<typeof itemSchema>) => type !== 'excerpt' || state !== '';

const FUNCTIONS: Record<BulkAction, string> = { recycle: 'admin_bulk_recycle', restore: 'admin_bulk_restore', purge: 'admin_bulk_purge' };
const MIGRATION = '20261207100110';

/** A refusal of the whole request. The database call is one transaction, so a refusal with a code changed nothing. */
function refusal(action: BulkAction, code: string | undefined): string {
  const verb = action === 'purge' ? 'deleted' : action === 'restore' ? 'restored' : 'moved';
  if (code === 'PGRST202') return `Bulk actions need database migration ${MIGRATION}. Nothing was ${verb}.`;
  if (code === '22023') return `This request could not be accepted, so nothing was ${verb}. Reload and select again.`;
  if (code === '42501') return `Your administrator session is no longer authorized. Nothing was ${verb}.`;
  if (code === '40P01' || code === '55P03' || code === '57014') return `The records were busy, so nothing was ${verb}. Try again.`;
  if (!code) return 'The result could not be confirmed. Reload the list to see what changed before trying again.';
  return `The action failed, so nothing was ${verb}. Try again.`;
}

const outcome = (value: unknown): BulkOutcome[] => (Array.isArray(value) ? value : []).flatMap((entry): BulkOutcome[] => {
  if (!entry || typeof entry !== 'object') return [];
  const item = entry as Partial<Record<'type' | 'id' | 'label' | 'reason', unknown>>;
  if (typeof item.id !== 'string' || !(binTypes as readonly unknown[]).includes(item.type)) return [];
  return [{ type: item.type as BinType, id: item.id, label: typeof item.label === 'string' && item.label ? item.label : 'Untitled', ...(typeof item.reason === 'string' ? { reason: item.reason } : {}) }];
});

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

/**
 * Recycles, restores or permanently deletes the selected records. Each record is handled on its own: one that cannot be
 * processed is skipped with a reason and never stops the others. A longer selection is refused whole, never shortened.
 */
export async function applyBulkAction(client: AdminClient, form: FormData, adminId: string, action: BulkAction): Promise<BulkResult> {
  const refuse = (message: string, recordId?: string): BulkResult => ({ ok: false, message, ...(recordId ? { recordId } : {}) });
  if (form.get('admin_id') !== adminId) return refuse('A different administrator is signed in. Nothing was changed.');
  // Moving to the recycle bin and restoring can be undone. Only permanent deletion asks for confirmation.
  if (action === 'purge' && form.get('confirmed') !== 'yes') return refuse('Deleting permanently needs confirmation. Enable JavaScript and try again. Nothing was deleted.');
  if (action === 'purge' && form.get('confirmation') !== 'DELETE') return refuse('Type DELETE exactly to confirm. Nothing was deleted.');
  const values = form.getAll('item');
  if (!values.length) return refuse('Select at least one record. Nothing was changed.');
  if (values.length > BULK_LIMIT) return refuse(`One action takes at most ${BULK_LIMIT} records; ${values.length} were selected. Nothing was changed.`);
  const operation = z.uuid().safeParse(form.get('operation_id'));
  const parsed = values.map((value) => itemSchema.safeParse(typeof value === 'string' ? value.split(':') : []));
  const items = parsed.flatMap((result) => result.success ? [result.data] : []);
  if (!operation.success || items.length !== values.length || new Set(items.map((item) => item[1])).size !== items.length
    || (action === 'recycle' && !items.every(recyclable))) return refuse('The selection could not be verified. Reload and try again. Nothing was changed.');
  const { data, error } = await (client.rpc.bind(client) as unknown as Rpc)(FUNCTIONS[action], {
    ...(action === 'purge' ? { p_confirmation: 'DELETE' } : {}),
    p_items: items.map(([type, id, revision, draft, state]) => action === 'recycle' && type === 'excerpt' ? { type, id, revision, draft_revision: draft === '' ? null : draft, state } : { type, id, revision }),
    p_operation_id: operation.data,
  });
  if (error) return refuse(refusal(action, error.code), z.uuid().safeParse(error.details).data);
  const reply = (data && typeof data === 'object' && !Array.isArray(data) ? data : null) as { processed?: unknown; skipped?: unknown; repeated?: unknown } | null;
  // A database still on the earlier all-or-nothing functions answers with a number: everything was processed.
  const processed = reply ? outcome(reply.processed) : items.map(([type, id]) => ({ type, id, label: 'Untitled' }));
  const skipped = reply ? outcome(reply.skipped) : [];
  return { ok: true, count: processed.length, processed, skipped, repeated: reply?.repeated === true };
}

const PAST: Record<BulkAction, string> = { recycle: 'moved to the recycle bin', restore: 'restored', purge: 'deleted permanently' };
const plural = (count: number) => `${count} ${count === 1 ? 'record' : 'records'}`;

/** The sentence shown after a bulk action: what was done, then every record that was skipped and why. */
export function describeBulk(action: BulkAction, result: Extract<BulkResult, { ok: true }>): { text: string; failed: boolean } {
  const done = result.processed.length ? `${plural(result.processed.length)} ${PAST[action]}${action === 'restore' ? '. Nothing was published.' : '.'}` : `No records were ${PAST[action].replace(' to the recycle bin', '')}.`;
  if (!result.skipped.length) return { text: done, failed: false };
  const left = result.skipped.map((item) => `${BIN_LABELS[item.type]} “${item.label}”: ${item.reason ?? 'It could not be processed.'}`).join(' ');
  return { text: `${done} ${plural(result.skipped.length)} skipped. ${left}`, failed: !result.processed.length };
}
