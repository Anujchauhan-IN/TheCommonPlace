import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { emptySourceValues, recordToFormValues, saveSourceRecord, setSourceRecycled } from './source-records';

type AdminClient = SupabaseClient<Database>;
export type EditionSaved = 'created' | 'updated' | 'recycled' | 'restored';

/** Edition pages and actions return to the book that holds the edition. */
export const editionReturn = (bookId: string, saved: EditionSaved) => `/admin/books/${bookId}/edit?saved=${saved}&edition=1#editions`;
export const editionMessage = (saved: string | null) => saved === 'created' ? 'Edition created.' : saved === 'updated' ? 'Edition changes saved.' : saved === 'recycled' ? 'Edition moved to the recycle bin.' : saved === 'restored' ? 'Edition restored.' : null;

export interface BookEdition { id: string; revision: number; deletedAt: string | null; label: string; detail: string; excerpts: number; values: Record<string, string | string[]> }

export async function listBookEditions(client: AdminClient, bookId: string): Promise<BookEdition[]> {
  const { data, error } = await client.from('editions').select('*').eq('book_id', bookId).order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  const ids = data.map((row) => row.id);
  const uses = ids.length ? await client.from('excerpts').select('edition_id').in('edition_id', ids) : { data: [], error: null };
  if (uses.error) throw new Error(uses.error.message);
  return data.map((row) => ({
    id: row.id, revision: row.revision, deletedAt: row.deleted_at, label: row.title ?? row.publisher ?? 'Untitled edition',
    detail: [row.translator, row.title ? row.publisher : null, row.date_label ?? row.publication_year].filter(Boolean).join(' · '),
    excerpts: uses.data.filter((excerpt) => excerpt.edition_id === row.id).length,
    values: recordToFormValues('editions', row),
  }));
}

export interface EditionFailure { editionId: string | null; message: string; values: Record<string, string | string[]>; errors: Record<string, string[]> }
export type EditionResult = { ok: true; saved: EditionSaved } | ({ ok: false } & EditionFailure);

/** Creates, edits, recycles or restores an edition of one book through the existing validation and database functions. */
export async function applyEditionAction(client: AdminClient, bookId: string, form: FormData): Promise<EditionResult> {
  const action = z.enum(['create', 'update', 'recycle', 'restore']).safeParse(form.get('edition_action'));
  const id = z.uuid().safeParse(form.get('edition_id')).data ?? null;
  const fail = (message: string, values = emptySourceValues('editions'), errors: Record<string, string[]> = {}): EditionResult => ({ ok: false, editionId: id, message, values, errors });
  if (!action.success) return fail('Unknown edition action.');
  let revision: number | null = null;
  if (action.data !== 'create') {
    revision = z.coerce.number().int().positive().safeParse(form.get('edition_revision')).data ?? null;
    if (!id || revision === null) return fail('The revision token is invalid. Reload before continuing.');
    // The edition must belong to the book whose page sent the request.
    const owner = await client.from('editions').select('book_id').eq('id', id).maybeSingle();
    if (owner.error || owner.data?.book_id !== bookId) return fail('That edition does not belong to this book. Nothing was changed.');
    if (action.data !== 'update') {
      const result = await setSourceRecycled(client, 'editions', id, revision, action.data === 'recycle');
      return result.ok ? { ok: true, saved: action.data === 'recycle' ? 'recycled' : 'restored' } : fail(result.message ?? 'The state could not be changed.');
    }
  }
  const fields = new FormData();
  for (const name of Object.keys(emptySourceValues('editions'))) { const value = form.get(name); fields.set(name, typeof value === 'string' ? value : ''); }
  fields.set('book_id', bookId);
  const result = await saveSourceRecord(client, 'editions', fields, action.data === 'create' ? null : id, revision);
  if (result.ok) return { ok: true, saved: action.data === 'create' ? 'created' : 'updated' };
  return fail(result.message ?? 'Check the edition fields and try again.', result.values, result.fieldErrors ?? {});
}
