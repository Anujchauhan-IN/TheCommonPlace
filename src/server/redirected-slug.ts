import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../database.types';

/** True when the address still redirects to a different record, so this one may not take it. */
export async function slugRedirectsElsewhere(client: SupabaseClient<Database>, table: 'excerpts' | 'authors' | 'books' | 'topics', slug: string, id: string | null): Promise<boolean> {
  const { data, error } = await client.from('redirects').select('new_path').eq('old_path', `/${table}/${slug}`).limit(1);
  if (error) throw new Error(error.message);
  const target = data[0]?.new_path;
  if (!target) return false;
  if (!id) return true;
  // A record may always return to one of its own former addresses.
  const own = await client.from(table).select('id').eq('slug', target.slice(table.length + 2)).eq('id', id).limit(1);
  if (own.error) throw new Error(own.error.message);
  return own.data.length === 0;
}
