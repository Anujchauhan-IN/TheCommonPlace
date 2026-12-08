/* eslint-disable @typescript-eslint/ban-ts-comment, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- the scripts and the fixture are plain Node modules without type declarations. */
// @ts-nocheck
import { describe, expect, it } from 'vitest';
import { planRestore, preambleSql, scanDump, targetProblems, TARGET_CHECKS, validationSql } from '../scripts/restore-guard.mjs';
import { ACCOUNTS, CONTENT, dumpBuffer, dumpText, NO_DATA } from './fixtures/restore-dump.mjs';

// The restore safety layer on synthetic dumps. No database: these prove what is read from a backup and what SQL is produced.
// The SQL itself was also run on an in-memory PostgreSQL engine during development; that is not a Supabase restore.
const plan = (content = CONTENT, accounts = ACCOUNTS) => planRestore(dumpBuffer(content, accounts), NO_DATA);
const swap = (from: string, to: string) => { expect(CONTENT).toContain(from); return CONTENT.replace(from, () => to); };
const STATEMENT = '\nCREATE SCHEMA public;\nCREATE TYPE';

describe('CREATE SCHEMA public', () => {
  it('omits that statement, makes default privileges conditional, and changes no other byte', () => {
    const after = plan().dump.toString('utf8');
    const conditional = after.slice(after.indexOf('do $restore_guard$'), after.indexOf('$restore_guard$;') + '$restore_guard$;'.length);
    expect(conditional).toContain("pg_catalog.pg_has_role(current_user, oid, 'USAGE')) then\n    execute 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;';");
    expect(conditional).toContain("raise exception using errcode = 'CPR06';");
    expect(after.replace(conditional, 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;')).toBe(dumpText().replace(STATEMENT, '\n-- restore: the existing schema public is kept\nCREATE TYPE'));
  });

  it('leaves the same words alone inside data, function bodies, strings and comments', () => {
    const after = plan(swap('SET row_security = off;', "SET row_security = off;\n-- CREATE SCHEMA public;\n/* CREATE SCHEMA public; */\nSELECT 'CREATE SCHEMA public;';")).dump.toString('utf8');
    expect(after.match(/CREATE SCHEMA public;/g)).toHaveLength(5);
    expect(after).toContain('1\tCREATE SCHEMA public;\tdraft');
    expect(after).toContain('$q$\nCREATE SCHEMA public;\nCOMMIT;\n$q$');
  });

  it('refuses when it is missing, repeated, written differently or in the account dump', () => {
    expect(() => plan(swap(STATEMENT, '\nCREATE TYPE'))).toThrow('holds 0');
    expect(() => plan(swap(STATEMENT, '\nCREATE SCHEMA public;\nCREATE SCHEMA public;\nCREATE TYPE'))).toThrow('holds 2');
    expect(() => plan(swap('SET row_security = off;', 'create schema if not exists "public";'))).toThrow('holds 2');
    expect(() => plan(swap(STATEMENT, '\nCREATE SCHEMA IF NOT EXISTS public;\nCREATE TYPE'))).toThrow('not in the form');
    expect(() => plan(swap(STATEMENT, '\nCREATE TYPE'), ACCOUNTS.replace('SET statement_timeout = 0;', 'CREATE SCHEMA public;'))).toThrow('not where');
  });
});

describe('what a dump may contain', () => {
  it('refuses anything that could leave the single transaction or run outside SQL', () => {
    for (const statement of ['COMMIT;', 'BEGIN;', 'rollback;', 'END;', 'SAVEPOINT x;', 'SET ROLE anon;', 'SET SESSION AUTHORIZATION anon;']) expect(() => plan(swap('SET row_security = off;', statement)), statement).toThrow('transaction or role command');
    for (const command of ['\\connect other', '\\! id', '\\i /etc/passwd', '\\q']) expect(() => plan(swap('SET row_security = off;', command)), command).toThrow('unexpected psql command');
    expect(() => plan(swap('SET row_security = off;', 'GRANT service_role TO anon;'))).toThrow('role membership');
  });

  it('refuses a dump cut off inside a string, a function body or a data section', () => {
    for (const text of ["select 'open", 'select $a$ open', 'select 1', '/* open', 'COPY public.t (a) FROM stdin;\n1\n']) expect(() => scanDump(text), text).toThrow();
  });
});

describe('expected row counts come from the backup', () => {
  it('counts every table, including recycled_links, excerpt_search and the migration history', () => {
    expect(Object.fromEntries(plan().expected)).toEqual({
      'auth.users': 1, 'auth.identities': 1, 'auth.mfa_factors': 0,
      'public.excerpts': 3, 'public.recycled_links': 2, 'public.excerpt_search': 1, 'public.admin_sessions': 0, 'private.schema_migrations': 2,
    });
  });

  it('counts a table nobody listed in advance, and accepts an older backup that lacks recycled_links', () => {
    const added = plan(swap('SET row_security = off;', 'CREATE TABLE public.something_new (id integer);\nCOPY public.something_new (id) FROM stdin;\n1\n2\n\\.'));
    expect(added.expected.get('public.something_new')).toBe(2);
    const older = CONTENT.replace('CREATE TABLE public.recycled_links (\n    id integer\n);\n', '').replace('COPY public.recycled_links (id) FROM stdin;\n1\n2\n\\.\n', '')
      .replace('ALTER TABLE public.recycled_links ENABLE ROW LEVEL SECURITY;\n', '').replace('GRANT ALL ON TABLE public.recycled_links TO service_role;\n', '');
    expect(older).not.toContain('recycled_links');
    expect(plan(older).expected.has('public.recycled_links')).toBe(false);
  });

  it('refuses a missing, doubled or orphaned data section', () => {
    const data = 'COPY public.recycled_links (id) FROM stdin;\n1\n2\n\\.\n';
    expect(() => plan(swap(data, ''))).toThrow('no data section, so no row count, for public.recycled_links');
    expect(() => plan(swap(data, data + data))).toThrow('two data sections');
    expect(() => plan(swap('CREATE TABLE public.recycled_links (\n    id integer\n);', ''))).toThrow('does not create it');
    expect(() => plan(CONTENT, ACCOUNTS.replace(/COPY auth\.identities[\s\S]*?\\\.\n/, ''))).toThrow('auth.identities');
    expect(() => plan(swap('SET row_security = off;', 'COPY storage.objects (id) FROM stdin;\n\\.'))).toThrow('does not handle');
  });

  it('puts each count into the checks that run before the commit', () => {
    const sql = validationSql(plan(), 'marker');
    for (const [table, rows] of plan().expected) expect(sql).toContain(`if (select pg_catalog.count(*) from ${table}) <> ${rows} then raise exception using errcode = 'CPR01';`);
    expect(sql.trimEnd().endsWith("select 'marker';")).toBe(true);
  });
});

describe('privileges', () => {
  it('replays only the backup\'s own grants, service_role\'s included, and then undoes the replay', () => {
    const read = plan();
    expect(read.grants).toHaveLength(CONTENT.split('\n').filter((line) => /^(GRANT|REVOKE) /.test(line)).length);
    expect(read.grants).toContain('GRANT ALL ON TABLE public.excerpts TO service_role;');
    const sql = validationSql(read, 'marker');
    for (const grant of read.grants) expect(sql).toContain(grant);
    expect(sql.indexOf('savepoint commonplace_privileges;')).toBeLessThan(sql.indexOf(read.grants[0]));
    expect(sql.indexOf('rollback to savepoint commonplace_privileges;')).toBeGreaterThan(sql.indexOf("errcode = 'CPR02'"));
  });

  it('neutralises only existing default grants of the Data API roles, refuses other grantees, and proves the result', () => {
    const sql = preambleSql();
    expect(sql).toContain('from pg_catalog.pg_default_acl d');
    expect(sql).toContain("entry.name not in ('anon', 'authenticated', 'service_role') then raise exception using errcode = 'CPR05'");
    expect(sql).toContain('commonplace_restore_probe');
    // No blanket change to existing objects before the dump.
    expect(sql).not.toMatch(/revoke all on all/i);
    // The dump's own default privileges are still run where allowed.
    expect(plan().dump.toString('utf8')).toContain("execute 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;'");
  });

  it('expects row-level security and policies exactly as the backup states them', () => {
    const read = plan();
    expect(read.rls).toEqual(['public.excerpts', 'public.recycled_links', 'public.excerpt_search', 'public.admin_sessions']);
    expect(read.policies).toEqual([{ name: 'excerpts read', table: 'public.excerpts', statement: 'CREATE POLICY "excerpts read" ON public.excerpts FOR SELECT TO anon, authenticated USING (true);' }]);
    expect(validationSql(read, 'm')).toContain("polname = 'excerpts read'");
  });
});

describe('default-privilege statements', () => {
  const ADP = 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;';

  it('reads role, schema, object type, privileges, grantee and grant option', () => {
    const read = plan(swap(ADP, 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT SELECT,USAGE ON SEQUENCES TO PUBLIC WITH GRANT OPTION;'));
    expect(read.defaults).toMatchObject([{ role: 'supabase_admin', schema: 'public', kind: 'S', privileges: ['SELECT', 'USAGE'], grantee: null, grantable: true }]);
  });

  it('refuses any form it cannot check instead of running or skipping it', () => {
    for (const statement of [
      'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin GRANT ALL ON TABLES TO anon;',
      'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC;',
      'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA extensions GRANT ALL ON TABLES TO anon;',
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon;',
    ]) expect(() => plan(swap(ADP, statement)), statement).toThrow('default-privilege statement in a form this restore cannot check');
  });

  it('refuses other things it could not verify afterwards', () => {
    expect(() => plan(swap('SET row_security = off;', 'CREATE DOMAIN public.d AS integer;'))).toThrow('cannot check afterwards');
    expect(() => plan(swap('SET row_security = off;', 'GRANT SELECT,CREATE ON SCHEMA public TO anon, authenticated;'))).toThrow('schema public in a form');
  });
});

describe('target checks', () => {
  const clean = Object.fromEntries(Object.keys(TARGET_CHECKS).map((key) => [key, 0]));
  it('refuses any contamination and any check without an answer', () => {
    expect(targetProblems(clean)).toEqual([]);
    for (const key of Object.keys(TARGET_CHECKS)) {
      expect(targetProblems({ ...clean, [key]: 1 }), key).toHaveLength(1);
      expect(targetProblems({ ...clean, [key]: undefined }), key).toHaveLength(1);
    }
    expect(targetProblems({})).toHaveLength(Object.keys(TARGET_CHECKS).length);
  });

  it('re-checks the target inside the restore transaction', () => {
    expect(preambleSql().match(/errcode = 'CPR04'/g)).toHaveLength(Object.keys(TARGET_CHECKS).length);
  });

  it('keeps the whole fixture readable as one script', () => {
    expect(scanDump(Buffer.from(dumpText()).toString('latin1')).dumpEnds).toHaveLength(2);
  });
});
