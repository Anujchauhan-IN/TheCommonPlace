import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../database.types';

export type EditorialCounts = {
  drafts: number;
  scheduled: number;
  live: number;
  unpublished: number;
  recycled: number;
};

export type EditorialCountsResult =
  | { available: true; counts: EditorialCounts }
  | { available: false };

export async function getEditorialCounts(
  supabase: SupabaseClient<Database>,
  now = new Date(),
): Promise<EditorialCountsResult> {
  const timestamp = now.toISOString();
  const base = () => supabase.from('excerpts').select('id', { count: 'exact', head: true });
  const results = await Promise.all([
    base().is('deleted_at', null).eq('status', 'draft'),
    base().is('deleted_at', null).in('status', ['published', 'scheduled']).gt('publish_at', timestamp),
    base().is('deleted_at', null).in('status', ['published', 'scheduled']).lte('publish_at', timestamp),
    base().is('deleted_at', null).eq('status', 'unpublished'),
    base().not('deleted_at', 'is', null),
  ]);

  if (results.some(({ error }) => error)) return { available: false };
  return {
    available: true,
    counts: {
      drafts: results[0].count ?? 0,
      scheduled: results[1].count ?? 0,
      live: results[2].count ?? 0,
      unpublished: results[3].count ?? 0,
      recycled: results[4].count ?? 0,
    },
  };
}
