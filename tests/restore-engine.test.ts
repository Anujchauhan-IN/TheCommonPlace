/* eslint-disable @typescript-eslint/ban-ts-comment, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- the scripts and the fixture are plain Node modules without type declarations. */
// @ts-nocheck
// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { preambleSql } from '../scripts/restore-guard.mjs';
import { comparable, kept, KEPT_NOTHING, preflight, redump, restore, row, runScript, sourceBackup, target } from './fixtures/restore-engine.mjs';

// The restore's SQL on a real PostgreSQL 17 engine, with the project's own migrations and a real pg_dump, all in memory.
// This is NOT a Supabase restore: Supabase's roles and auth tables are imitated, psql is imitated, and nothing hosted is touched.
let source; let db;
beforeAll(async () => { source = await sourceBackup(); db = await target(); }, 300_000);
afterAll(async () => { await db?.close(); });

/** A refused restore leaves the same target usable for the next case, which is itself the evidence that nothing was kept. */
async function refused(change: string, code: string, options = {}) {
  expect([change, await restore(db, source.plan, { change, ...options })]).toEqual([change, code]);
  expect([change, await kept(db)]).toEqual([change, KEPT_NOTHING]);
}
async function freshly(setup: string, work: (fresh) => Promise<void>) {
  const fresh = await target(setup);
  try { await work(fresh); } finally { await fresh.close(); }
}

describe('the dump the backup options produce', () => {
  it('holds CREATE SCHEMA public and default privileges for supabase_admin and postgres, and passes the existing verification', () => {
    expect(source.text.match(/^CREATE SCHEMA public;$/gm)).toHaveLength(1);
    expect(source.text).toContain('ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;');
    expect([...new Set(source.plan.defaults.map((entry) => entry.role))].sort()).toEqual(['postgres', 'supabase_admin']);
    expect(source.inspected.rows['public.recycled_links']).toBeGreaterThan(0);
  });

  it('cannot have its supabase_admin statements run by the restoring role', async () => {
    await expect(db.exec('alter default privileges for role supabase_admin in schema public grant all on tables to anon')).rejects.toMatchObject({ code: '42501' });
    await db.exec('rollback');
  });
});

describe('refusals keep nothing', () => {
  it('rejects the widened privileges when the target is not prepared', async () => { await refused('', 'CPR02', { preamble: '' }); }, 120_000);

  it('rejects changed policy expressions and roles', async () => {
    await refused('alter policy excerpts_public_read on public.excerpts using (true)', 'CPR03');
    await refused('alter policy excerpts_public_read on public.excerpts to authenticated', 'CPR03');
    await refused('create policy surprise on public.admin_users for select to anon using (true)', 'CPR03');
    await refused('alter table public.admin_users disable row level security', 'CPR03');
  }, 200_000);

  it('rejects a changed function body or security property', async () => {
    await refused("create or replace function private.has_aal2() returns boolean language sql stable set search_path = '' as $f$ select true $f$", 'CPR07');
    await refused('alter function private.is_admin_authorized() security invoker', 'CPR07');
    await refused('alter function private.has_aal2() security definer', 'CPR07');
    await refused('alter function private.is_admin_authorized() set search_path = public', 'CPR07');
    await refused('alter function private.has_aal2() volatile', 'CPR07');
    await refused("create function private.extra() returns int language sql as 'select 1'", 'CPR07');
  }, 300_000);

  it('rejects changed triggers', async () => {
    await refused('alter table public.authors disable trigger authors_revision', 'CPR07');
    await refused('drop trigger authors_recycled on public.authors', 'CPR07');
    await refused('drop trigger authors_revision on public.authors; create trigger authors_revision after update on public.authors for each row execute function private.set_updated_revision()', 'CPR07');
  }, 200_000);

  it('rejects changed constraints and indexes', async () => {
    const check = source.plan.constraints.find((item) => item.table === 'public.authors' && item.definition.startsWith('CHECK'));
    await refused(`alter table public.authors drop constraint ${check.name}`, 'CPR07');
    await refused(`alter table public.authors drop constraint ${check.name}; alter table public.authors add constraint ${check.name} check (true)`, 'CPR07');
    const index = source.plan.indexes[0];
    await refused(`drop index public.${index.name}`, 'CPR07');
    await refused(`drop index public.${index.name}; create index ${index.name} on ${index.table} (id)`, 'CPR07');
  }, 300_000);

  it('rejects changed privileges on objects and schemas', async () => {
    await refused('grant truncate on public.excerpts to anon', 'CPR02');
    await refused('revoke select on public.excerpts from service_role', 'CPR02');
    await refused('grant execute on function private.is_admin_authorized() to anon', 'CPR02');
    await refused('grant usage on sequence private.working_draft_revision_seq to anon', 'CPR02');
    await refused('grant create on schema public to anon', 'CPR02');
    await refused('revoke usage on schema public from anon', 'CPR02');
    await refused('grant create on schema private to authenticated', 'CPR02');
  }, 400_000);

  it('rejects changed default privileges', async () => {
    await refused('alter default privileges in schema public grant select on tables to anon; alter default privileges in schema public revoke select on tables from service_role', 'CPR06');
    await refused('alter default privileges in schema private grant execute on functions to anon', 'CPR06');
  }, 120_000);

  it('rejects changed rows', async () => {
    await refused('delete from public.recycled_links', 'CPR01');
    await refused('delete from private.schema_migrations', 'CPR01');
  }, 120_000);

  it('keeps nothing when a statement fails part-way', async () => { await refused('select 1/0', '22012'); }, 120_000);
});

