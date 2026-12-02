import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../database.types';
import { listingDate } from '../lib/publication/state';
import type { SourceCollection, SourceListItem } from './source-records';

type Linked = { deleted_at: string | null } | null;
const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? '' : 's'}`;
const active = (rows: Linked[]) => rows.filter((row) => row && !row.deleted_at).length;

async function relatedDetails(client: SupabaseClient<Database>, collection: SourceCollection, ids: string[]): Promise<Map<string, string[]>> {
  if (collection === 'authors') {
    const { data } = await client.from('authors').select('id,book_authors(books(deleted_at)),excerpts!excerpts_author_id_fkey(deleted_at)').in('id', ids);
    return new Map((data ?? []).map((row) => [row.id, [count(active(row.book_authors.map((link) => link.books)), 'book'), count(active(row.excerpts), 'excerpt')]]));
  }
  if (collection === 'books') {
    const { data } = await client.from('books').select('id,publication_year,book_authors(position,authors(name)),excerpts!excerpts_book_id_fkey(deleted_at)').in('id', ids);
    return new Map((data ?? []).map((row) => [row.id, [
      [...row.book_authors].sort((a, b) => a.position - b.position).map((link) => link.authors?.name).filter(Boolean).join(', '),
      row.publication_year === null ? '' : String(row.publication_year),
      count(active(row.excerpts), 'excerpt'),
    ]]));
  }
  if (collection === 'topics') {
    const { data } = await client.from('topics').select('id,excerpt_topics(excerpts(deleted_at))').in('id', ids);
    return new Map((data ?? []).map((row) => [row.id, [count(active(row.excerpt_topics.map((link) => link.excerpts)), 'excerpt')]]));
  }
  return new Map();
}

/** One line of context for each directory row. Counts leave out recycled records; if they cannot be read, only the date shows. */
export async function describeSourceListing(client: SupabaseClient<Database>, collection: SourceCollection, items: SourceListItem[]): Promise<Map<string, string>> {
  let related = new Map<string, string[]>();
  if (items.length) {
    try { related = await relatedDetails(client, collection, items.map((item) => item.id)); } catch { /* The listing stays usable without it. */ }
  }
  return new Map(items.map((item) => [item.id, [...(related.get(item.id) ?? []), `Updated ${listingDate(item.updatedAt)}`].filter(Boolean).join(' · ')]));
}
