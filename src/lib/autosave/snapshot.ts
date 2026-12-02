/** Versioned working-draft format shared by the editor, the server and a later offline workspace. */
export const SNAPSHOT_FIELDS = ['body', 'title', 'slug', 'author_id', 'book_id', 'edition_id', 'chapter', 'page_reference', 'source_url', 'context', 'seo_title', 'seo_description', 'classification', 'source_title', 'source_date_label'] as const;
export type SnapshotField = (typeof SNAPSHOT_FIELDS)[number];
export type DraftSnapshot = { schema: 1; topic_ids: string[] } & Record<SnapshotField, string>;

export const plainNewlines = (value: string) => value.replace(/\r\n?/g, '\n');

/** Normalizes any field source so equal content always compares equal. A blank slug means automatic. */
export function toSnapshot(source: Record<string, unknown>): DraftSnapshot {
  const topics = Array.isArray(source.topic_ids) ? source.topic_ids.filter((item): item is string => typeof item === 'string' && item !== '') : [];
  const snapshot = { schema: 1, topic_ids: [...new Set(topics)].sort() } as DraftSnapshot;
  for (const field of SNAPSHOT_FIELDS) { const value = source[field]; snapshot[field] = typeof value === 'string' ? plainNewlines(value) : ''; }
  return snapshot;
}

export function sameSnapshot(left: DraftSnapshot, right: DraftSnapshot): boolean {
  return SNAPSHOT_FIELDS.every((field) => left[field] === right[field]) && left.topic_ids.join() === right.topic_ids.join();
}
