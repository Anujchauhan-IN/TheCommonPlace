import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../database.types';
import { archiveFromRows, type Rows } from '../src/lib/content-repository';
import { lifespanFromYears, yearFromInput } from '../src/lib/lifespan';
import { handleAuthorFormAction, inlineAuthorPayload, saveSourceRecord } from '../src/server/source-records';

const ID = '10000000-0000-4000-8000-000000000001';
type Stored = { birth_year: number | null; death_year: number | null; lifespan_label: string | null };

function clientWith(stored: Stored | null = null) {
  const rpc = vi.fn(() => Promise.resolve({ data: { id: ID }, error: null }));
  const chain = {
    select: () => chain, eq: () => chain, neq: () => chain,
    limit: () => Promise.resolve({ data: [], error: null }),
    maybeSingle: () => Promise.resolve({ data: stored, error: stored ? null : { message: 'offline' } }),
  };
  return { client: { from: () => chain, rpc } as unknown as SupabaseClient<Database>, rpc };
}

/** What the author forms submit: there is no lifespan field. */
function authorForm(birth: string, death: string) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ name: 'A Writer', slug: 'a-writer', birth_year: birth, death_year: death, biography: '' })) data.set(key, value);
  return data;
}

const cases = [
  ['both years', '1933', '2015', '1933–2015'],
  ['birth year only', '1933', '', 'Born 1933'],
  ['neither year', '', '', null],
] as const;

describe('generated author lifespan', () => {
  describe.each(cases)('with %s', (_name, birth, death, label) => {
    it('is saved by the New Author form', async () => {
      const { client, rpc } = clientWith();
      expect((await saveSourceRecord(client, 'authors', authorForm(birth, death), null, null)).ok).toBe(true);
      expect(rpc).toHaveBeenCalledWith('admin_save_author', expect.objectContaining({ p_lifespan_label: label }));
    });

    it('is saved by the Edit Author form, replacing the label of the previous years', async () => {
      const { client, rpc } = clientWith({ birth_year: 1900, death_year: 1980, lifespan_label: '1900–1980' });
      expect((await saveSourceRecord(client, 'authors', authorForm(birth, death), ID, 1)).ok).toBe(true);
      expect(rpc).toHaveBeenCalledWith('admin_save_author', expect.objectContaining({ p_lifespan_label: label }));
    });
  });

  it('keeps a hand-written label on a record that never had years', async () => {
    const { client, rpc } = clientWith({ birth_year: null, death_year: null, lifespan_label: 'c. 1st century' });
    await saveSourceRecord(client, 'authors', authorForm('', ''), ID, 1);
    expect(rpc).toHaveBeenCalledWith('admin_save_author', expect.objectContaining({ p_lifespan_label: 'c. 1st century' }));
  });

  it('writes nothing when the stored record cannot be read', async () => {
    const { client, rpc } = clientWith(null);
    expect((await saveSourceRecord(client, 'authors', authorForm('', ''), ID, 1)).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(cases)('is generated for an author created from the book or excerpt form, with %s', async (_name, birth, death, label) => {
    const form = new FormData();
    form.set('inline_author_name', 'A Writer');
    form.set('inline_author_birth_year', birth);
    form.set('inline_author_death_year', death);
    const { client, rpc } = clientWith();
    expect((await saveSourceRecord(client, 'authors', inlineAuthorPayload(form), null, null)).ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('admin_save_author', expect.objectContaining({ p_lifespan_label: label }));
  });

  it('applies the year rules to an author created from the book form, and keeps what was typed', async () => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ author_action: 'create', inline_author_name: 'A Writer', inline_author_birth_year: '2015', inline_author_death_year: '1933' })) form.set(key, value);
    const { client, rpc } = clientWith();
    const result = await handleAuthorFormAction(client, form);
    expect(result).toMatchObject({ changed: false, inline: { birth_year: '2015', death_year: '1933' } });
    expect(result?.message).toContain('birth and death years');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('keeps the year order rule', async () => {
    const { client, rpc } = clientWith();
    const result = await saveSourceRecord(client, 'authors', authorForm('2015', '1933'), null, null);
    expect(result.fieldErrors?.death_year).toBeDefined();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('formats BCE and death-only years, and ignores unusable input', () => {
    expect(lifespanFromYears(-470, -399)).toBe('470–399 BCE');
    expect(lifespanFromYears(null, 180)).toBe('Died 180');
    expect(['', '0', 'abc', '19.5', '10000'].map(yearFromInput)).toEqual([null, null, null, null, null]);
    expect(yearFromInput(' -4 ')).toBe(-4);
  });

  it('shows the saved label publicly, and derives one for older records without it', () => {
    const row = (id: string, lifespan_label: string | null) => ({ id, name: id, slug: id, birth_year: 1933, death_year: null, lifespan_label });
    const rows: Rows = { authors: [row('saved', 'c. 1933'), row('unsaved', null)], books: [], topics: [], excerpts: [], bookAuthors: [], excerptTopics: [], editions: [] };
    expect(archiveFromRows(rows).authors.map((author) => author.lifespan)).toEqual(['c. 1933', 'Born 1933']);
  });
});
