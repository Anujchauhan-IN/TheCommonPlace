// A real PostgreSQL 17 engine and a real pg_dump, both in memory (PGlite). It is NOT Supabase: roles and the auth tables are a
// minimal imitation of what Supabase's published setup scripts create. Everything in it is made up.
import { Blob, Buffer } from 'node:buffer';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pgDump } from '@electric-sql/pglite-tools/pg_dump';
import { inspectBackup, PRELUDE } from '../../scripts/backup.mjs';
import { planRestore, preambleSql, scanDump, TARGET_SQL, targetProblems, validationSql } from '../../scripts/restore-guard.mjs';

const extensions = { citext, pgcrypto, pg_trgm };
const MIGRATIONS = join(process.cwd(), 'supabase/migrations');
export const NO_DATA = ['public.admin_sessions', 'public.abuse_limits'];
export const ADMIN = '10000000-0000-4000-8000-000000000001';

const API = 'postgres, anon, authenticated, service_role';
const defaultsFor = (role) => ['tables', 'sequences', 'functions'].map((kind) => `alter default privileges for role ${role} in schema public grant all on ${kind} to ${API};`).join('\n');

/** `postgres` is not a superuser here and does not belong to supabase_admin, as in a hosted project. */
async function platform() {
  const db = await PGlite.create({ extensions });
  await db.exec(`
    create role supabase_admin superuser login;
    set session authorization supabase_admin;
    alter role postgres rename to bootstrap_superuser;
    create role postgres nosuperuser createdb createrole bypassrls login;
    do $$ begin execute format('alter database %I owner to postgres', current_database()); end $$;
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant anon, authenticated, service_role to postgres;
    grant set on parameter session_replication_role to postgres;
    -- Only for the engine: it reads and writes COPY data through a pseudo-file where psql uses its own standard input.
    grant pg_read_server_files, pg_write_server_files to postgres;
    grant usage on schema public to ${API}; grant create on schema public to postgres;
    ${defaultsFor('postgres')}
    ${defaultsFor('supabase_admin')}
    create schema extensions authorization postgres; grant usage on schema extensions to anon, authenticated, service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, encrypted_password text);
    create table auth.identities (id text primary key, user_id uuid references auth.users, identity_data jsonb, provider text);
    create table auth.mfa_factors (id text primary key, user_id uuid references auth.users, factor_type text, secret text);
    create function auth.jwt() returns jsonb language sql stable as $f$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
    create function auth.uid() returns uuid language sql stable as $f$ select nullif(auth.jwt() ->> 'sub', '')::uuid $f$;
    grant usage on schema auth to ${API}; grant all on all tables in schema auth to postgres; grant execute on all functions in schema auth to ${API};
    create schema cron; create function cron.schedule(a text, b text, c text) returns bigint language sql as $f$ select 1::bigint $f$;
    grant usage on schema cron to postgres;`);
  return db;
}

let empty;
/** A new, empty target. `setup` runs as the platform superuser; the restore itself always runs as the ordinary `postgres`. */
export async function target(setup = '') {
  empty ??= await (async () => { const db = await platform(); const snapshot = await db.dumpDataDir('none'); await db.close(); return snapshot; })();
  const db = await PGlite.create({ extensions, loadDataDir: empty, username: 'supabase_admin' });
  if (setup) await db.exec(setup);
  await db.exec('set session authorization postgres');
  return db;
}

/**
 * The wrapper around the wasm pg_dump always adds --inserts, while a real backup holds COPY sections. The schema statements are
 * pg_dump's own, unchanged; each data section's INSERT lines are replaced by what the engine's COPY writes for that table.
 */
async function dumpWithCopy(db, args) {
  // The wrapper cannot restore an empty search_path, which a restore leaves behind.
  await db.exec('set search_path = public');
  const raw = Buffer.from(await (await pgDump({ pg: db, args: ['--no-owner', '--no-comments', ...args] })).text(), 'utf8').toString('latin1');
  await db.exec('set session authorization postgres');
  const sections = [...raw.matchAll(/^-- Data for Name: (.+?); Type: TABLE DATA; Schema: (.+?);.*\n--\n/gm)].map((match) => ({ at: match.index + match[0].length, table: `${match[2]}.${match[1]}` }));
  const edits = scanDump(raw).items.filter((item) => item.type === 'statement' && item.text.startsWith('INSERT INTO ')).map((item) => ({ from: item.start, to: item.end + 1, text: '' }));
  for (const section of sections) {
    const columns = (await db.query("select string_agg(quote_ident(attname), ', ' order by attnum) c from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''", [section.table])).rows[0].c;
    const blob = (await db.query(`COPY ${section.table} (${columns}) TO '/dev/blob'`)).blob;
    // An empty table produces no output at all.
    const data = blob ? Buffer.from(await blob.arrayBuffer()).toString('latin1') : '';
    edits.push({ from: section.at, to: section.at, text: `\nCOPY ${section.table} (${columns}) FROM stdin;\n${data}\\.\n` });
  }
  let out = ''; let done = 0;
  for (const change of edits.sort((a, b) => a.from - b.from || a.to - b.to)) { out += raw.slice(done, change.from) + change.text; done = Math.max(done, change.to); }
  return Buffer.from(out + raw.slice(done), 'latin1').toString('utf8');
}

export const migration = (file) => readFileSync(join(MIGRATIONS, file), 'utf8').replace('create extension if not exists pg_cron;', '');
export const migrationFiles = () => readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();

