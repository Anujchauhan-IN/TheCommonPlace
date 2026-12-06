import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../database.types';

/** Read-only view of the private audit log. Metadata and the actor identifier are never read. */
export const ACTIVITY_PAGE_SIZE = 20;

const LABELS: Record<string, string> = {
  'excerpt.created': 'Excerpt created', 'excerpt.updated': 'Excerpt updated', 'excerpt.draft_created': 'Draft started',
  'excerpt.draft_discarded': 'Working changes discarded', 'excerpt.committed': 'Draft saved', 'excerpt.publication': 'Publication changed',
  'excerpt.recycled': 'Excerpt moved to the recycle bin', 'excerpt.restored': 'Earlier version restored to a working copy',
  'excerpt.restored_from_bin': 'Excerpt restored from the recycle bin', 'recycle.purged': 'Deleted permanently',
  'bulk.recycled': 'Several records moved to the recycle bin', 'bulk.restored': 'Several records restored', 'bulk.purged': 'Several records deleted permanently',
  'homepage.saved': 'Homepage saved', 'settings.saved': 'Settings saved',
};
for (const [type, name] of [['author', 'Author'], ['book', 'Book'], ['edition', 'Edition'], ['topic', 'Topic']] as const) {
  Object.assign(LABELS, { [`${type}.created`]: `${name} created`, [`${type}.updated`]: `${name} updated`, [`${type}.recycled`]: `${name} moved to the recycle bin`, [`${type}.restored`]: `${name} restored` });
}
const SECTIONS: Record<string, string> = { excerpt: 'excerpts', author: 'authors', book: 'books', edition: 'editions', topic: 'topics' };

export interface ActivityEntry { id: string; label: string; createdAt: string; href: string | null }
export interface ActivityPage { entries: ActivityEntry[]; total: number; page: number; pageCount: number }

export function describeActivity(row: { id: string; action: string; entity_type: string | null; entity_id: string | null; created_at: string }): ActivityEntry {
  const section = row.entity_type ? SECTIONS[row.entity_type] : undefined;
  const gone = row.action === 'recycle.purged' || row.action === 'excerpt.draft_discarded';
  return { id: row.id, label: LABELS[row.action] ?? row.action, createdAt: row.created_at, href: section && row.entity_id && !gone ? `/admin/${section}/${row.entity_id}` : null };
}

/** Newest first. A page number past the end shows the last page. */
export async function listActivity(client: SupabaseClient<Database>, url: URL): Promise<ActivityPage> {
  const counted = await client.from('admin_activity').select('id', { count: 'exact', head: true });
  if (counted.error) throw new Error(counted.error.message);
  const total = counted.count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / ACTIVITY_PAGE_SIZE));
  const requested = Number(url.searchParams.get('page'));
  const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, pageCount) : 1;
  const from = (page - 1) * ACTIVITY_PAGE_SIZE;
  const { data, error } = await client.from('admin_activity').select('id,action,entity_type,entity_id,created_at')
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + ACTIVITY_PAGE_SIZE - 1);
  if (error) throw new Error(error.message);
  return { entries: data.map(describeActivity), total, page, pageCount };
}
