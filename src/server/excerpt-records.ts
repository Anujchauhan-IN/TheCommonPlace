import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database, Enums, Tables } from '../../database.types';
import { plainNewlines, toSnapshot } from '../lib/autosave/snapshot';
import { effectiveState, type EffectiveState } from '../lib/publication/state';
import { slugRedirectsElsewhere } from './redirected-slug';

type AdminClient = SupabaseClient<Database>;
type RpcResult = { data: unknown; error: { code?: string; message: string } | null };
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;

const codePoints = (value: string) => Array.from(value).length;
const optionalText = (maximum: number) => z.string().refine((value) => codePoints(value.trim()) <= maximum, `Use no more than ${maximum} characters.`).transform((value) => value.trim());
const optionalId = z.union([z.literal(''), z.uuid()]).transform((value) => value || null);
const slugSchema = z.string().trim().max(120).refine((value) => value === '' || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value), 'Use lowercase letters, numbers and single hyphens.');
const urlSchema = z.union([z.literal(''), z.url().max(2048).refine((value) => value.startsWith('http://') || value.startsWith('https://'), 'Use an HTTP or HTTPS URL.')]);
export const excerptClassifications = ['quotation','passage','essay','letter','speech','poem','article','other'] as const satisfies readonly Enums<'excerpt_classification'>[];
export const classificationLabel = (value: string | null | undefined) => value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Not specified';
const excerptSchema = z.object({
  body: z.string().min(1, 'Enter the excerpt body.').refine((value) => codePoints(value) <= 100_000, 'Use no more than 100,000 characters.'),
  title: optionalText(200), slug: slugSchema, author_id: optionalId, book_id: optionalId, edition_id: optionalId,
  topic_ids: z.array(z.uuid()).max(100), chapter: optionalText(500), page_reference: optionalText(500), source_url: urlSchema,
  context: optionalText(20_000), seo_title: optionalText(200), seo_description: optionalText(500),
  classification: z.union([z.literal(''), z.enum(excerptClassifications)]).transform((value) => value || null),
  source_title: optionalText(300), source_date_label: optionalText(200),
}).superRefine((value, context) => {
  if (value.edition_id && !value.book_id) context.addIssue({ code: 'custom', path: ['edition_id'], message: 'Select the edition’s book first.' });
  if (new Set(value.topic_ids).size !== value.topic_ids.length) context.addIssue({ code: 'custom', path: ['topic_ids'], message: 'Each topic may be selected only once.' });
});

/** Full validation shared by explicit save and publication. */
export const validateExcerptValues = (values: ExcerptValues) => excerptSchema.safeParse(values);

export type ExcerptRecord = Tables<'excerpts'>;
export interface ExcerptValues { [key: string]: string | string[] }
export interface ExcerptListItem { effective: EffectiveState; publishAt: string | null; uncommitted: boolean; draftRevision: number | null; id: string; title: string | null; body: string; slug: string; status: string; updatedAt: string; revision: number; author: string | null; book: string | null }
export interface ExcerptListResult { items: ExcerptListItem[]; total: number; page: number; pageCount: number; query: string; sort: string; status: string }
export interface ExcerptOptions {
  authors: Array<{ id: string; label: string }>;
  books: Array<{ id: string; label: string; authorIds: string[] }>;
  editions: Array<{ id: string; label: string; bookId: string }>;
  topics: Array<{ id: string; label: string }>;
}
export interface ExcerptSaveResult { ok: boolean; id?: string; revision?: number; message?: string; fieldErrors?: Record<string, string[]>; values: ExcerptValues; duplicateCount?: number }

export function emptyExcerptValues(): ExcerptValues {
  return { body: '', title: '', slug: '', author_id: '', book_id: '', edition_id: '', topic_ids: [], chapter: '', page_reference: '', source_url: '', context: '', seo_title: '', seo_description: '', classification: '', source_title: '', source_date_label: '' };
}

