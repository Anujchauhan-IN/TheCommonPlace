import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../database.types';
import { describeSourceListing } from '../src/server/source-listing';
import type { SourceListItem } from '../src/server/source-records';

const read = (path: string) => readFileSync(path, 'utf8');
const item = (id: string): SourceListItem => ({ id, label: id, detail: null, slug: id, deletedAt: null, updatedAt: '2026-12-01T20:00:00Z', revision: 1 });
const client = (data: unknown) => ({ from: vi.fn(() => ({ select: () => ({ in: () => Promise.resolve({ data }) }) })) }) as unknown as SupabaseClient<Database>;

describe('Phase 04.10 administration refinements', () => {
  it('describes directory rows with ordered authors and counts that leave out recycled records', async () => {
    const live = { deleted_at: null };
    const books = await describeSourceListing(client([{ id: 'b', publication_year: 1949, book_authors: [{ position: 2, authors: { name: 'Second' } }, { position: 1, authors: { name: 'First' } }], excerpts: [live, { deleted_at: 'x' }] }]), 'books', [item('b')]);
    expect(books.get('b')).toBe('First, Second · 1949 · 1 excerpt · Updated 2 Dec 2026');
    const authors = await describeSourceListing(client([{ id: 'a', book_authors: [{ books: live }, { books: live }], excerpts: [] }]), 'authors', [item('a')]);
    expect(authors.get('a')).toBe('2 books · 0 excerpts · Updated 2 Dec 2026');
  });

  it('keeps a directory usable when the related counts cannot be read', async () => {
    const failing = { from: () => { throw new Error('offline'); } } as unknown as SupabaseClient<Database>;
    expect((await describeSourceListing(failing, 'topics', [item('t')])).get('t')).toBe('Updated 2 Dec 2026');
  });

  it('groups navigation, keeps manual slugs and previews collapsed, and drops redundant labels', () => {
    const layout = read('src/layouts/AdminLayout.astro');
    for (const group of ['Workspace', 'Library', 'Management']) expect(layout).toContain(`name: '${group}'`);
    const form = read('src/components/admin/SourceRecordForm.astro');
    expect(form).toContain('<summary>Advanced</summary>');
    expect(form).toContain('<summary>Preview</summary>');
    for (const text of ['>Optional<', '>Required<', 'Authenticated preview']) {
      for (const path of ['src/components/admin/SourceRecordForm.astro', 'src/components/admin/EditionFields.astro', 'src/components/admin/ExcerptEditor.astro']) expect(read(path)).not.toContain(text);
    }
    expect(read('src/pages/admin/excerpts/[id].astro')).toContain("'/admin/excerpts?recycled=1'");
  });
});
