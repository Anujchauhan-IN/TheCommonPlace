import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import type { Database } from '../database.types';
import { getSourceDependencies } from '../src/server/source-records';

// The author co-wrote the book "work". A passage belongs to an author only when it names them.
interface Passage { id: string; author_id: string | null; book_id: string | null }
function client(passages: Passage[], bookAuthors: { author_id: string; book_id: string }[]) {
  const query = (rows: Record<string, unknown>[], head = false) => {
    const chain = {
      select: (_columns: string, options?: { head?: boolean }) => query(rows, Boolean(options?.head)),
      eq: (column: string, value: unknown) => query(rows.filter((row) => row[column] === value), head),
      in: (column: string, values: unknown[]) => query(rows.filter((row) => values.includes(row[column])), head),
      is: () => chain, or: () => chain,
      then: (done: (result: unknown) => unknown) => Promise.resolve(head ? { count: rows.length, error: null } : { data: rows, error: null }).then(done),
    };
    return chain;
  };
  return { from: (table: string) => query((table === 'excerpts' ? passages : bookAuthors) as unknown as Record<string, unknown>[]) } as unknown as SupabaseClient<Database>;
}
const usage = (passages: Passage[]) => getSourceDependencies(client(passages, [{ author_id: 'author', book_id: 'work' }]), 'authors', 'author');

describe('public excerpts said to use an author', () => {
  it('counts only excerpts naming the author, not others in a co-written book', async () => {
    const result = await usage([
      { id: 'own', author_id: 'author', book_id: 'work' }, { id: 'alone', author_id: 'author', book_id: null },
      { id: 'nobody', author_id: null, book_id: 'work' }, { id: 'other', author_id: 'someone', book_id: 'work' },
    ]);
    expect(result).toMatchObject({ publicImpact: 2, publicThroughBooks: true });
  });

  it('is zero for a co-author no excerpt names, who is still public through the book', async () => {
    expect(await usage([{ id: 'other', author_id: 'someone', book_id: 'work' }])).toMatchObject({ publicImpact: 0, publicThroughBooks: true });
    expect(await usage([])).toMatchObject({ publicImpact: 0, publicThroughBooks: false });
  });
});
