import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migrations = [
  '20261129030100_extensions_and_types.sql',
  '20261129030200_core_schema.sql',
  '20261129030300_authorization_and_publication.sql',
  '20261129030400_defaults.sql',
  '20261129030500_homepage_selection_visibility.sql',
  '20261129030600_authenticated_validation_helpers.sql',
];
const sql = migrations
  .map((name) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'))
  .join('\n');
const databaseTest = readFileSync(new URL('../supabase/tests/phase03.sql', import.meta.url), 'utf8');

describe('Phase 03 migrations', () => {
  it('remain ordered and define every required table', () => {
    expect(migrations).toEqual([...migrations].sort());
    for (const table of ['authors','books','book_authors','editions','excerpts','excerpt_topics','topics','homepage_sections','homepage_selections','site_settings','navigation_items','pages','submissions','content_reports','content_revisions','redirects','admin_users','admin_activity','excerpt_working_drafts','abuse_limits']) {
      expect(sql).toContain(`create table public.${table}`);
    }
  });

  it('enforces publication visibility and administrator MFA sessions', () => {
    expect(sql).toContain("status in ('published','scheduled')");
    expect(sql).toContain("auth.jwt()->>'aal'");
    expect(sql).toContain('private.excerpt_is_visible(excerpt_row public.excerpts)');
    expect(sql).toContain('(excerpt_row).deleted_at');
    expect(sql).not.toContain('private.excerpt_is_visible(row public.excerpts)');
    expect(sql).toContain('grant usage on schema private to anon, authenticated');
    expect(sql).toContain('grant execute on function private.excerpt_is_visible(public.excerpts) to anon, authenticated');
    expect(sql).toContain('grant execute on function private.valid_year(integer) to authenticated');
    expect(sql).toContain('grant execute on function private.http_url(text) to authenticated');
    expect(sql).toContain('revoke execute on function private.valid_year(integer) from public, anon');
    expect(sql).toContain('revoke execute on function private.http_url(text) from public, anon');
    expect(sql).not.toContain('grant execute on function private.set_updated_revision() to authenticated');
    expect(sql).not.toContain('grant execute on all functions in schema private');
    expect(sql).not.toContain('grant execute on function private.valid_year(integer) to anon');
    expect(sql).not.toContain('grant execute on function private.http_url(text) to anon');
    expect(sql).toContain("interval '30 minutes'");
    expect(sql).toContain("interval '12 hours'");
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('drop policy homepage_selections_public_read');
    expect(sql).toContain('author_id is null');
    expect(sql).toContain('book_id is null');
    expect(sql).toContain('topic_id is null');
    expect(sql).toContain("extensions.digest(pg_catalog.regexp_replace(pg_catalog.lower(body), '\\s+', ' ', 'g'), 'sha256')");
    expect(sql).not.toContain('convert_to(regexp_replace');
    expect(sql).toContain('create table if not exists private.schema_migrations');
    for (const migration of migrations) expect(sql).toContain(migration.slice(0, 14));
  });

  it('does not grant anonymous writes or use a service role', () => {
    expect(sql).not.toMatch(/grant\s+(insert|update|delete|all)[^;]+\s+to\s+anon/i);
    expect(sql).not.toContain('service_role');
  });

  it('keeps the shared-project database verification transaction-scoped', () => {
    expect(databaseTest.trimStart()).toMatch(/^begin;/i);
    expect(databaseTest.trimEnd()).toMatch(/rollback;$/i);
    expect(databaseTest).not.toMatch(/\bcommit\s*;/i);
    expect(databaseTest).toContain('gen_random_uuid()');
    expect(databaseTest).toContain('set local role anon');
    expect(databaseTest).toContain('set local role authenticated');
    expect(databaseTest).toContain("select set_config('request.jwt.claims'");
    expect(databaseTest).toContain("has_function_privilege('authenticated', 'private.valid_year(integer)', 'EXECUTE')");
    expect(databaseTest).toContain("has_function_privilege('authenticated', 'private.http_url(text)', 'EXECUTE')");
    expect(databaseTest).toContain("has_function_privilege('authenticated', 'private.set_updated_revision()', 'EXECUTE')");
    expect(databaseTest).toContain('birth_year = -400');
    expect(databaseTest).toContain("source_url = 'https://example.com/phase03-edition'");
    expect(databaseTest).toContain('updated_hash = original_hash');
    expect(databaseTest).not.toMatch(/(update|delete from)\s+auth\./i);
  });
});
