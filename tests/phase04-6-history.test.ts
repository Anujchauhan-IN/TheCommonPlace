import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { actionLabel, changedFields, fromRevision, paragraphDiff, type Names, type VersionFields } from '../src/lib/history/diff';
import { keepReplacedCopy } from '../src/lib/history/restore-client';
import { toSnapshot } from '../src/lib/autosave/snapshot';
import type { DraftRecord, DraftStore } from '../src/lib/autosave/store';
import { listRevisions, restoreRequestSchema, restoreRevision } from '../src/server/revision-history';

const ID = '10000000-0000-4000-8000-000000000001';
const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const OP = '10000000-0000-4000-8000-0000000000b1';
const read = (path: string) => readFileSync(path, 'utf8');
const fields = (overrides: Partial<VersionFields> = {}): VersionFields => ({ title: '', body: 'One', classification: '', author_id: '', book_id: '', edition_id: '', topic_ids: [], source_title: '', source_date_label: '', chapter: '', page_reference: '', source_url: '', context: '', seo_title: '', seo_description: '', ...overrides });
const names: Names = { author: (id) => `Author ${id}`, book: (id) => `Book ${id}`, edition: (id) => `Edition ${id}`, topic: (id) => `Topic ${id}` };

describe('version comparison', () => {
  it('diffs the passage by paragraph and keeps unchanged context', () => {
    expect(paragraphDiff('A\n\nB\n\nC', 'A\n\nB2\n\nC')).toEqual([{ kind: 'same', text: 'A' }, { kind: 'removed', text: 'B' }, { kind: 'added', text: 'B2' }, { kind: 'same', text: 'C' }]);
    expect(paragraphDiff('A', 'A').every((part) => part.kind === 'same')).toBe(true);
    expect(paragraphDiff('', 'New')).toEqual([{ kind: 'added', text: 'New' }]);
    expect(paragraphDiff('Old', '')).toEqual([{ kind: 'removed', text: 'Old' }]);
  });
  it('lists only changed fields and shows sources by name', () => {
    expect(changedFields(fields(), fields(), names)).toEqual([]);
    const changes = changedFields(fields({ title: 'A', topic_ids: ['t1'] }), fields({ title: 'B', author_id: 'a1', topic_ids: ['t1', 't2'] }), names);
    expect(changes).toEqual([
      { label: 'Title', before: 'A', after: 'B' }, { label: 'Author', before: '', after: 'Author a1' }, { label: 'Topics', before: 'Topic t1', after: 'Topic t1, Topic t2' },
    ]);
  });
  it('reads stored revision snapshots and labels actions', () => {
    expect(fromRevision({ excerpt: { body: 'Text', title: null, classification: 'essay', author_id: 'a' }, topic_ids: ['b', 'a', 'a'] })).toMatchObject({ body: 'Text', title: '', classification: 'essay', author_id: 'a', topic_ids: ['a', 'b'] });
    expect(fromRevision({})).toBeNull();
    expect(actionLabel('changes published')).toBe('Changes published');
    expect(actionLabel(null)).toBe('Saved');
  });
});

describe('history listing', () => {
  it('names older entries from their audit rows and marks the newest as current', async () => {
    const answers: Record<string, unknown[]> = {
      content_revisions: [{ revision: 5, action: 'unpublished', created_at: '2026-12-02T10:00:00Z' }, { revision: 4, action: null, created_at: '2026-12-02T09:00:00Z' }, { revision: 3, action: null, created_at: '2026-12-02T08:00:00Z' }],
      admin_activity: [{ action: 'excerpt.publication', metadata: { revision: 4, operation: 'publish_now' } }, { action: 'excerpt.publication', metadata: { revision: 3, operation: 'publish_changes', unchanged: true } }],
    };
    const from = (table: string) => { const chain: Record<string, unknown> = {}; for (const method of ['select', 'eq', 'in', 'order', 'limit']) chain[method] = () => chain; chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: answers[table], error: null }); return chain; };
    const entries = await listRevisions({ from } as unknown as SupabaseClient<Database>, ID);
    expect(entries.map((entry) => [entry.revision, entry.action, entry.current])).toEqual([[5, 'unpublished', true], [4, 'published', false], [3, null, false]]);
  });
});

