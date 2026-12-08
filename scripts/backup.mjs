// Operator backup and restore of the TheCommonplace database. See "Backups and recovery" in docs/supabase-phase03.md.
//
//   BACKUP_DB_URL=<session pooler URL> BACKUP_SSL_ROOT_CERT=<Supabase CA file> BACKUP_PASSPHRASE_FILE=<file> node scripts/backup.mjs dump
//   BACKUP_PASSPHRASE_FILE=<file> node scripts/backup.mjs verify <backup.sql.enc>
//   BACKUP_RESTORE_URL=<EMPTY isolated project URL> BACKUP_SSL_ROOT_CERT=<CA file> BACKUP_PASSPHRASE_FILE=<file> \
//     node scripts/backup.mjs restore <backup.sql.enc> --target-ref <ref> --confirm [--accept-auth-schema-difference]
//
// `dump` only reads. Accounts, content, row counts and the manifest all come from ONE exported snapshot. One encrypted file is
// written outside this repository; plaintext is never written to disk.
// `restore` validates the whole backup before it connects, and refuses the authoritative project, a project it cannot identify,
// a target that is not empty, an incompatible target and any damaged or incomplete backup. Rows, row-level security and
// privileges are checked before the commit (scripts/restore-guard.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { decrypt, encrypt, readPassphrase, readSecretFile } from './backup-crypto.mjs';
import { CHECK_FAILURES, planRestore, preambleSql, TARGET_SQL, targetProblems, validationSql } from './restore-guard.mjs';

const fail = (message) => { throw new Error(message); };

// ---------------------------------------------------------------------------------------------------------------------
// Test seams. They exist only for the automated tests and are refused, loudly, anywhere else.
const TEST_VARIABLES = ['COMMONPLACE_BACKUP_TEST_PG_DUMP', 'COMMONPLACE_BACKUP_TEST_PSQL', 'COMMONPLACE_BACKUP_TEST_ROOT', 'COMMONPLACE_BACKUP_TEST_NAME'];
const testMode = process.env.COMMONPLACE_BACKUP_TEST_MODE === '1';
function refuseTestSeams() {
  const present = TEST_VARIABLES.filter((name) => process.env[name] !== undefined);
  if (present.length && !testMode) fail(`Refusing: ${present.join(', ')} may only be set by the automated tests (with COMMONPLACE_BACKUP_TEST_MODE=1). Unset them.`);
  if (testMode) console.error('TEST MODE: stand-in tools and test paths are in use. This is not a real backup.');
}
const seam = (name) => (testMode ? process.env[`COMMONPLACE_BACKUP_TEST_${name}`] : undefined);
const repoRoot = seam('ROOT') ? resolve(seam('ROOT')) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pgDump = seam('PG_DUMP') || 'pg_dump';
const psql = seam('PSQL') || 'psql';

// ---------------------------------------------------------------------------------------------------------------------
const COUNTED = ['authors', 'books', 'book_authors', 'editions', 'topics', 'excerpts', 'excerpt_topics', 'excerpt_working_drafts', 'content_revisions',
  'homepage_sections', 'homepage_selections', 'site_settings', 'navigation_items', 'pages', 'redirects', 'submissions', 'content_reports', 'admin_users', 'admin_activity'];
const AUTH_TABLES = { auth_users: 'auth.users', auth_identities: 'auth.identities', auth_mfa_factors: 'auth.mfa_factors' };
/** manifest count key -> table name as it appears in the dump */
const COUNT_TABLES = { ...Object.fromEntries(COUNTED.map((name) => [name, `public.${name}`])), ...AUTH_TABLES };
// Data of these tables is not backed up: ended sessions must stay ended, and rate-limit keys have no value.
const NO_DATA = ['public.admin_sessions', 'public.abuse_limits'];
const MANIFEST_PREFIX = '-- COMMONPLACE-MANIFEST ';
export const PRELUDE = 'set session_replication_role = replica; create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists citext with schema extensions; create extension if not exists pg_trgm with schema extensions;';
const COUNTS_SQL = `jsonb_build_object(${Object.entries(COUNT_TABLES).map(([key, table]) => `'${key}', (select count(*) from ${table})`).join(', ')})`;
const AUTH_COLUMNS_SQL = `coalesce((select jsonb_object_agg(t, c) from (select table_name as t, jsonb_agg(column_name || ':' || data_type || ':' || is_generated order by column_name) as c from information_schema.columns where table_schema = 'auth' and table_name in ('users', 'identities', 'mfa_factors') group by table_name) s), '{}'::jsonb)`;
// Columns the account tables must have. Empty or partial metadata (a missing table, or a role that cannot see it) is refused, never compared.
const REQUIRED_AUTH = { users: ['id', 'email', 'encrypted_password'], identities: ['id', 'user_id', 'identity_data', 'provider'], mfa_factors: ['id', 'user_id', 'factor_type', 'secret'] };
export function checkAuthColumns(columns, label) {
  if (typeof columns !== 'object' || columns === null || Array.isArray(columns)) fail(`${label}: the auth table metadata is missing or unreadable.`);
  for (const [table, required] of Object.entries(REQUIRED_AUTH)) {
    const list = columns[table];
    if (!Array.isArray(list) || !list.length || list.some((item) => typeof item !== 'string')) fail(`${label}: the columns of auth.${table} are not visible (the table is missing, or the connecting role may not read it).`);
    const names = new Set(list.map((item) => item.split(':')[0]));
    const missing = required.filter((name) => !names.has(name));
    if (missing.length) fail(`${label}: auth.${table} lacks expected columns (${missing.join(', ')}).`);
  }
}

