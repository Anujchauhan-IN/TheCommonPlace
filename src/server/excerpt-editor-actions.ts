import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../database.types';
import type { ExcerptValues } from './excerpt-records';
import { inlineAuthorPayload, saveSourceRecord, type SourceCollection } from './source-records';

export type InlineKind = 'author' | 'book' | 'edition' | 'topic';
export interface InlineSourceResult { ok: boolean; values: ExcerptValues; kind: InlineKind; message: string; fieldErrors?: Record<string, string[]> }

function text(form: FormData, name: string): string { const value = form.get(name); return typeof value === 'string' ? value : ''; }
function sourceForm(entries: Record<string, string | string[]>): FormData { const result = new FormData(); for (const [key, value] of Object.entries(entries)) for (const item of Array.isArray(value) ? value : [value]) result.append(key, item); return result; }

export async function createInlineSource(
  client: SupabaseClient<Database>,
  kind: InlineKind,
  form: FormData,
  values: ExcerptValues,
): Promise<InlineSourceResult> {
  let collection: SourceCollection;
  let payload: FormData;
  if (kind === 'author') {
    collection = 'authors';
    payload = inlineAuthorPayload(form);
  } else if (kind === 'book') {
    collection = 'books';
    const author = text(form, 'inline_book_author_ids');
    payload = sourceForm({ title: text(form, 'inline_book_title'), slug: '', original_title: '', publication_year: '', date_label: '', description: text(form, 'inline_book_description'), author_ids: author ? [author] : [] });
  } else if (kind === 'edition') {
    collection = 'editions';
    payload = sourceForm({ book_id: text(form, 'inline_edition_book_id'), title: text(form, 'inline_edition_title'), translator: text(form, 'inline_edition_translator'), publisher: text(form, 'inline_edition_publisher'), publication_year: '', date_label: '', source_url: text(form, 'inline_edition_source_url') });
  } else {
    collection = 'topics';
    payload = sourceForm({ name: text(form, 'inline_topic_name'), slug: '', description: text(form, 'inline_topic_description') });
  }
  const result = await saveSourceRecord(client, collection, payload, null, null);
  if (!result.ok || !result.id) {
    const localError = result.fieldErrors ? Object.values(result.fieldErrors).flat()[0] : undefined;
    return result.fieldErrors
      ? { ok: false, values, kind, message: result.message ?? localError ?? `Check the ${kind} fields and try again.`, fieldErrors: result.fieldErrors }
      : { ok: false, values, kind, message: result.message ?? `Check the ${kind} fields and try again.` };
  }
  if (kind === 'author') values.author_id = result.id;
  if (kind === 'book') values.book_id = result.id;
  if (kind === 'edition') { values.book_id = text(form, 'inline_edition_book_id'); values.edition_id = result.id; }
  if (kind === 'topic') values.topic_ids = [...new Set([...(Array.isArray(values.topic_ids) ? values.topic_ids : []), result.id])];
  return { ok: true, values, kind, message: `The new ${kind} was saved and selected.` };
}