describe('restore request', () => {
  const base = { admin_id: ADMIN, operation_id: OP, revision: 2, base: 5, draft: null };
  it('is strict', () => {
    expect(restoreRequestSchema.safeParse(base).success).toBe(true);
    expect(restoreRequestSchema.safeParse({ ...base, draft: 9 }).success).toBe(true);
    expect(restoreRequestSchema.safeParse({ ...base, revision: 0 }).success).toBe(false);
    expect(restoreRequestSchema.safeParse({ ...base, extra: true }).success).toBe(false);
    expect(restoreRequestSchema.safeParse({ ...base, operation_id: 'x' }).success).toBe(false);
  });
  it('calls one database function and maps refusals without leaking details', async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: { draft_revision: 12 }, error: null }));
    expect(await restoreRevision({ rpc } as unknown as SupabaseClient<Database>, ID, base)).toEqual({ status: 200, body: { ok: true, draft: 12 } });
    expect(rpc).toHaveBeenCalledWith('admin_restore_excerpt_revision', { p_id: ID, p_revision: 2, p_base_revision: 5, p_draft_revision: null, p_operation_id: OP });
    for (const [code, status] of [['40001', 409], ['P0002', 409], ['23503', 409], ['22023', 400], ['42501', 401], ['PGRST202', 409], ['08006', 503]] as const) {
      const failing = vi.fn(() => Promise.resolve({ data: null, error: { code, message: 'secret internals' } }));
      const result = await restoreRevision({ rpc: failing } as unknown as SupabaseClient<Database>, ID, base);
      expect(result.status).toBe(status);
      expect(JSON.stringify(result.body)).not.toContain('secret');
    }
  });
});

describe('keeping replaced text before a restore', () => {
  const snapshot = toSnapshot({ body: 'My unsaved work', title: 'T' });
  const memory = (): DraftStore & { records: DraftRecord[] } => {
    const records: DraftRecord[] = [];
    return { records, list: () => Promise.resolve(records), put: (record) => { records.push(record); return Promise.resolve(); }, remove: () => Promise.resolve() };
  };
  it('succeeds only after reading the copy back', async () => {
    const store = memory();
    expect(await keepReplacedCopy(store, ADMIN, ID, snapshot, 5)).toBe(true);
    expect(store.records[0]).toMatchObject({ copy: true, excerptId: ID, adminId: ADMIN, snapshot: { body: 'My unsaved work' } });
    expect(store.records[0]?.key.startsWith(`${ADMIN}:${ID}:`)).toBe(true);
  });
  it('fails when storage rejects the write or loses it', async () => {
    const rejecting: DraftStore = { list: () => Promise.resolve([]), put: () => Promise.reject(new Error('quota')), remove: () => Promise.resolve() };
    expect(await keepReplacedCopy(rejecting, ADMIN, ID, snapshot, 5)).toBe(false);
    const forgetful: DraftStore = { list: () => Promise.resolve([]), put: () => Promise.resolve(), remove: () => Promise.resolve() };
    expect(await keepReplacedCopy(forgetful, ADMIN, ID, snapshot, 5)).toBe(false);
  });
  it('never calls the restore endpoint when the copy could not be kept', () => {
    const client = read('src/lib/history/restore-client.ts');
    expect(client.indexOf('keepReplacedCopy(store')).toBeGreaterThan(-1);
    expect(client.indexOf('keepReplacedCopy(store')).toBeLessThan(client.indexOf("method: 'POST'"));
    expect(client).toContain('so nothing was restored');
  });
});

describe('Phase 04.6 migration and pages', () => {
  const sql = read('supabase/migrations/20261202040710_excerpt_revision_history.sql');
  it('is additive and leaves earlier migrations untouched', () => {
    expect(sql).not.toMatch(/drop |truncate|delete from public\.(excerpts|content_revisions)\b/i);
    expect(sql).toContain('add column if not exists action text');
    expect(sql).toContain("values('20261202040710'");
    expect(sql).not.toMatch(/security definer/);
    expect(sql).toContain('revoke all on function public.admin_restore_excerpt_revision(uuid,bigint,bigint,bigint,uuid) from public, anon');
  });
  it('restores into the working draft only', () => {
    const restore = sql.slice(sql.indexOf('create or replace function public.admin_restore_excerpt_revision'));
    expect(restore).not.toMatch(/update public\.excerpts|insert into public\.excerpts|admin_record_source_revision|insert into public\.content_revisions/);
    expect(restore).toContain("'slug',v_row.slug::text");
  });
  it('keeps autosave out of history', () => {
    expect(read('supabase/migrations/20261201040410_excerpt_working_drafts.sql')).toContain('create or replace function public.admin_save_working_draft');
    expect(sql).not.toContain('create or replace function public.admin_save_working_draft');
  });
  it('shows a Version history button on the editor and the detail page, outside any menu or details', () => {
    const editor = read('src/components/admin/ExcerptEditor.astro');
    expect(editor).toMatch(/excerpt-editor__tools[^\n]*VersionHistoryLink/);
    const detail = read('src/pages/admin/excerpts/[id].astro');
    expect(detail.indexOf('<VersionHistoryLink')).toBeGreaterThan(detail.indexOf('<AdminRecordDetails'));
    expect(read('src/components/admin/VersionHistoryLink.astro')).toContain('Version history');
    expect(read('src/components/admin/PublicationControls.astro')).not.toContain('VersionHistoryLink');
  });
  it('lists number, IST time, action, view, compare and restore', () => {
    const list = read('src/pages/admin/excerpts/[id]/history/index.astro');
    for (const fragment of ['Version {entry.revision}', 'formatIst(entry.createdAt)', 'actionLabel(entry.action)', '>View<', 'Compare with', 'data-restore']) expect(list).toContain(fragment);
  });
});
