import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../database.types';
import { saveExcerpt } from '../src/server/excerpt-records';
import { handleAuthorFormAction, saveSourceRecord } from '../src/server/source-records';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261201040310_excerpt_classification_attribution.sql');
const NEW_ID = '2b2b2b2b-3c3c-4d4d-8e8e-6f6f6f6f6f6f';
const A = '1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e';

function form(entries: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) for (const item of Array.isArray(value) ? value : [value]) data.append(key, item);
  return data;
}
function client(storedType: string | null = null, rpcError: { code: string; message: string } | null = null) {
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => Promise.resolve({ data: rpcError ? null : { id: NEW_ID, revision: 1, name, args }, error: rpcError }));
  const from = vi.fn((table: string) => {
    const result = { data: table === 'authors' ? [] : [], error: null, count: 0 };
    const chain = {
      select: () => chain, eq: () => chain, neq: () => chain, is: () => chain, order: () => chain,
      limit: () => Promise.resolve(result),
      maybeSingle: () => Promise.resolve({ data: storedType ? { work_type: storedType } : null, error: null }),
    };
    return chain;
  });
  return { value: { rpc, from } as unknown as SupabaseClient<Database>, rpc };
}
const bookForm = (extra: Record<string, string | string[]> = {}) => form({ title: 'A book', slug: 'a-book', original_title: '', publication_year: '', date_label: '', description: '', author_ids: [A], ...extra });

const target = { id: '10000000-0000-4000-8000-000000000004', revision: null, draftRevision: null, mutationId: '10000000-0000-4000-8000-000000000009' };

describe('books represent books only', () => {
  it('creates every new record as a book, ignoring a submitted type', async () => {
    const { value, rpc } = client();
    await saveSourceRecord(value, 'books', bookForm({ work_type: 'essay' }), null, null);
    expect(rpc).toHaveBeenCalledWith('admin_save_book', expect.objectContaining({ p_work_type: 'book' }));
  });
  it('preserves the stored type and authors of a legacy record on update', async () => {
    const { value, rpc } = client('essay');
    await saveSourceRecord(value, 'books', bookForm(), NEW_ID, 2);
    expect(rpc).toHaveBeenCalledWith('admin_save_book', expect.objectContaining({ p_work_type: 'essay', p_author_ids: [A] }));
  });
  it('does not write when the stored record cannot be read', async () => {
    const { value, rpc } = client(null);
    expect((await saveSourceRecord(value, 'books', bookForm(), NEW_ID, 2)).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('inline author creation', () => {
  const submit = (extra: Record<string, string> = {}) => bookForm({ author_action: 'create', inline_author_name: 'New Writer', inline_author_birth_year: '', inline_author_death_year: '', inline_author_biography: '', ...extra });
  it('saves the author, appends it in order and keeps all book fields', async () => {
    const { value, rpc } = client();
    const result = await handleAuthorFormAction(value, submit({ description: 'Keep me', original_title: 'Original' }));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('admin_save_author', expect.objectContaining({ p_name: 'New Writer' }));
    expect(result?.values).toMatchObject({ title: 'A book', description: 'Keep me', original_title: 'Original', author_ids: [A, NEW_ID] });
    expect(Object.keys(result?.values ?? {}).some((key) => key.startsWith('inline_'))).toBe(false);
    expect(result?.inline).toBeUndefined();
  });
  it('keeps the entered author fields and book authors when creation fails', async () => {
    for (const [data, error] of [[submit({ inline_author_name: '' }), null], [submit(), { code: '42501', message: 'denied' }]] as const) {
      const result = await handleAuthorFormAction(client(null, error).value, data);
      expect(result?.changed).toBe(false);
      expect(result?.values.author_ids).toEqual([A]);
      expect(result?.inline).toBeDefined();
    }
  });
});

describe('excerpt classification and standalone attribution', () => {
  const excerpt = (extra: Record<string, string>) => form({ body: 'Body', title: '', slug: 'body', author_id: '', book_id: '', edition_id: '', chapter: '', page_reference: '', source_url: '', context: '', seo_title: '', seo_description: '', ...extra });
  it('stores unspecified classification as NULL', async () => {
    const { value, rpc } = client();
    await saveExcerpt(value, excerpt({ classification: '' }), target);
    expect(rpc).toHaveBeenCalledWith('admin_commit_working_draft', expect.objectContaining({ p_classification: null, p_book_id: null }));
  });
  it('saves a classified standalone source without a book', async () => {
    const { value, rpc } = client();
    await saveExcerpt(value, excerpt({ classification: 'speech', source_title: ' An address ', source_date_label: '1863' }), target);
    expect(rpc).toHaveBeenCalledWith('admin_commit_working_draft', expect.objectContaining({ p_classification: 'speech', p_source_title: 'An address', p_source_date_label: '1863', p_book_id: null }));
  });
  it('rejects unknown classifications and over-length attribution before any write', async () => {
    for (const extra of [{ classification: 'novel' }, { source_title: 'x'.repeat(301) }, { source_date_label: 'x'.repeat(201) }]) {
      const { value, rpc } = client();
      expect((await saveExcerpt(value, excerpt(extra), target)).ok).toBe(false);
      expect(rpc).not.toHaveBeenCalled();
    }
  });
  it('is an additive, narrowly granted migration', () => {
    expect(migration).toContain('add column if not exists classification public.excerpt_classification,');
    expect(migration).toContain('function public.admin_save_excerpt_v2');
    expect(migration).toContain('security invoker');
    expect(migration).toContain('private.is_admin_authorized()');
    expect(migration).not.toMatch(/\bdrop\s|public\.books\s+(set|alter)|update public\.books|service_role|classification[^,;]*not null/i);
  });
});
