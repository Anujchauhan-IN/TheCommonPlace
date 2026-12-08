import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The behaviour itself is exercised by supabase/tests/draft_references.sql against a database. These checks keep the
// migration's safety properties and that script's coverage from being lost unnoticed.
const read = (path: string) => readFileSync(path, 'utf8');
const migration = read('supabase/migrations/20261208100110_draft_references_and_book_history.sql');
const script = read('supabase/tests/draft_references.sql');

describe('the draft-reference migration', () => {
  it('is forward-only and deletes or rewrites no content', () => {
    expect(migration).not.toMatch(/\btruncate\b|\bdrop table\b|\bdrop column\b|\bdrop function\b/i);
    expect(migration).not.toMatch(/delete from public\.(authors|books|editions|topics|excerpts)\b/i);
    expect(migration).not.toMatch(/security definer/i);
    expect(migration).toContain("values('20261208100110','draft references and book history')");
  });

  it('leaves out only sources known to be recycled or permanently deleted', () => {
    expect(migration).toContain('if v_found then return v_deleted is not null; end if;');
    expect(migration).toContain("action = 'recycle.purged' and entity_type = p_type and entity_id = v_id");
  });

  it('covers every write of a draft, including an explicit save and a retried request', () => {
    expect(migration).toContain('before insert or update of snapshot on public.excerpt_working_drafts');
    expect(migration.match(/v_draft\.snapshot (?:<>|=) private\.live_draft_snapshot\(p_snapshot\)/g)).toHaveLength(2);
    expect(migration).toContain('v_refs := private.live_draft_snapshot(');
    expect(migration.match(/if not private\.is_admin_authorized\(\) then/g)).toHaveLength(3);
  });

  it('releases and restores draft references for all four source types, in the right trigger order', () => {
    for (const table of ['authors', 'books', 'editions', 'topics']) {
      // Triggers run in name order: after "<table>_recycled" has cleared old memory, and before "<table>_restored" clears it.
      expect(migration).toContain(`create trigger ${table}_recycled_drafts after update of deleted_at on public.${table}`);
      expect(migration).toContain(`create trigger ${table}_drafts_restored after update of deleted_at on public.${table}`);
      expect([`${table}_recycled`, `${table}_recycled_drafts`].sort()[0]).toBe(`${table}_recycled`);
      expect([`${table}_restored`, `${table}_drafts_restored`].sort()[0]).toBe(`${table}_drafts_restored`);
    }
  });

  it('records a recycled book\'s authors before recycling releases them', () => {
    const fn = migration.slice(migration.indexOf('create or replace function public.admin_set_source_recycled'));
    expect(fn.indexOf('if p_recycled then select')).toBeLessThan(fn.indexOf('update public.books set deleted_at'));
    expect(fn.indexOf('if not p_recycled then select')).toBeGreaterThan(fn.indexOf('update public.books set deleted_at'));
  });

  it('has a rollback-only database script covering each record type and the approved decision', () => {
    for (const phrase of [
      "('ra','author','a'),('rb','book','k'),('rt','topic','t')", "('pa','author','a'),('pb','book','k'),('pt','topic','t')",
      'published without manual correction', 'published after permanent deletion', 'a stale save does not bring it back', 'the newer author stays',
      'a never-existing author was accepted', 'stays published, unattributed', 'attribution restored', 'published without an author', 'authors in the recycle entry',
    ]) expect(script).toContain(phrase);
    expect(script.split('\n').filter((line) => line === 'rollback;')).toHaveLength(1);
    expect(script).toContain("'REPLACE_WITH_EXISTING_ADMIN_USER_UUID'");
    expect(script).not.toMatch(/create\s+(?:temp\s+|temporary\s+|unlogged\s+)?table\s/i);
  });
});