export function excerptToValues(record: ExcerptRecord, topicIds: string[]): ExcerptValues {
  const text = (value: string | null) => value ?? '';
  return { body: record.body, title: text(record.title), slug: record.slug, author_id: text(record.author_id), book_id: text(record.book_id), edition_id: text(record.edition_id), topic_ids: topicIds, chapter: text(record.chapter), page_reference: text(record.page_reference), source_url: text(record.source_url), context: text(record.context), seo_title: text(record.seo_title), seo_description: text(record.seo_description), classification: text(record.classification), source_title: text(record.source_title), source_date_label: text(record.source_date_label) };
}

export function excerptValuesFromForm(form: FormData): ExcerptValues {
  const values = emptyExcerptValues();
  for (const key of Object.keys(values)) {
    if (key === 'topic_ids') values[key] = form.getAll(key).filter((value): value is string => typeof value === 'string');
    else { const value = form.get(key); values[key] = typeof value === 'string' ? plainNewlines(value) : ''; }
  }
  return values;
}

function cleanQuery(value: string | null): string { return Array.from((value ?? '').trim()).slice(0, 200).join(''); }
function escapeLike(value: string): string { return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_'); }
function positiveInteger(value: string | null): number { const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1; }

/** Titles and passages of uncommitted working drafts, for private listings only. */
export async function getWorkingText(client: AdminClient, ids: string[]): Promise<Map<string, { title: string | null; body: string; revision: number }>> {
  if (!ids.length) return new Map();
  const { data, error } = await client.from('excerpt_working_drafts').select('excerpt_id,snapshot,draft_revision').in('excerpt_id', ids);
  if (error) throw new Error(error.message);
  return new Map((data ?? []).map((row) => { const snapshot = toSnapshot(row.snapshot as Record<string, unknown>); return [row.excerpt_id, { title: snapshot.title || null, body: snapshot.body, revision: row.draft_revision }]; }));
}

export async function listExcerpts(client: AdminClient, url: URL, size = 20): Promise<ExcerptListResult> {
  const query = cleanQuery(url.searchParams.get('q'));
  const page = size === 20 ? positiveInteger(url.searchParams.get('page')) : 1;
  const requestedSort = url.searchParams.get('sort') ?? 'updated';
  const sort = ['updated', 'created', 'title'].includes(requestedSort) ? requestedSort : 'updated';
  const requestedStatus = url.searchParams.get('status') ?? 'all';
  const status = ['all', 'draft', 'unpublished', 'published', 'scheduled', 'live', 'recycled'].includes(requestedStatus) ? requestedStatus : 'all';
  const from = (page - 1) * size;
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  let builder = client.from('excerpts').select('id,title,body,slug,status,publish_at,deleted_at,updated_at,revision,authors(name),books(title)', { count: 'exact' });
  if (status === 'recycled') builder = builder.not('deleted_at', 'is', null);
  else {
    builder = builder.is('deleted_at', null);
    if (status === 'live') builder = builder.in('status', ['published', 'scheduled']).lte('publish_at', timestamp);
    else if (status === 'scheduled') builder = builder.in('status', ['published', 'scheduled']).gt('publish_at', timestamp);
    else if (status !== 'all') builder = builder.eq('status', status as 'draft' | 'unpublished' | 'published');
  }
  if (query) { const pattern = `%${escapeLike(query)}%`; builder = builder.or(`title.ilike.${pattern},body.ilike.${pattern},slug.ilike.${pattern}`); }
  const orderColumn = sort === 'created' ? 'created_at' : sort === 'title' ? 'title' : 'updated_at';
  const { data, error, count } = await builder.order(orderColumn, { ascending: sort === 'title', nullsFirst: false }).range(from, from + size - 1);
  if (error) throw new Error(error.message);
  const working = await getWorkingText(client, (data ?? []).map((row) => row.id));
  const items = (data ?? []).map((row): ExcerptListItem => {
    const draft = working.get(row.id);
    return {
      id: row.id, title: draft ? draft.title : row.title, body: draft ? draft.body : row.body, uncommitted: Boolean(draft), draftRevision: draft?.revision ?? null,
      slug: row.slug, status: row.status, effective: effectiveState(row, now), publishAt: row.publish_at, updatedAt: row.updated_at, revision: row.revision,
      author: row.authors?.name ?? null, book: row.books?.title ?? null,
    };
  });
  const total = count ?? 0;
  return { items, total, page, pageCount: Math.max(1, Math.ceil(total / size)), query, sort, status };
}

export async function getExcerpt(client: AdminClient, id: string): Promise<{ record: ExcerptRecord; topicIds: string[] } | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const [record, topics] = await Promise.all([
    client.from('excerpts').select('*').eq('id', id).maybeSingle(),
    client.from('excerpt_topics').select('topic_id').eq('excerpt_id', id),
  ]);
  if (record.error || topics.error) throw new Error(record.error?.message ?? topics.error?.message ?? 'Unable to load excerpt.');
  return record.data ? { record: record.data, topicIds: (topics.data ?? []).map((item) => item.topic_id) } : null;
}