describe('a restore that is accepted', () => {
  it('reproduces the source: the restored database dumps to the same statements and data', async () => {
    expect(await preflight(db)).toEqual([]);
    expect(await restore(db, source.plan)).toBe('OK');
    const original = comparable(source.text.slice(source.text.indexOf('CREATE SCHEMA private;')));
    expect(comparable(await redump(db))).toEqual(original);
    expect(await row(db, "select has_table_privilege('anon', 'public.excerpts', 'TRUNCATE') anon, has_table_privilege('service_role', 'public.excerpts', 'TRUNCATE') service, has_function_privilege('anon', 'public.establish_admin_session()', 'EXECUTE') session")).toEqual({ anon: false, service: true, session: false });
    expect((await row(db, "select count(*)::int n from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace where n.nspname = 'public'")).n).toBe(6);
  }, 200_000);

  it('runs the supabase_admin statements itself when the restoring role is allowed to', async () => {
    // The target lacks those defaults altogether: only running the statements can produce them.
    const without = ['tables', 'sequences', 'functions'].map((kind) => `alter default privileges for role supabase_admin in schema public revoke all on ${kind} from postgres, anon, authenticated, service_role;`).join('');
    await freshly(`${without} grant supabase_admin to postgres;`, async (fresh) => {
      expect(await restore(fresh, source.plan)).toBe('OK');
      expect((await row(fresh, "select count(*)::int n from pg_default_acl d join pg_roles r on r.oid = d.defaclrole where r.rolname = 'supabase_admin'")).n).toBe(3);
    });
  }, 200_000);

  it('accepts an older backup that has no recycled_links', async () => {
    const older = await sourceBackup({ upTo: '20261206100110' });
    expect(older.text).not.toContain('recycled_links');
    await freshly('', async (fresh) => { expect(await restore(fresh, older.plan)).toBe('OK'); });
  }, 300_000);
});

describe('default privileges the restoring role cannot set', () => {
  const admin = (verb: string, privilege: string, kind: string, role: string) => `alter default privileges for role supabase_admin in schema public ${verb} ${privilege} on ${kind} ${verb === 'grant' ? 'to' : 'from'} ${role};`;
  it('are skipped only when the target already matches: any difference refuses the restore', async () => {
    for (const [name, setup] of [
      ['target lacks one grant', admin('revoke', 'all', 'tables', 'anon')],
      ['target lacks one privilege', admin('revoke', 'truncate', 'tables', 'service_role')],
      ['target has an extra grantee', `create role dashboard_user; ${admin('grant', 'select', 'tables', 'dashboard_user')}`],
      ['target has a grant option the source lacks', 'alter default privileges for role supabase_admin in schema public grant select on tables to anon with grant option;'],
      ['target has none at all', ['tables', 'sequences', 'functions'].map((kind) => admin('revoke', 'all', kind, 'postgres, anon, authenticated, service_role')).join('')],
    ]) {
      await freshly(setup, async (fresh) => { expect([name, await restore(fresh, source.plan), await kept(fresh)]).toEqual([name, 'CPR06', KEPT_NOTHING]); });
    }
  }, 400_000);

  it('are checked at the moment of skipping, before the final checks are reached', async () => {
    // Without the final checks: only the condition around each statement stands.
    const loadOnly = `${preambleSql()}${source.plan.dump.toString('utf8')}`;
    await freshly(admin('revoke', 'all', 'tables', 'anon'), async (fresh) => { expect([await runScript(fresh, loadOnly), await kept(fresh)]).toEqual(['CPR06', KEPT_NOTHING]); });
    await freshly('', async (fresh) => { expect(await runScript(fresh, loadOnly)).toBe('OK'); });
  }, 300_000);

  it('refuses when only the target has them', async () => {
    const withoutThem = await sourceBackup({ setup: ['tables', 'sequences', 'functions'].map((kind) => admin('revoke', 'all', kind, 'postgres, anon, authenticated, service_role')).join('') });
    expect(withoutThem.plan.defaults.map((entry) => entry.role)).not.toContain('supabase_admin');
    await freshly('', async (fresh) => { expect([await restore(fresh, withoutThem.plan), await kept(fresh)]).toEqual(['CPR06', KEPT_NOTHING]); });
  }, 300_000);
});

describe('targets that are refused', () => {
  it('are reported before the restore and refused again inside it', async () => {
    for (const [name, setup] of [
      ['private schema', 'create schema private;'], ['function in public', "create function public.f() returns int language sql as 'select 1';"],
      ['type in public', "create type public.t as enum ('a');"], ['table in public', 'create table public.x (id int);'],
      ['anon can act as service_role', 'grant service_role to anon;'], ['anon ignores row security', 'alter role anon bypassrls;'],
      ['global default privileges', 'alter default privileges for role postgres grant select on tables to anon;'],
    ]) {
      await freshly(setup, async (fresh) => {
        expect([name, (await preflight(fresh)).length > 0]).toEqual([name, true]);
        expect([name, await restore(fresh, source.plan)]).toEqual([name, 'CPR04']);
      });
    }
  }, 400_000);
});
