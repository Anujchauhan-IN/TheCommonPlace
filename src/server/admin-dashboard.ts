import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../database.types';
import { getWorkingText } from './excerpt-records';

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

export type RecentDraft = {
  id: string;
  title: string | null;
  body: string;
  updatedAt: string;
};

export async function getRecentDrafts(
  supabase: SupabaseClient<Database>,
): Promise<RecentDraft[] | null> {
  const { data, error } = await supabase
    .from('excerpts')
    .select('id,title,body,updated_at')
    .is('deleted_at', null)
    .eq('status', 'draft')
    .order('updated_at', { ascending: false })
    .limit(5);
  if (error) return null;
  // If working text is unavailable, the committed text is still shown.
  const working = await getWorkingText(supabase, (data ?? []).map((draft) => draft.id)).catch(() => new Map<string, { title: string | null; body: string }>());
  return (data ?? []).map((draft) => {
    const pending = working.get(draft.id);
    return { id: draft.id, title: pending ? pending.title : draft.title, body: pending ? pending.body : draft.body, updatedAt: draft.updated_at };
  });
}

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