export async function getExcerptOptions(client: AdminClient): Promise<ExcerptOptions> {
  const [authors, books, relationships, editions, topics] = await Promise.all([
    client.from('authors').select('id,name').is('deleted_at', null).order('name').limit(1000),
    client.from('books').select('id,title').is('deleted_at', null).order('title').limit(1000),
    client.from('book_authors').select('book_id,author_id').order('position'),
    client.from('editions').select('id,title,publisher,book_id').is('deleted_at', null).order('updated_at', { ascending: false }).limit(1000),
    client.from('topics').select('id,name').is('deleted_at', null).order('name').limit(1000),
  ]);
  const error = authors.error ?? books.error ?? relationships.error ?? editions.error ?? topics.error;
  if (error) throw new Error(error.message);
  const authorIdsByBook = new Map<string, string[]>();
  for (const relationship of relationships.data ?? []) authorIdsByBook.set(relationship.book_id, [...(authorIdsByBook.get(relationship.book_id) ?? []), relationship.author_id]);
  return {
    authors: (authors.data ?? []).map((row) => ({ id: row.id, label: row.name })),
    books: (books.data ?? []).map((row) => ({ id: row.id, label: row.title, authorIds: authorIdsByBook.get(row.id) ?? [] })),
    // An edition without a book cannot be chosen: an excerpt that names an edition must name its book.
    editions: (editions.data ?? []).flatMap((row) => row.book_id ? [{ id: row.id, label: row.title ?? row.publisher ?? 'Untitled edition', bookId: row.book_id }] : []),
    topics: (topics.data ?? []).map((row) => ({ id: row.id, label: row.name })),
  };
}