/** The project's schema from its own migrations, with a little made-up content, dumped the way scripts/backup.mjs dumps it. */
export async function sourceBackup({ upTo = '99999999999999', setup = '' } = {}) {
  const db = await platform();
  if (setup) await db.exec(setup);
  await db.exec('set session authorization postgres');
  for (const file of migrationFiles()) {
    if (file.slice(0, 14) > upTo) break;
    await db.exec(migration(file));
  }
  await db.exec(`
    insert into auth.users values ('${ADMIN}', 'admin@example.test', 'not-a-real-hash');
    insert into auth.identities values ('i1', '${ADMIN}', '{}', 'email');
    insert into auth.mfa_factors values ('f1', '${ADMIN}', 'totp', 'NOT-A-REAL-SEED');
    insert into public.admin_users (user_id) values ('${ADMIN}');
    insert into public.authors (id, name, slug) values ('20000000-0000-4000-8000-000000000001', 'Zoë; DROP', 'zoe'), ('20000000-0000-4000-8000-000000000002', 'Second', 'second');
    insert into public.books (id, title, slug) values ('30000000-0000-4000-8000-000000000001', 'A book', 'a-book');
    insert into public.book_authors (book_id, author_id, position) values ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 1);
    update public.authors set deleted_at = now() where slug = 'zoe';`);
  const counts = (await db.query(`select jsonb_build_object(${['authors', 'books', 'book_authors', 'editions', 'topics', 'excerpts', 'excerpt_topics', 'excerpt_working_drafts', 'content_revisions', 'homepage_sections', 'homepage_selections', 'site_settings', 'navigation_items', 'pages', 'redirects', 'submissions', 'content_reports', 'admin_users', 'admin_activity'].map((name) => `'${name}', (select count(*) from public.${name})`).join(', ')}, 'auth_users', (select count(*) from auth.users), 'auth_identities', (select count(*) from auth.identities), 'auth_mfa_factors', (select count(*) from auth.mfa_factors)) c`)).rows[0].c;
  const accounts = await dumpWithCopy(db, ['--data-only', '-t', 'auth.users', '-t', 'auth.identities', '-t', 'auth.mfa_factors']);
  const content = await dumpWithCopy(db, ['-n', 'public', '-n', 'private', ...NO_DATA.flatMap((table) => ['--exclude-table-data', table])]);
  const columns = { users: ['id:uuid:NEVER', 'email:text:NEVER', 'encrypted_password:text:NEVER'], identities: ['id:text:NEVER', 'user_id:uuid:NEVER', 'identity_data:jsonb:NEVER', 'provider:text:NEVER'], mfa_factors: ['id:text:NEVER', 'user_id:uuid:NEVER', 'factor_type:text:NEVER', 'secret:text:NEVER'] };
  const text = `-- COMMONPLACE-MANIFEST ${JSON.stringify({ format: 'commonplace-backup', version: 1, counts, auth_columns: columns })}\n${accounts}\n${content}`;
  await db.close();
  return { text, plan: planRestore(Buffer.from(text, 'utf8'), NO_DATA), inspected: inspectBackup(text) };
}

/** What `psql --single-transaction` with ON_ERROR_STOP does: one transaction, stop at the first error, keep nothing then. */
export async function runScript(db, script) {
  const bytes = Buffer.from(script, 'utf8'); const latin1 = bytes.toString('latin1'); const utf8 = (value) => Buffer.from(value, 'latin1').toString('utf8');
  await db.exec('begin');
  try {
    await db.exec(PRELUDE);
    for (const item of scanDump(latin1).items) {
      if (item.type === 'meta') continue;
      if (item.type === 'statement') { await db.exec(utf8(item.text)); continue; }
      const from = latin1.indexOf('\n', item.end) + 1;
      let to = latin1.indexOf('\\.\n', from);
      while (to > from && latin1[to - 1] !== '\n') to = latin1.indexOf('\\.\n', to + 1);
      await db.query(utf8(item.text).replace(/FROM\s+stdin;$/, "FROM '/dev/blob'"), [], { blob: new Blob([bytes.subarray(from, to)]) });
    }
    await db.exec('commit');
    return 'OK';
  } catch (error) {
    await db.exec('rollback');
    return error.code ?? error.message;
  }
}

/** The script `restore` sends. `change` is SQL slipped in between the backup and the checks, as a misbehaving target would. */
export const restoreScript = (plan, { preamble = preambleSql(), change = '' } = {}) =>
  `${preamble}${plan.dump.toString('utf8')}\n${change ? `do $change$ begin execute $sql$${change}$sql$; end $change$;\n` : ''}${validationSql(plan, 'CP_RESTORE_VALIDATED_engine')}`;
export const restore = (db, plan, options) => runScript(db, restoreScript(plan, options));
export const preflight = async (db) => targetProblems((await db.query(`select jsonb_build_object(${TARGET_SQL}) state`)).rows[0].state);
export const row = async (db, sql) => (await db.query(sql)).rows[0];
export const KEPT_NOTHING = { relations: 0, routines: 0, private_schema: 0, users: 0 };
export const kept = (db) => row(db, `select (select count(*) from pg_class where relnamespace = 'public'::regnamespace)::int relations, (select count(*) from pg_proc where pronamespace = 'public'::regnamespace)::int routines, (select count(*) from pg_namespace where nspname = 'private')::int private_schema, (select count(*) from auth.users)::int users`);
/** The dump of a restored target, to compare with the source's, line for line. */
export const redump = (db) => dumpWithCopy(db, ['-n', 'public', '-n', 'private', ...NO_DATA.flatMap((table) => ['--exclude-table-data', table])]);
export const comparable = (dumpText) => dumpText.split('\n').filter((line) => line && !/^(--|\\(un)?restrict |SET |SELECT pg_catalog\.set_config)/.test(line)).sort();
