import type { DraftSnapshot } from '../autosave/snapshot';

/** The comparable content of one excerpt version. Empty text means "not set". */
export interface VersionFields {
  title: string; body: string; classification: string; author_id: string; book_id: string; edition_id: string; topic_ids: string[];
  source_title: string; source_date_label: string; chapter: string; page_reference: string; source_url: string; context: string; seo_title: string; seo_description: string;
}
const text = (value: unknown) => typeof value === 'string' ? value : '';

/** A stored revision snapshot (`{ excerpt, topic_ids }`), or null when it is not one. */
export function fromRevision(snapshot: unknown): VersionFields | null {
  const source = snapshot as { excerpt?: Record<string, unknown>; topic_ids?: unknown } | null;
  const row = source?.excerpt;
  if (!row || typeof row !== 'object') return null;
  const topics = Array.isArray(source.topic_ids) ? source.topic_ids.filter((item): item is string => typeof item === 'string') : [];
  return fromRecord(row, topics);
}
export function fromRecord(row: Record<string, unknown>, topicIds: string[]): VersionFields {
  return {
    title: text(row.title), body: text(row.body), classification: text(row.classification), author_id: text(row.author_id), book_id: text(row.book_id), edition_id: text(row.edition_id),
    topic_ids: [...new Set(topicIds)].sort(), source_title: text(row.source_title), source_date_label: text(row.source_date_label), chapter: text(row.chapter),
    page_reference: text(row.page_reference), source_url: text(row.source_url), context: text(row.context), seo_title: text(row.seo_title), seo_description: text(row.seo_description),
  };
}
export const fromWorking = (snapshot: DraftSnapshot): VersionFields => fromRecord({ ...snapshot }, snapshot.topic_ids);

export interface Part { kind: 'same' | 'added' | 'removed'; text: string }
const paragraphs = (value: string) => value === '' ? [] : value.split(/\n{2,}/);

/** Paragraph-level difference by longest common subsequence; unchanged paragraphs are kept as context. */
export function paragraphDiff(before: string, after: string): Part[] {
  const a = paragraphs(before), b = paragraphs(after);
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const parts: Part[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { parts.push({ kind: 'same', text: a[i]! }); i++; j++; }
    else if (i < a.length && (j === b.length || table[i + 1]![j]! >= table[i]![j + 1]!)) parts.push({ kind: 'removed', text: a[i++]! });
    else parts.push({ kind: 'added', text: b[j++]! });
  }
  return parts;
}

export interface Names { author(id: string): string; book(id: string): string; edition(id: string): string; topic(id: string): string }
export interface FieldChange { label: string; before: string; after: string }

/** Every field other than the passage that differs, with sources shown by name. */
export function changedFields(before: VersionFields, after: VersionFields, names: Names): FieldChange[] {
  const show = (fields: VersionFields) => ({
    Title: fields.title, Classification: fields.classification ? fields.classification.charAt(0).toUpperCase() + fields.classification.slice(1) : '',
    Author: fields.author_id ? names.author(fields.author_id) : '', Book: fields.book_id ? names.book(fields.book_id) : '', Edition: fields.edition_id ? names.edition(fields.edition_id) : '',
    Topics: fields.topic_ids.map((id) => names.topic(id)).sort().join(', '), 'Source title': fields.source_title, 'Source date': fields.source_date_label, 'Chapter or section': fields.chapter,
    'Page reference': fields.page_reference, 'Source URL': fields.source_url, 'Editorial context': fields.context, 'SEO title': fields.seo_title, 'SEO description': fields.seo_description,
  });
  const left = show(before), right = show(after);
  return (Object.keys(left) as Array<keyof typeof left>).filter((label) => left[label] !== right[label]).map((label) => ({ label, before: left[label], after: right[label] }));
}

export const actionLabel = (action: string | null | undefined) => { const value = (action ?? '').trim() || 'saved'; return value.charAt(0).toUpperCase() + value.slice(1); };