function slugify(value: string): string { return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 110) || 'excerpt'; }
export async function availableSlug(client: AdminClient, requested: string, title: string, body: string, id: string | null): Promise<string> {
  const base = requested || slugify(title || Array.from(body).slice(0, 70).join(''));
  // An automatic slug this excerpt already holds is kept, so a retried save submits the identical value.
  if (!requested && id) {
    const { data, error } = await client.from('excerpts').select('slug').eq('id', id).limit(1);
    if (error) throw new Error(error.message);
    const held = data[0]?.slug;
    if (typeof held === 'string' && new RegExp(`^${base}(-[0-9]+)?$`).test(held)) return held;
  }
  for (let suffix = 1; suffix < 1000; suffix++) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`;
    let lookup = client.from('excerpts').select('id').eq('slug', candidate);
    if (id) lookup = lookup.neq('id', id);
    const { data, error } = await lookup.limit(1);
    if (error) throw new Error(error.message);
    if (!data.length && !await slugRedirectsElsewhere(client, 'excerpts', candidate, id)) return candidate;
    if (requested) throw new Error('slug_conflict');
  }
  throw new Error('slug_conflict');
}

export async function countExcerptDuplicates(client: AdminClient, body: string, id: string | null): Promise<number> {
  if (!body) return 0;
  const { data, error } = await (client.rpc as unknown as Rpc)('admin_count_excerpt_duplicates', { p_body: body, p_exclude_id: id });
  if (error) throw new Error(error.message);
  return typeof data === 'number' ? data : 0;
}

function rpcMessage(error: { code?: string; message: string }): string {
  if (error.code === '40001') return 'This excerpt changed in another session. Reload before saving again.';
  if (error.code === '23503') return 'A selected source is unavailable, recycled, or incompatible. Your entered text is unchanged.';
  if (error.code === '23505') return 'That slug or association already exists.';
  if (error.code === '55000') return 'Published and scheduled excerpts keep changes in a private working draft. The live version is unchanged.';
  if (error.code === '42501') return 'Your administrator session is no longer authorized.';
  return 'The excerpt could not be saved. No content was modified.';
}
function firstRecord(data: unknown): Record<string, unknown> | null { if (Array.isArray(data)) return (data[0] as Record<string, unknown> | undefined) ?? null; return data && typeof data === 'object' ? data as Record<string, unknown> : null; }

/** The identifier-based slug a never-saved draft holds until its first explicit save. */
export const provisionalSlug = (id: string) => `excerpt-${id.replaceAll('-', '')}`;
export interface CommitTarget { id: string; revision: number | null; draftRevision: number | null; mutationId: string }

/** Explicit save: validates fully, then applies the working draft to the excerpt as one revision. */
export async function saveExcerpt(client: AdminClient, form: FormData, target: CommitTarget): Promise<ExcerptSaveResult> {
  const { id } = target;
  const values = excerptValuesFromForm(form);
  const result = excerptSchema.safeParse(values);
  if (!result.success) return { ok: false, fieldErrors: z.flattenError(result.error).fieldErrors, values };
  try {
    const parsed = result.data;
    const requested = parsed.slug === provisionalSlug(id) ? '' : parsed.slug;
    const finalSlug = await availableSlug(client, requested, parsed.title, parsed.body, id);
    values.slug = finalSlug;
    const duplicateCount = await countExcerptDuplicates(client, parsed.body, id);
    const { data, error } = await (client.rpc as unknown as Rpc)('admin_commit_working_draft', {
      p_id: id, p_base_revision: target.revision, p_draft_revision: target.draftRevision, p_mutation_id: target.mutationId, p_slug: finalSlug, p_title: parsed.title, p_body: parsed.body,
      p_author_id: parsed.author_id, p_book_id: parsed.book_id, p_edition_id: parsed.edition_id, p_topic_ids: parsed.topic_ids,
      p_chapter: parsed.chapter, p_page_reference: parsed.page_reference, p_source_url: parsed.source_url, p_context: parsed.context,
      p_seo_title: parsed.seo_title, p_seo_description: parsed.seo_description,
      p_classification: parsed.classification, p_source_title: parsed.source_title, p_source_date_label: parsed.source_date_label,
    });
    if (error) return { ok: false, message: rpcMessage(error), values, duplicateCount };
    const record = firstRecord(data);
    if (typeof record?.id === 'string') return typeof record.revision === 'number'
      ? { ok: true, id: record.id, revision: record.revision, values, duplicateCount }
      : { ok: true, id: record.id, values, duplicateCount };
    return { ok: false, message: 'The database returned no saved excerpt.', values };
  } catch (error) {
    if (error instanceof Error && error.message === 'slug_conflict') return { ok: false, fieldErrors: { slug: ['That slug is already in use.'] }, values };
    return { ok: false, message: 'The excerpt could not be saved. Confirm the working-draft migration is applied and try again.', values };
  }
}