// Time limits, in seconds. The snapshot must open quickly; the whole dump (opening, both dumps, checking, closing) has a ceiling.
function limit(name, fallback, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value > max) fail(`${name} must be a number of seconds above 0 and at most ${max}.`);
  return value;
}
/** Tracks every child process of one dump so a timeout can end them all. */
function createGuard(seconds) {
  const children = new Set(); let expired = false;
  const timer = setTimeout(() => { expired = true; for (const child of children) child.kill('SIGKILL'); }, seconds * 1000);
  return {
    seconds,
    track(child) { children.add(child); child.once('close', () => children.delete(child)); if (expired) child.kill('SIGKILL'); },
    get expired() { return expired; },
    stop() { clearTimeout(timer); },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// What may be shown. Failing statements and rows can contain password hashes and MFA secrets, so tool output is never passed through.
const SAFE_LINE = [
  /^(?:psql:[^\s:]+:\d+: )?(?:ERROR|FATAL):\s+[0-9A-Z]{5}$/,
  /^(?:pg_dump|psql): (?:error|warning): .{1,240}$/i,
];
export function sanitizeToolOutput(text) {
  const kept = []; let withheld = 0;
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim().replace(/postgres(?:ql)?:\/\/\S+/gi, '[url]');
    if (!line) continue;
    if (SAFE_LINE.some((pattern) => pattern.test(line))) kept.push(line); else withheld++;
  }
  if (withheld) kept.push(`(${withheld} further line${withheld === 1 ? '' : 's'} from the database tool withheld because they may contain data)`);
  return kept.join('\n');
}

/** The environment of a database tool: nothing inherited from PG* variables, only what this script sets. */
const childEnv = (extra) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('PG'))), ...extra });
const QUIET = ['-X', '-w', '-q', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate', '-v', 'SHOW_CONTEXT=never'];

// ---------------------------------------------------------------------------------------------------------------------
// Which projects exist, and which is the authoritative one. Anything unknown is refused.
const REF = /^[a-z0-9]{10,}$/;
/** Every source that can name the authoritative project must agree; disagreement, or an unreadable source, is refused. */
const refOfUrl = (value) => { try { return /^([a-z0-9]{10,})\.supabase\.co$/.exec(new URL(value ?? '').hostname)?.[1]; } catch { return undefined; } };
function authoritativeRefs() {
  const detected = new Map(); // source -> reference
  if (process.env.PUBLIC_SUPABASE_URL !== undefined) { const ref = refOfUrl(process.env.PUBLIC_SUPABASE_URL); if (ref) detected.set('the PUBLIC_SUPABASE_URL environment variable', ref); }
  const envFile = join(repoRoot, '.env');
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8').split('\n').find((item) => item.startsWith('PUBLIC_SUPABASE_URL='));
    const ref = refOfUrl(line?.slice('PUBLIC_SUPABASE_URL='.length).trim().replace(/^["']|["']$/g, ''));
    if (ref) detected.set('PUBLIC_SUPABASE_URL in .env', ref);
  }
  const linked = join(repoRoot, 'supabase', '.temp', 'linked-project.json');
  if (existsSync(linked)) {
    let ref; try { ref = JSON.parse(readFileSync(linked, 'utf8')).ref; } catch { /* handled below */ }
    if (typeof ref !== 'string' || !REF.test(ref)) fail('Refusing: supabase/.temp/linked-project.json exists but does not hold a readable project reference, so the authoritative project cannot be established reliably. Fix or remove it, or set BACKUP_AUTHORITATIVE_REF.');
    detected.set('supabase/.temp/linked-project.json', ref);
  }
  if (new Set(detected.values()).size > 1) fail(`Refusing: the sources of the authoritative project disagree (${[...detected].map(([source, ref]) => `${source}: ${ref}`).join('; ')}). Unset the one that is wrong (for example a drill URL left in the environment).`);
  const refs = new Set(detected.values());
  for (const ref of (process.env.BACKUP_AUTHORITATIVE_REF ?? '').split(',').map((item) => item.trim()).filter(Boolean)) { if (!REF.test(ref)) fail('BACKUP_AUTHORITATIVE_REF must list project references (lower-case letters and digits).'); refs.add(ref); }
  if (!refs.size) fail('Refusing: this script cannot tell which project is the authoritative one (no PUBLIC_SUPABASE_URL of the form <ref>.supabase.co, no supabase/.temp/linked-project.json, no BACKUP_AUTHORITATIVE_REF). Set BACKUP_AUTHORITATIVE_REF=<ref>.');
  return refs;
}

/** Splits a connection URL into what libpq reads. Only Supabase's own session-pooler and direct hosts, on port 5432, are accepted. */
export function connectionTarget(value, passwordFileVariable) {
  const text = String(value ?? '');
  let url;
  try { url = new URL(text); } catch { fail('The connection URL is missing or not a valid URL. Percent-encode special characters in the password (@ / # ? % : become %40 %2F %23 %3F %25 %3A), or leave the password out and use a password file.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.username) fail('The connection URL must look like postgresql://user[:password]@host:5432/postgres.');
  const authority = text.slice(text.indexOf('//') + 2).split(/[/?#]/)[0] ?? '';
  if ((authority.match(/@/g) ?? []).length !== 1) fail('The connection URL has an unencoded "@" in the password. Percent-encode it (%40), or use a password file.');
  const port = url.port || '5432';
  if (port === '6543') fail('Refusing port 6543: that is the transaction pooler, which cannot run a consistent dump or a single-transaction restore. Use the session pooler on port 5432.');
  if (port !== '5432') fail('Refusing: only port 5432 (the session pooler, or the direct connection) is supported.');
  for (const name of url.searchParams.keys()) if (name !== 'sslmode') fail(`Refusing the connection URL parameter "${name}"; only sslmode is read.`);
  let user, password, database;
  try { user = decodeURIComponent(url.username); password = decodeURIComponent(url.password); database = decodeURIComponent(url.pathname.slice(1)) || 'postgres'; }
  catch { fail('The connection URL contains an invalid percent-encoding.'); }
  const host = url.hostname.toLowerCase();
  const hostRef = /^db\.([a-z0-9]{10,})\.supabase\.co$/.exec(host)?.[1];
  const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host);
  if (!hostRef && !pooler) fail('Refusing an unrecognised host. Use the session pooler host (…pooler.supabase.com) or db.<ref>.supabase.co from Dashboard → Connect.');
  const userRef = /^postgres\.([a-z0-9]{10,})$/.exec(user)?.[1];
  if (user !== 'postgres' && !userRef) fail('The connection user must be "postgres" or "postgres.<project ref>".');
  if (pooler && !userRef) fail('A pooler connection must use the user postgres.<project ref>.');
  if (hostRef && userRef && hostRef !== userRef) fail(`Refusing: the host names project ${hostRef} but the user names project ${userRef}.`);
  const ref = hostRef ?? userRef;
  if (!password) {
    const file = passwordFileVariable ? process.env[passwordFileVariable] : undefined;
    if (!file) fail(`The connection URL has no password. Put it in the URL (percent-encoded) or in an owner-only file named by ${passwordFileVariable}.`);
    password = readSecretFile(file, 'database password', passwordFileVariable);
  }
  const requested = url.searchParams.get('sslmode');
  const weak = process.env.BACKUP_ALLOW_WEAK_TLS === 'yes';
  if (requested !== null && requested !== 'verify-full' && !weak) fail(`Refusing sslmode=${requested}: it does not verify the server. Use sslmode=verify-full (or authorise weaker TLS with BACKUP_ALLOW_WEAK_TLS=yes).`);
  const sslmode = requested ?? (weak ? 'require' : 'verify-full');
  const env = { PGHOST: url.hostname, PGPORT: port, PGUSER: user, PGPASSWORD: password, PGDATABASE: database, PGSSLMODE: sslmode, PGCONNECT_TIMEOUT: '20', PGAPPNAME: 'commonplace-backup' };
  if (sslmode === 'verify-full' || sslmode === 'verify-ca') env.PGSSLROOTCERT = trustedCertificate();
  return { ref, env };
}

/** The CA file must exist, contain unexpired X.509 certificates including a CA, and (optionally) match a pinned SHA-256 fingerprint. */
function trustedCertificate() {
  const path = process.env.BACKUP_SSL_ROOT_CERT;
  if (!path) fail('Set BACKUP_SSL_ROOT_CERT to the Supabase CA certificate file (Dashboard → Database → Settings → SSL configuration → Download certificate).');
  let pem;
  try { pem = readFileSync(path, 'utf8'); } catch { fail('The CA certificate file cannot be read.'); }
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (!blocks.length) fail('The CA file contains no PEM certificate.');
  let certificates;
  try { certificates = blocks.map((block) => new X509Certificate(block)); } catch { fail('The CA file contains a certificate that cannot be parsed.'); }
  const now = Date.now();
  for (const certificate of certificates) if (Date.parse(certificate.validFrom) > now || Date.parse(certificate.validTo) < now) fail('The CA file contains a certificate that is expired or not yet valid.');
  if (!certificates.some((certificate) => certificate.ca)) fail('The CA file contains no certificate authority certificate.');
  const pin = (process.env.BACKUP_SSL_ROOT_CERT_SHA256 ?? '').replace(/:/g, '').toLowerCase();
  if (pin && !certificates.some((certificate) => certificate.fingerprint256.replace(/:/g, '').toLowerCase() === pin)) fail('No certificate in the CA file matches BACKUP_SSL_ROOT_CERT_SHA256.');
  return resolve(path);
}

// ---------------------------------------------------------------------------------------------------------------------
/**
 * Backups must never sit inside the repository, where a commit could publish them. Existing directories keep their permissions;
 * only directories created here are made owner-only. Links are resolved before anything is created.
 */
export function backupDirectory(requested = process.env.BACKUP_DIR) {
  const directory = resolve(requested || join(homedir(), 'commonplace-backups'));
  const base = realpathSync(repoRoot);
  const within = (path) => { const inside = relative(base, path); return inside === '' || (!inside.startsWith('..') && !isAbsolute(inside)); };
  if (within(directory)) fail('The backup directory must be outside the repository.');
  let ancestor = directory;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  if (within(realpathSync(ancestor))) fail('The backup directory must be outside the repository (a link leads into it).');
  const existed = existsSync(directory);
  if (!existed) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const real = realpathSync(directory);
  if (within(real)) fail('The backup directory must be outside the repository (a link leads into it).');
  if (!statSync(real).isDirectory()) fail('The backup path is not a directory.');
  if (existed && (statSync(real).mode & 0o022) !== 0) console.error(`Warning: ${real} is writable by others. Its permissions were left unchanged; the backup files themselves are owner-only and authenticated.`);
  return real;
}

/**
 * Publishes a finished file without ever replacing an existing one: the final name is first claimed exclusively
 * (O_EXCL, which also refuses a link), then the finished file is renamed over our own empty claim. Hard links are avoided
 * because some Android filesystems leave hidden link stubs behind.
 */
function publish(partial, target) {
  try { closeSync(openSync(target, 'wx', 0o600)); }
  catch (error) { unlinkSync(partial); if (error?.code === 'EEXIST') fail('A backup with that name already exists; nothing was overwritten.'); throw error; }
  try { renameSync(partial, target); }
  catch (error) { unlinkSync(target); unlinkSync(partial); throw error; }
}

// ---------------------------------------------------------------------------------------------------------------------
async function* output(command, args, env, label, guard) {
  const child = spawn(command, args, { env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
  guard.track(child);
  let errors = '';
  child.stderr.on('data', (chunk) => { errors = `${errors}${chunk}`.slice(-8000); });
  const done = new Promise((resolveExit) => { child.on('error', () => resolveExit('could not be started')); child.on('close', (code) => resolveExit(code === 0 ? '' : `exit code ${code}`)); });
  yield* child.stdout;
  const problem = await done;
  if (problem) fail(`${label} failed (${problem}). ${sanitizeToolOutput(errors)}`);
}

function query(env, sql) {
  const result = spawnSync(psql, [...QUIET, '-A', '-t', '-c', sql], { env: childEnv(env), encoding: 'utf8' });
  if (result.error || result.status !== 0) fail(`Reading the database failed (${result.error ? 'psql could not be started' : `exit code ${result.status}`}). ${sanitizeToolOutput(result.stderr)}`);
  return result.stdout.trim();
}

/**
 * One psql session holds a REPEATABLE READ, READ ONLY transaction open and exports its snapshot. The counts, the source
 * description and both pg_dump runs all read that snapshot, so data, counts and manifest describe one moment.
 */
async function openSnapshot(env, guard, seconds) {
  const child = spawn(psql, [...QUIET, '-A', '-t'], { env: childEnv(env), stdio: ['pipe', 'pipe', 'pipe'] });
  guard.track(child);
  let out = ''; let errors = ''; let ready = false; let slow = false;
  const exited = new Promise((resolveExit) => { child.on('error', () => resolveExit('psql could not be started')); child.on('close', (code) => resolveExit(code === 0 ? '' : `psql exit code ${code}`)); });
  child.stderr.on('data', (chunk) => { errors = `${errors}${chunk}`.slice(-8000); });
  child.stdin.on('error', () => undefined);
  const timer = setTimeout(() => { slow = true; child.kill('SIGKILL'); }, seconds * 1000);
  const opened = new Promise((resolveOpen, rejectOpen) => {
    child.stdout.on('data', (chunk) => { out += chunk; if (!ready && /^CP_READY\r?$/m.test(out)) { ready = true; clearTimeout(timer); resolveOpen(); } });
    void exited.then((problem) => { clearTimeout(timer); if (!ready) rejectOpen(new Error(slow ? `Could not open a consistent snapshot within ${seconds} seconds (BACKUP_SNAPSHOT_TIMEOUT_SECONDS); the session was ended and nothing was written.` : `Could not open a consistent snapshot (${problem || 'the session ended'}). ${sanitizeToolOutput(errors)}`)); });
  });
  child.stdin.write([
    'begin isolation level repeatable read read only;',
    "select 'CP_SNAPSHOT=' || pg_export_snapshot();",
    `select 'CP_COUNTS=' || ${COUNTS_SQL}::text;`,
    `select 'CP_SOURCE=' || jsonb_build_object('version', current_setting('server_version'), 'auth_columns', ${AUTH_COLUMNS_SQL})::text;`,
    "select 'CP_READY';",
  ].join('\n') + '\n');
  await opened;
  const bad = (what) => { child.kill('SIGKILL'); fail(`The database returned unreadable ${what}; nothing was written.`); };
  const values = parseMarked(out);
  const snapshot = values.CP_SNAPSHOT;
  if (!snapshot || !/^[0-9A-Fa-f-]+$/.test(snapshot)) { child.kill('SIGKILL'); fail('The database did not export a usable snapshot; nothing was written.'); }
  let counts, source;
  try { counts = JSON.parse(values.CP_COUNTS ?? ''); } catch { bad('row counts'); }
  try { source = JSON.parse(values.CP_SOURCE ?? ''); } catch { bad('source information'); }
  if (typeof counts !== 'object' || counts === null || Object.keys(COUNT_TABLES).some((key) => !Number.isInteger(counts[key]) || counts[key] < 0)) bad('row counts');
  if (typeof source !== 'object' || source === null || typeof source.version !== 'string' || !/^\d+(?:\.\d+)*/.test(source.version)) bad('source information');
  try { checkAuthColumns(source.auth_columns, 'The source database'); } catch (error) { child.kill('SIGKILL'); throw error; }
  return {
    snapshot, counts, source,
    async close() { child.stdin.write('rollback;\n'); child.stdin.end(); const problem = await exited; if (problem) fail(`The snapshot session ended abnormally (${problem}).`); },
    abort() { child.kill('SIGKILL'); },
  };
}

/** Reads CP_NAME=value markers; a value may span several lines (whitespace between JSON tokens is insignificant). */
export function parseMarked(text) {
  const values = {}; let name = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const marker = /^(CP_[A-Z]+)=(.*)$/.exec(raw);
    if (marker) { name = marker[1]; values[name] = marker[2].trim(); }
    else if (raw.trim() === 'CP_READY') name = null;
    else if (name && raw.trim()) values[name] = `${values[name]} ${raw.trim()}`;
  }
  return values;
}

// ---------------------------------------------------------------------------------------------------------------------
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const BODY_MARKERS = ['CREATE TABLE public.excerpts', 'CREATE TABLE private.schema_migrations'];

/** Checks that a decrypted backup is whole: manifest, structure, every table's row count against the manifest, no sessions. */
export function inspectBackup(text) {
  const first = text.slice(0, text.indexOf('\n'));
  if (!first.startsWith(MANIFEST_PREFIX)) fail('The backup has no manifest line, so it was not made by this tool.');
  let manifest;
  try { manifest = JSON.parse(first.slice(MANIFEST_PREFIX.length)); } catch { fail('The backup manifest is unreadable.'); }
  if (manifest?.format !== 'commonplace-backup' || manifest.version !== 1 || typeof manifest.counts !== 'object' || manifest.counts === null) fail('The backup manifest is not of a supported format.');
  checkAuthColumns(manifest.auth_columns, 'The backup manifest');
  const missing = BODY_MARKERS.filter((marker) => !text.includes(marker));
  if (missing.length) fail(`The backup is incomplete (missing: ${missing.join(', ')}).`);
  if ((text.match(/PostgreSQL database dump complete/g) ?? []).length !== 2) fail('The backup is incomplete (both database dumps must end cleanly).');
  const rows = new Map(); let current = null;
  for (const line of text.split('\n')) {
    if (current) { if (line === '\\.') current = null; else rows.set(current, (rows.get(current) ?? 0) + 1); continue; }
    const copy = /^COPY (\S+) \(.*\) FROM stdin;$/.exec(line);
    if (copy) { current = copy[1]; rows.set(current, rows.get(current) ?? 0); }
  }
  for (const [key, table] of Object.entries(COUNT_TABLES)) {
    if (typeof manifest.counts[key] !== 'number') fail(`The backup manifest has no count for ${table}.`);
    if (!rows.has(table)) fail(`The backup has no data section for ${table}.`);
    if (rows.get(table) !== manifest.counts[key]) fail(`The backup is inconsistent: ${table} holds ${rows.get(table)} rows but the manifest recorded ${manifest.counts[key]}.`);
  }
  for (const table of NO_DATA) if ((rows.get(table) ?? 0) > 0) fail(`The backup contains rows of ${table}, which must never be restored.`);
  return { manifest, rows: Object.fromEntries(rows) };
}

const sameAuthColumns = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort().map(([table, columns]) => [table, [...columns].sort()])) === JSON.stringify(Object.entries(b ?? {}).sort().map(([table, columns]) => [table, [...columns].sort()]));
const major = (version) => Number.parseInt(String(version).split('.')[0] ?? '', 10);

// ---------------------------------------------------------------------------------------------------------------------
export async function dump() {
  const passphrase = readPassphrase(process.env.BACKUP_PASSPHRASE_FILE);
  const snapshotSeconds = limit('BACKUP_SNAPSHOT_TIMEOUT_SECONDS', 60, 600);
  const totalSeconds = limit('BACKUP_DUMP_TIMEOUT_SECONDS', 1800, 21600);
  const { ref, env } = connectionTarget(process.env.BACKUP_DB_URL, 'BACKUP_DB_PASSWORD_FILE');
  if (!authoritativeRefs().has(ref)) fail('Refusing: the connection URL names a project that is not the authoritative TheCommonplace project.');
  const directory = backupDirectory();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const base = seam('NAME') ?? `commonplace-${stamp}-${randomBytes(4).toString('hex')}`;
  const target = join(directory, `${base}.sql.enc`);
  const partial = `${target}.partial`;
  if (existsSync(target)) fail('A backup with that name already exists; nothing was overwritten.');
  const toolVersion = spawnSync(pgDump, ['--version'], { encoding: 'utf8' });
  if (toolVersion.error || toolVersion.status !== 0) fail('pg_dump could not be run.');

  const guard = createGuard(totalSeconds);
  let session;
  try {
    session = await openSnapshot(env, guard, snapshotSeconds);
    if (major(toolVersion.stdout.match(/\d+(?:\.\d+)*/)?.[0]) < major(session.source.version)) fail(`pg_dump (${toolVersion.stdout.trim()}) is older than the server (${session.source.version}).`);
    const manifest = { format: 'commonplace-backup', version: 1, created: new Date().toISOString(), server_version: session.source.version, dump_tool: toolVersion.stdout.trim(), counts: session.counts, auth_columns: session.source.auth_columns, excluded_data: NO_DATA };
    const header = Buffer.from(`${MANIFEST_PREFIX}${JSON.stringify(manifest)}\n`);
    const plain = createHash('sha256'); let bytes = 0;
    const common = ['--no-owner', '--no-comments', '--no-password', `--snapshot=${session.snapshot}`];
    async function* source() {
      yield header;
      yield* output(pgDump, [...common, '--data-only', '-t', 'auth.users', '-t', 'auth.identities', '-t', 'auth.mfa_factors'], env, 'Dumping the accounts', guard);
      yield* output(pgDump, [...common, '-n', 'public', '-n', 'private', ...NO_DATA.flatMap((table) => ['--exclude-table-data', table])], env, 'Dumping the content', guard);
    }
    async function* tracked() { for await (const chunk of source()) { plain.update(chunk); bytes += chunk.length; yield chunk; } }
    const fd = openSync(partial, 'wx', 0o600);
    try { for await (const chunk of encrypt(tracked(), passphrase)) writeSync(fd, chunk); }
    catch (error) { closeSync(fd); unlinkSync(partial); throw error; }
    closeSync(fd);
    // The file must decrypt to exactly what was dumped, be whole by the manifest's own counts, and the snapshot session must
    // have ended cleanly, all within the time limit, before the file is given its name.
    try {
      if (guard.expired) fail('The time limit was reached.');
      const back = decrypt(readFileSync(partial), passphrase);
      if (sha256(back) !== plain.digest('hex') || back.length !== bytes) fail('The encrypted file did not decrypt to what was dumped.');
      inspectBackup(back.toString('utf8'));
      await session.close();
      if (guard.expired) fail('The time limit was reached.');
    } catch (error) { unlinkSync(partial); throw error; }
    publish(partial, target);
    const sidecar = { ...manifest, plaintext_bytes: bytes, encrypted_sha256: sha256(readFileSync(target)) };
    writeFileSync(`${target}.manifest.json`, `${JSON.stringify(sidecar, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    console.log(`Backup written: ${target}\nManifest copy: ${target}.manifest.json (the authoritative manifest is inside the encrypted file)\nEncrypted SHA-256: ${sidecar.encrypted_sha256}\nCounts: ${JSON.stringify(manifest.counts)}`);
    console.log('This file is authenticated and internally consistent. It has NOT been proven to restore; only a restore drill proves that.');
  } catch (error) {
    session?.abort();
    if (guard.expired) throw new Error(`The dump exceeded BACKUP_DUMP_TIMEOUT_SECONDS (${totalSeconds} seconds). Every tool process was ended, the snapshot session was aborted and nothing was published.`, { cause: error });
    throw error;
  } finally { guard.stop(); }
}

export function verify(file) {
  if (!file) fail('Usage: verify <backup.sql.enc>');
  const { manifest, rows } = inspectBackup(decrypt(readFileSync(file), readPassphrase(process.env.BACKUP_PASSPHRASE_FILE)).toString('utf8'));
  const sidecarPath = `${file}.manifest.json`;
  let note = 'no manifest copy found next to it';
  if (existsSync(sidecarPath)) {
    const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8'));
    if (JSON.stringify(sidecar.counts) !== JSON.stringify(manifest.counts) || sidecar.encrypted_sha256 !== sha256(readFileSync(file))) fail('The manifest copy next to the file does not match the file.');
    note = 'the manifest copy next to it matches';
  }
  console.log(`OK: every frame authenticated; ${Object.keys(rows).length} data sections; row counts match the manifest embedded in the file (${manifest.created}); ${note}. Encrypted SHA-256: ${sha256(readFileSync(file))}\nThis proves the file is intact and complete as dumped. It does not prove that it restores.`);
}

export async function restore(file, flags) {
  if (!file) fail('Usage: restore <backup.sql.enc> --target-ref <ref> --confirm');
  const targetRef = flags['target-ref'];
  if (!targetRef || flags.confirm !== true) fail('Restoring needs --target-ref <ref> and --confirm.');
  const { ref, env } = connectionTarget(process.env.BACKUP_RESTORE_URL, 'BACKUP_RESTORE_PASSWORD_FILE');
  if (ref !== targetRef) fail('--target-ref does not match the project in BACKUP_RESTORE_URL.');
  if (authoritativeRefs().has(ref)) fail('Refusing: that is the authoritative TheCommonplace project. Restore only into an empty, isolated project.');
  // The whole backup is authenticated and checked before any connection to the target is made.
  const plaintext = decrypt(readFileSync(file), readPassphrase(process.env.BACKUP_PASSPHRASE_FILE));
  const { manifest } = inspectBackup(plaintext.toString('utf8'));
  const plan = planRestore(plaintext, NO_DATA);

  const state = JSON.parse(query(env, `select jsonb_build_object('objects', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f')), 'accounts', (select count(*) from auth.users) + (select count(*) from auth.identities) + (select count(*) from auth.mfa_factors), 'version', current_setting('server_version'), 'auth_columns', ${AUTH_COLUMNS_SQL}, ${TARGET_SQL})::text`));
  checkAuthColumns(state.auth_columns, 'The target database');
  if (state.objects !== 0) fail('Refusing: the target already holds tables in public or private. Restore only into an empty project.');
  if (state.accounts !== 0) fail('Refusing: the target already has accounts. Restoring would mix two sets of accounts.');
  const problems = targetProblems(state);
  if (problems.length) fail(`Refusing the target: ${problems.join('; ')}. Restore only into a new, empty project.`);
  if (major(state.version) < major(manifest.server_version)) fail(`Refusing: the target runs PostgreSQL ${state.version}, older than the backup's ${manifest.server_version}.`);
  if (!sameAuthColumns(state.auth_columns, manifest.auth_columns) && flags['accept-auth-schema-difference'] !== true) fail('Refusing: the target\'s auth tables differ from the source\'s (columns or types). Restoring could fail or lose data. Compare them, then repeat with --accept-auth-schema-difference if that is acceptable.');

  const child = spawn(psql, [...QUIET, '--single-transaction', '-c', PRELUDE, '-f', '-'], { env: childEnv(env), stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = ''; let printed = '';
  child.stdout.on('data', (chunk) => { printed = `${printed}${chunk}`.slice(-4000); });
  child.stderr.on('data', (chunk) => { errors = `${errors}${chunk}`.slice(-8000); });
  const finished = new Promise((resolveExit) => { child.on('error', () => resolveExit({ started: false })); child.on('close', (code, signal) => resolveExit({ started: true, code, signal })); });
  child.stdin.on('error', () => undefined);
  const marker = `CP_RESTORE_VALIDATED_${randomBytes(8).toString('hex')}`;
  child.stdin.write(preambleSql());
  child.stdin.write(plan.dump);
  child.stdin.end(validationSql(plan, marker));
  const result = await finished;
  if (!result.started) fail('psql could not be started; nothing was sent to the target.');
  if (result.code !== 0) fail(`psql ${result.signal ? `was ended by ${result.signal}` : `exited with status ${result.code}`}. The restore ran as one transaction, so a failure before its commit keeps nothing; check that the target is still empty before trying again. ${CHECK_FAILURES[/ERROR:\s+(CPR\d\d)/.exec(errors)?.[1]] ?? ''} ${sanitizeToolOutput(errors)}`);
  if (!printed.includes(marker)) fail('psql ended without reporting that the restore checks ran. Treat the target as unverified and do not use it.');
  const restored = JSON.parse(query(env, `select ${COUNTS_SQL}::text`));
  const different = Object.keys(COUNT_TABLES).filter((key) => restored[key] !== manifest.counts[key]);
  if (different.length) fail(`The restore transaction committed, but these tables differ from the manifest: ${different.map((key) => `${COUNT_TABLES[key]} (${restored[key]} instead of ${manifest.counts[key]})`).join(', ')}. Do not use this target.`);
  console.log(`Checked before the commit: the row count of all ${plan.expected.size} tables in the backup, row-level security, policies, functions, triggers, indexes, constraints, privileges and default privileges.`);
  console.log('Restored, and every table count matches the manifest. Next: re-create the retention job and the Dashboard settings (docs/supabase-phase03.md), then run the verification checks against the target. This is not yet a verified recovery until TOTP sign-in and the PostgREST checks have passed on it.');
}

async function main() {
  refuseTestSeams();
  const [command, ...rest] = process.argv.slice(2);
  const flags = {}; const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const item = rest[i];
    if (item.startsWith('--')) { const name = item.slice(2); if (name === 'confirm' || name === 'accept-auth-schema-difference') flags[name] = true; else flags[name] = rest[++i]; } else positional.push(item);
  }
  if (command === 'dump') await dump();
  else if (command === 'verify') verify(positional[0]);
  else if (command === 'restore') await restore(positional[0], flags);
  else fail('Usage: backup.mjs dump | verify <file> | restore <file> --target-ref <ref> --confirm [--accept-auth-schema-difference]');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : 'Failed.'); process.exitCode = 1; });
}
