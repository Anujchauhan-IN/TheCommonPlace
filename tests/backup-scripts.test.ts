/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- Buffer resolves to an untyped global under this project's type set; the file drives the scripts as child processes. */
import { X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates } from 'node:tls';
import { beforeAll, describe, expect, it } from 'vitest';

// These tests drive the scripts as child processes against stand-in `pg_dump` and `psql` programs. They never touch a database.
// They prove the scripts' own logic (ordering, refusals, validation, what is printed); they do NOT prove that real pg_dump output
// restores into a real Supabase project. Only a restore drill proves that.
const crypto = join(process.cwd(), 'scripts/backup-crypto.mjs');
const backup = join(process.cwd(), 'scripts/backup.mjs');
const PASSPHRASE = 'a long test-only passphrase 4711';
const AUTH_REF = 'authoritativeref';
const HOST = 'aws-0-test.pooler.supabase.com';
const SOURCE = `postgresql://postgres.${AUTH_REF}:secret-pw@${HOST}:5432/postgres?sslmode=verify-full`;
const DRILL = `postgresql://postgres.drillprojectref0:drill-pw@${HOST}:5432/postgres?sslmode=verify-full`;
const TABLES = ['authors', 'books', 'book_authors', 'editions', 'topics', 'excerpts', 'excerpt_topics', 'excerpt_working_drafts', 'content_revisions', 'homepage_sections', 'homepage_selections', 'site_settings', 'navigation_items', 'pages', 'redirects', 'submissions', 'content_reports', 'admin_users', 'admin_activity'];
const COUNTS: Record<string, number> = { ...Object.fromEntries(TABLES.map((name, index) => [name, index % 3 === 0 ? 0 : 2])), excerpts: 3, auth_users: 2, auth_identities: 2, auth_mfa_factors: 1 };
const AUTH_COLUMNS = {
  users: ['email:character varying:NEVER', 'encrypted_password:character varying:NEVER', 'id:uuid:NEVER'],
  identities: ['id:uuid:NEVER', 'identity_data:jsonb:NEVER', 'provider:text:NEVER', 'user_id:uuid:NEVER'],
  mfa_factors: ['factor_type:USER-DEFINED:NEVER', 'id:uuid:NEVER', 'secret:text:NEVER', 'user_id:uuid:NEVER'],
};

let dir = ''; let bin = ''; let passphrase = ''; let ca = ''; let fakeRoot = ''; let sequence = 0; let sourceBackup = '';

const FAKE_PG_DUMP = `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const log = (line) => appendFileSync(process.env.FAKE_LOG, line + '\\n');
if (args.includes('--version')) { console.log('pg_dump (PostgreSQL) 17.12'); process.exit(0); }
const counter = process.env.FAKE_LOG + '.n';
let n = 0; try { n = Number(readFileSync(counter, 'utf8')); } catch { /* first call */ }
n++; writeFileSync(counter, String(n));
log('pg_dump#' + n + ' pid=' + process.pid + ' ' + args.join(' ') + ' pw=' + process.env.PGPASSWORD + ' sslmode=' + process.env.PGSSLMODE + ' root=' + (process.env.PGSSLROOTCERT ? 'set' : 'none'));
if (process.env.FAKE_DUMP_FAILS_ON === String(n)) {
  process.stderr.write('pg_dump: error: query failed: ERROR:  permission denied for table users\\npg_dump: detail: Query was: COPY auth.users secret-totp-seed\\nraw secret-totp-seed postgresql://u:secret-pw@h/db\\n');
  process.exit(1);
}
if (process.env.FAKE_DUMP_HANGS_ON === String(n)) { process.stdout.write('-- partial output\\n'); await new Promise(() => { setInterval(() => undefined, 1000); }); }
const counts = JSON.parse(process.env.FAKE_COUNTS);
const copy = (table, rows) => 'COPY ' + table + ' (id) FROM stdin;\\n' + Array.from({ length: rows }, (_, i) => 'row-' + i + '-secret-hash').join('\\n') + (rows ? '\\n' : '') + '\\\\.\\n';
let out = '';
if (args.includes('--data-only')) out += copy('auth.users', counts.auth_users) + copy('auth.identities', counts.auth_identities) + copy('auth.mfa_factors', counts.auth_mfa_factors);
else {
  out += 'CREATE SCHEMA private;\\nCREATE SCHEMA public;\\nCREATE TABLE private.schema_migrations (v text);\\n' + copy('private.schema_migrations', 2);
  for (const name of Object.keys(counts)) if (!name.startsWith('auth_')) out += 'CREATE TABLE public.' + name + ' (id uuid);\\n';
  for (const [name, rows] of Object.entries(counts)) if (!name.startsWith('auth_')) out += copy('public.' + name, name === 'excerpts' && process.env.FAKE_SHORT_EXCERPTS ? rows - 1 : rows);
  if (process.env.FAKE_SESSION_ROWS) out += copy('public.admin_sessions', 1);
}
process.stdout.write(out + '-- PostgreSQL database dump complete\\n');
`;

const FAKE_PSQL = `
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const args = process.argv.slice(2);
const log = (line) => appendFileSync(process.env.FAKE_LOG, line + '\\n');
const clean = { private_schema: 0, public_routines: 0, public_types: 0, public_other: 0, misplaced_extensions: 0, global_default_privileges: 0, missing_roles: 0, unsafe_api_roles: 0 };
const target = { ...clean, ...JSON.parse(process.env.FAKE_TARGET_EXTRA ?? '{}'), objects: Number(process.env.FAKE_TARGET_OBJECTS ?? 0), accounts: Number(process.env.FAKE_TARGET_ACCOUNTS ?? 0), version: process.env.FAKE_TARGET_VERSION ?? '17.6', auth_columns: JSON.parse(process.env.FAKE_TARGET_AUTH ?? process.env.FAKE_AUTH) };
const env = ' pw=' + process.env.PGPASSWORD + ' sslmode=' + process.env.PGSSLMODE;
if (args.includes('--single-transaction')) {
  let data = ''; process.stdin.on('data', (c) => { data += c; });
  process.stdin.on('end', () => {
    writeFileSync(process.env.FAKE_RESTORE_INPUT, data);
    log('psql-restore ' + args.join(' ') + env);
    if (process.env.FAKE_CHECK_FAILS) { process.stderr.write('psql:<stdin>:90: ERROR:  ' + process.env.FAKE_CHECK_FAILS + '\\n'); process.exit(3); }
    if (process.env.FAKE_RESTORE_FAILS) {
      process.stderr.write('psql:<stdin>:12: ERROR:  23505\\nDETAIL:  Key (id)=(secret-hash-$2a$10$abc) already exists.\\nCONTEXT:  COPY users, line 1: "secret-totp-seed"\\n');
      process.exit(3);
    }
    // A real psql prints the result of the last statement, which names the marker, only when every check before it passed.
    if (!process.env.FAKE_NO_MARKER) console.log(/CP_RESTORE_VALIDATED_[0-9a-f]+/.exec(data)?.[0] ?? '');
    process.exit(0);
  });
} else if (args.includes('-c')) {
  const sql = args[args.indexOf('-c') + 1];
  log('psql-query ' + args.filter((a) => !a.startsWith('select')).join(' ') + env);
  if (sql.includes("'objects'")) console.log(JSON.stringify(target));
  else console.log(process.env.FAKE_POST_COUNTS ?? process.env.FAKE_COUNTS);
} else {
  log('psql-session-open pid=' + process.pid + ' ' + args.join(' ') + env);
  const eol = process.env.FAKE_CRLF ? '\\r\\n' : '\\n';
  // How psql prints a json value: one line, or spread over several (as PostgreSQL's json_agg and pretty printers do).
  const show = (value) => {
    if (process.env.FAKE_MULTILINE === 'pretty') return JSON.stringify(value, null, 2).split('\\n').join(eol);
    if (process.env.FAKE_MULTILINE === 'agg') return JSON.stringify(value).split('","').join('", ' + eol + ' "');
    return JSON.stringify(value);
  };
  const counts = JSON.parse(process.env.FAKE_COUNTS);
  const malformed = process.env.FAKE_MALFORMED;
  let hung = false;
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (hung) return;
    if (process.env.FAKE_SNAPSHOT_FAILS) { process.stderr.write('psql: error: connection to server failed: FATAL:  password authentication failed for user "postgres.x"\\nraw secret-totp-seed postgresql://u:secret-pw@h/db\\n'); process.exit(2); }
    if (line.includes('pg_export_snapshot')) {
      log('psql-snapshot');
      if (process.env.FAKE_SNAPSHOT_HANGS) { hung = true; setInterval(() => undefined, 1000); return; }
      console.log('CP_SNAPSHOT=' + (malformed === 'snapshot' ? '1; drop table x' : '00000003-0000001B-1'));
    } else if (line.includes('CP_COUNTS')) {
      if (process.env.FAKE_COUNTS_DENIED) { process.stderr.write('psql:<stdin>:3: ERROR:  42501\\n'); process.exit(3); }
      if (malformed === 'counts-cut') console.log('CP_COUNTS={"authors": ');
      else if (malformed === 'counts-text') console.log('CP_COUNTS=not json at all');
      else if (malformed === 'counts-missing') console.log('CP_COUNTS=' + JSON.stringify({ ...counts, excerpts: undefined }));
      else if (malformed === 'counts-string') console.log('CP_COUNTS=' + JSON.stringify({ ...counts, excerpts: '3' }));
      else if (malformed === 'counts-negative') console.log('CP_COUNTS=' + JSON.stringify({ ...counts, excerpts: -1 }));
      else console.log('CP_COUNTS=' + show(counts));
    } else if (line.includes('CP_SOURCE')) {
      if (malformed === 'source-cut') console.log('CP_SOURCE={"version": "17.6", "auth_columns": {');
      else if (malformed === 'source-no-version') console.log('CP_SOURCE=' + JSON.stringify({ auth_columns: JSON.parse(process.env.FAKE_AUTH) }));
      else console.log('CP_SOURCE=' + show({ version: '17.6', auth_columns: JSON.parse(process.env.FAKE_AUTH) }));
    } else if (line.includes('CP_READY')) console.log('CP_READY');
    else if (line.startsWith('rollback')) log('psql-session-rollback');
  });
  lines.on('close', () => process.exit(0));
}
`;

const text = (value: Buffer | string | null) => String(value ?? '');
const makeEnv = (extra: Record<string, string | undefined> = {}) => {
  const log = join(dir, `log-${++sequence}`);
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH, BACKUP_PASSPHRASE_FILE: passphrase, BACKUP_SSL_ROOT_CERT: ca, BACKUP_DB_URL: SOURCE,
    PUBLIC_SUPABASE_URL: `https://${AUTH_REF}.supabase.co`,
    COMMONPLACE_BACKUP_TEST_MODE: '1', COMMONPLACE_BACKUP_TEST_PG_DUMP: join(bin, 'pg_dump'), COMMONPLACE_BACKUP_TEST_PSQL: join(bin, 'psql'), COMMONPLACE_BACKUP_TEST_ROOT: fakeRoot,
    FAKE_LOG: log, FAKE_COUNTS: JSON.stringify(COUNTS), FAKE_AUTH: JSON.stringify(AUTH_COLUMNS), FAKE_RESTORE_INPUT: join(dir, `restore-input-${sequence}`),
    ...extra,
  };
  return { env: Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)) as Record<string, string>, log };
};
const run = (script: string, args: string[], extra: Record<string, string | undefined> = {}, input?: Buffer) => {
  const { env, log } = makeEnv(extra);
  const result = spawnSync(process.execPath, [script, ...args], { input, env, maxBuffer: 64 * 1024 * 1024 });
  return { result, log, shown: text(result.stdout) + text(result.stderr), calls: existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [] };
};
const fresh = (name: string) => join(dir, `${name}-${++sequence}`);
const dumpTo = (out: string, extra: Record<string, string | undefined> = {}) => run(backup, ['dump'], { BACKUP_DIR: out, ...extra });
const encFiles = (out: string) => (existsSync(out) ? readdirSync(out).filter((name) => name.endsWith('.enc')).sort() : []);
const crypt = (mode: 'encrypt' | 'decrypt', input: Buffer, extra: Record<string, string | undefined> = {}) => run(crypto, [mode], extra, input);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'backup-test-'));
  passphrase = join(dir, 'passphrase'); writeFileSync(passphrase, PASSPHRASE, { mode: 0o600 });
  bin = join(dir, 'bin'); mkdirSync(bin);
  for (const [name, source] of [['pg_dump', FAKE_PG_DUMP], ['psql', FAKE_PSQL]] as const) {
    writeFileSync(join(bin, `${name}.mjs`), source);
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${join(bin, `${name}.mjs`)}" "$@"\n`, { mode: 0o755 });
    chmodSync(join(bin, name), 0o755);
  }
  // A real CA certificate (from this Node's own root list) stands in for Supabase's.
  const usable = rootCertificates.find((pem) => { const certificate = new X509Certificate(pem); return certificate.ca && Date.parse(certificate.validTo) > Date.now() + 86_400_000 * 30; });
  ca = join(dir, 'ca.pem'); writeFileSync(ca, usable ?? '');
  fakeRoot = join(dir, 'fake-repo'); mkdirSync(join(fakeRoot, 'inner'), { recursive: true });
  const made = dumpTo(fresh('source'));
  expect(made.result.status, made.shown).toBe(0);
  const out = /Backup written: (.+)/.exec(made.shown)?.[1] ?? '';
  sourceBackup = out;
}, 120_000);

describe('backup encryption', { timeout: 120_000 }, () => {
  const roundTrip = (data: Buffer) => { const encrypted = crypt('encrypt', data); expect(encrypted.result.status, encrypted.shown).toBe(0); return encrypted.result.stdout as Buffer; };

  it('returns exactly what went in, across several frames and for empty input', () => {
    for (const size of [0, 1, 1024 * 1024, 1024 * 1024 + 1, 3 * 1024 * 1024 + 17]) {
      const data = Buffer.alloc(size, 'secret-row\n');
      const encrypted = roundTrip(data);
      expect(encrypted.includes(Buffer.from('secret-row'))).toBe(false);
      const decrypted = crypt('decrypt', encrypted).result;
      expect([decrypted.status, Buffer.compare(decrypted.stdout, data)]).toEqual([0, 0]);
    }
  });

  it('gives different output each time and refuses a wrong passphrase', () => {
    const data = Buffer.from('same text');
    const [first, second] = [roundTrip(data), roundTrip(data)];
    expect(Buffer.compare(first, second)).not.toBe(0);
    const other = join(dir, 'other'); writeFileSync(other, 'another long test passphrase 99', { mode: 0o600 });
    const wrong = crypt('decrypt', first, { BACKUP_PASSPHRASE_FILE: other }).result;
    expect([wrong.status, wrong.stdout.length]).toEqual([1, 0]);
  });

  it('rejects a changed byte, a cut-off file, a removed or added frame and a changed header, printing nothing', () => {
    const encrypted = roundTrip(Buffer.alloc(2.5 * 1024 * 1024, 'x'));
    const flipped = Buffer.from(encrypted); flipped[flipped.length >> 1]! ^= 1;
    const frames: number[] = []; for (let i = 33; i < encrypted.length; i += 4 + encrypted.readUInt32BE(i) + 16) frames.push(i);
    const [, second, third] = frames as [number, number, number];
    const headerChanged = Buffer.from(encrypted); headerChanged[10]! ^= 1;
    const cases: Record<string, Buffer> = {
      flipped, 'cut mid-frame': encrypted.subarray(0, encrypted.length - 5), 'last frame removed': encrypted.subarray(0, third),
      'middle frame removed': Buffer.concat([encrypted.subarray(0, second), encrypted.subarray(third)]),
      'frame appended': Buffer.concat([encrypted, encrypted.subarray(second, third)]), 'header changed': headerChanged, 'not a backup': Buffer.from('hello'),
    };
    for (const [name, file] of Object.entries(cases)) {
      const result = crypt('decrypt', file).result;
      expect([name, result.status, result.stdout.length]).toEqual([name, 1, 0]);
    }
  });

  it('refuses a malicious scrypt exponent in the header before deriving any key', () => {
    const encrypted = roundTrip(Buffer.from('x'));
    for (const exponent of [0, 14, 19, 25, 255]) {
      const forged = Buffer.from(encrypted); forged[4] = exponent;
      const started = Date.now();
      const result = crypt('decrypt', forged).result;
      expect([exponent, result.status, result.stdout.length, text(result.stderr).includes('damaged')]).toEqual([exponent, 1, 0, true]);
      expect(Date.now() - started, `exponent ${exponent} was refused quickly`).toBeLessThan(5_000);
    }
  });

  it('refuses a passphrase file others can read, and weak passphrases', () => {
    const open = join(dir, 'open'); writeFileSync(open, PASSPHRASE, { mode: 0o644 }); chmodSync(open, 0o644);
    expect(text(crypt('encrypt', Buffer.from('x'), { BACKUP_PASSPHRASE_FILE: open }).result.stderr)).toContain('owner');
    const weak: Record<string, string> = {
      short: 'too short', 'one character': 'a'.repeat(30), 'one block repeated': 'abc'.repeat(8), digits: '12345678901234567890123', 'five in a row': 'abcdefghijkl-zzzzz-mnopqrst', 'project word': 'my commonplace backup key 99',
    };
    for (const [name, value] of Object.entries(weak)) {
      const file = join(dir, `weak-${name.replace(/ /g, '-')}`); writeFileSync(file, value, { mode: 0o600 });
      const result = crypt('encrypt', Buffer.from('x'), { BACKUP_PASSPHRASE_FILE: file }).result;
      expect([name, result.status, text(result.stderr).length > 0]).toEqual([name, 1, true]);
    }
  });
});

describe('dump', { timeout: 120_000 }, () => {
  it('reads accounts, counts and content from one exported snapshot, in order, and writes an owner-only, self-consistent file', () => {
    const out = fresh('good');
    const { result, calls, shown } = dumpTo(out);
    expect(result.status, shown).toBe(0);
    const order = (needle: string) => calls.findIndex((line) => line.startsWith(needle));
    const [open, snapshot, accounts, content, rollback] = ['psql-session-open', 'psql-snapshot', 'pg_dump#1', 'pg_dump#2', 'psql-session-rollback'].map(order) as [number, number, number, number, number];
    expect([open, snapshot, accounts, content, rollback].every((index) => index >= 0)).toBe(true);
    expect([open, snapshot, accounts, content, rollback]).toEqual([...[open, snapshot, accounts, content, rollback]].sort((a, b) => a - b));
    for (const line of [calls[accounts]!, calls[content]!]) { expect(line).toContain('--snapshot=00000003-0000001B-1'); expect(line).toContain('--no-password'); expect(line).toContain('sslmode=verify-full root=set'); }
    expect(calls[open]).toContain('-w');
    expect(calls[open]).toContain('VERBOSITY=sqlstate');
    const files = readdirSync(out).sort();
    expect(files).toHaveLength(2);
    const file = join(out, files.find((name) => name.endsWith('.enc'))!);
    expect([statSync(file).mode & 0o777, statSync(out).mode & 0o777]).toEqual([0o600, 0o700]);
    expect(readFileSync(file).includes(Buffer.from('auth.users'))).toBe(false);
    const sidecar = JSON.parse(readFileSync(`${file}.manifest.json`, 'utf8'));
    expect(sidecar.counts).toEqual(COUNTS);
    expect(shown).not.toContain('secret-pw');
    const checked = run(backup, ['verify', file]);
    expect(checked.shown).toContain('matches');
    expect(checked.shown).toContain('does not prove that it restores');
  });

  it('refuses a dump whose rows do not match the snapshot counts, leaving nothing behind', () => {
    const out = fresh('short');
    const { result, shown } = dumpTo(out, { FAKE_SHORT_EXCERPTS: '1' });
    expect(result.status).toBe(1);
    expect(shown).toContain('public.excerpts holds 2 rows but the manifest recorded 3');
    expect(readdirSync(out)).toEqual([]);
  });

  it('leaves nothing behind when the first dump works but the second fails, and prints no secret', () => {
    const out = fresh('second-fails');
    const { result, calls, shown } = dumpTo(out, { FAKE_DUMP_FAILS_ON: '2' });
    expect(result.status).toBe(1);
    expect(calls.filter((line) => line.startsWith('pg_dump#'))).toHaveLength(2);
    expect(readdirSync(out)).toEqual([]);
    expect(shown).toContain('permission denied');
    for (const secret of ['secret-totp-seed', 'secret-pw', 'postgresql://']) expect(shown).not.toContain(secret);
    expect(shown).toContain('withheld');
  });

  it('leaves nothing behind when the first dump fails', () => {
    const out = fresh('first-fails');
    const { result } = dumpTo(out, { FAKE_DUMP_FAILS_ON: '1' });
    expect([result.status, readdirSync(out)]).toEqual([1, []]);
  });

  it('refuses when no consistent snapshot can be opened, without printing what the tool said', () => {
    const out = fresh('no-snapshot');
    const { result, shown } = dumpTo(out, { FAKE_SNAPSHOT_FAILS: '1' });
    expect([result.status, readdirSync(out)]).toEqual([1, []]);
    for (const secret of ['secret-totp-seed', 'secret-pw', 'postgresql://']) expect(shown).not.toContain(secret);
    expect(shown).toContain('Could not open a consistent snapshot');
  });

  describe('TLS', () => {
    it('refuses sslmode=require, a missing or invalid CA file, and a fingerprint that does not match', () => {
      const out = fresh('tls');
      const cases: [string, Record<string, string | undefined>, string][] = [
        ['weaker mode', { BACKUP_DB_URL: SOURCE.replace('verify-full', 'require') }, 'does not verify the server'],
        ['mode none', { BACKUP_DB_URL: SOURCE.replace('verify-full', 'disable') }, 'does not verify the server'],
        ['no CA', { BACKUP_SSL_ROOT_CERT: undefined }, 'Set BACKUP_SSL_ROOT_CERT'],
        ['CA not a certificate', { BACKUP_SSL_ROOT_CERT: passphrase }, 'no PEM certificate'],
        ['pin mismatch', { BACKUP_SSL_ROOT_CERT_SHA256: 'aa'.repeat(32) }, 'matches BACKUP_SSL_ROOT_CERT_SHA256'],
      ];
      for (const [name, extra, message] of cases) {
        const { result, calls, shown } = dumpTo(out, extra);
        expect([name, result.status, calls.length, shown.includes(message)]).toEqual([name, 1, 0, true]);
      }
      expect(existsSync(out) ? readdirSync(out) : []).toEqual([]);
    });

    it('accepts a matching pinned fingerprint, and weaker TLS only when explicitly authorised', () => {
      const pin = new X509Certificate(readFileSync(ca, 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)![0]).fingerprint256;
      const pinned = dumpTo(fresh('pinned'), { BACKUP_SSL_ROOT_CERT_SHA256: pin });
      expect(pinned.result.status, pinned.shown).toBe(0);
      const weak = dumpTo(fresh('weak'), { BACKUP_DB_URL: SOURCE.replace('verify-full', 'require'), BACKUP_SSL_ROOT_CERT: undefined, BACKUP_ALLOW_WEAK_TLS: 'yes' });
      expect(weak.result.status, weak.shown).toBe(0);
      expect(weak.calls.find((line) => line.startsWith('pg_dump#1'))).toContain('sslmode=require root=none');
    });
  });

  describe('connection URL', () => {
    it('refuses the transaction pooler, wrong ports, unknown hosts, mismatched or missing references and extra parameters, before running any tool', () => {
      const cases: [string, string, string][] = [
        ['transaction pooler', SOURCE.replace(':5432', ':6543'), 'transaction pooler'],
        ['other port', SOURCE.replace(':5432', ':5433'), 'only port 5432'],
        ['another project', DRILL, 'not the authoritative'],
        ['production host with a drill user', `postgresql://postgres.drillprojectref0:pw@db.${AUTH_REF}.supabase.co:5432/postgres?sslmode=verify-full`, `host names project ${AUTH_REF} but the user names project drillprojectref0`],
        ['unrecognised host', `postgresql://postgres:pw@db.example.com:5432/postgres?sslmode=verify-full`, 'unrecognised host'],
        ['pooler without a reference', `postgresql://postgres:pw@${HOST}:5432/postgres?sslmode=verify-full`, 'postgres.<project ref>'],
        ['unencoded @ in the password', `postgresql://postgres.${AUTH_REF}:pa@ss@${HOST}:5432/postgres?sslmode=verify-full`, 'unencoded "@"'],
        ['extra parameter', `${SOURCE}&options=-c%20search_path%3Dx`, 'parameter "options"'],
        ['no password', `postgresql://postgres.${AUTH_REF}@${HOST}:5432/postgres?sslmode=verify-full`, 'no password'],
        ['bad percent-encoding', `postgresql://postgres.${AUTH_REF}:100%@${HOST}:5432/postgres?sslmode=verify-full`, 'percent-encod'],
      ];
      for (const [name, url, message] of cases) {
        const { result, calls, shown } = dumpTo(fresh('url'), { BACKUP_DB_URL: url });
        expect([name, result.status, calls.length, shown.includes(message)]).toEqual([name, 1, 0, true]);
      }
    });

    it('decodes a percent-encoded password, and reads a password from an owner-only file instead', () => {
      const encoded = dumpTo(fresh('encoded'), { BACKUP_DB_URL: SOURCE.replace('secret-pw', 'p%40ss%2Fw%23rd') });
      expect(encoded.result.status, encoded.shown).toBe(0);
      expect(encoded.calls.find((line) => line.startsWith('pg_dump#1'))).toContain('pw=p@ss/w#rd');
      const file = join(dir, 'db-password'); writeFileSync(file, 'file-pw/with@odd#chars\n', { mode: 0o600 });
      const bare = SOURCE.replace(':secret-pw', '');
      const fromFile = dumpTo(fresh('pwfile'), { BACKUP_DB_URL: bare, BACKUP_DB_PASSWORD_FILE: file });
      expect(fromFile.result.status, fromFile.shown).toBe(0);
      expect(fromFile.calls.find((line) => line.startsWith('pg_dump#1'))).toContain('pw=file-pw/with@odd#chars');
      chmodSync(file, 0o644);
      expect(text(dumpTo(fresh('pwopen'), { BACKUP_DB_URL: bare, BACKUP_DB_PASSWORD_FILE: file }).result.stderr)).toContain('anyone but its owner');
    });
  });

  describe('which project is authoritative', () => {
    it('refuses when the configuration is missing or names an unrecognised project, instead of guessing', () => {
      const emptyRoot = join(dir, `empty-root-${++sequence}`); mkdirSync(emptyRoot);
      for (const [name, extra] of [
        ['nothing configured', { PUBLIC_SUPABASE_URL: undefined }],
        ['custom domain', { PUBLIC_SUPABASE_URL: 'https://api.example.org' }],
        ['empty value', { PUBLIC_SUPABASE_URL: '' }],
      ] as const) {
        const { result, calls, shown } = dumpTo(fresh('unknown'), { COMMONPLACE_BACKUP_TEST_ROOT: emptyRoot, ...extra });
        expect([name, result.status, calls.length, shown.includes('cannot tell which project is the authoritative one')]).toEqual([name, 1, 0, true]);
      }
    });

    it('can be told explicitly, and also reads the linked project file', () => {
      const emptyRoot = join(dir, `explicit-root-${++sequence}`); mkdirSync(emptyRoot);
      const explicit = dumpTo(fresh('explicit'), { COMMONPLACE_BACKUP_TEST_ROOT: emptyRoot, PUBLIC_SUPABASE_URL: undefined, BACKUP_AUTHORITATIVE_REF: AUTH_REF });
      expect(explicit.result.status, explicit.shown).toBe(0);
      const linkedRoot = join(dir, `linked-root-${++sequence}`); mkdirSync(join(linkedRoot, 'supabase', '.temp'), { recursive: true });
      writeFileSync(join(linkedRoot, 'supabase', '.temp', 'linked-project.json'), JSON.stringify({ ref: AUTH_REF }));
      const linked = dumpTo(fresh('linked'), { COMMONPLACE_BACKUP_TEST_ROOT: linkedRoot, PUBLIC_SUPABASE_URL: undefined });
      expect(linked.result.status, linked.shown).toBe(0);
    });

    it('refuses test overrides outside test mode instead of silently honouring them', () => {
      const { result, calls, shown } = dumpTo(fresh('seams'), { COMMONPLACE_BACKUP_TEST_MODE: undefined });
      expect([result.status, calls.length]).toEqual([1, 0]);
      expect(shown).toContain('may only be set by the automated tests');
    });
  });

  describe('backup directory and file names', () => {
    it('refuses a directory inside the repository, a link that leads into it, and a new child below such a link, creating nothing there', () => {
      const inside = join(fakeRoot, 'inner');
      expect(text(dumpTo(join(inside, 'backups')).result.stderr)).toContain('outside the repository');
      const link = join(dir, `link-${++sequence}`); symlinkSync(inside, link);
      expect(text(dumpTo(link).result.stderr)).toContain('outside the repository');
      const child = dumpTo(join(link, 'newchild'));
      expect([child.result.status, text(child.result.stderr).includes('outside the repository')]).toEqual([1, true]);
      expect(readdirSync(inside)).toEqual([]);
    });

    it('leaves the permissions of an existing directory alone', () => {
      for (const mode of [0o750, 0o755]) {
        const existing = fresh('existing'); mkdirSync(existing); chmodSync(existing, mode);
        const { result, shown } = dumpTo(existing);
        expect(result.status, shown).toBe(0);
        expect(statSync(existing).mode & 0o777).toBe(mode);
        expect(encFiles(existing)).toHaveLength(1);
      }
    });

    it('never overwrites an existing backup, and gives two dumps different names', () => {
      const out = fresh('collide'); mkdirSync(out, { mode: 0o700 });
      writeFileSync(join(out, 'fixed.sql.enc'), 'ORIGINAL');
      const clash = dumpTo(out, { COMMONPLACE_BACKUP_TEST_NAME: 'fixed' });
      expect([clash.result.status, clash.calls.length]).toEqual([1, 0]);
      expect(clash.shown).toContain('already exists');
      expect([readFileSync(join(out, 'fixed.sql.enc'), 'utf8'), readdirSync(out)]).toEqual(['ORIGINAL', ['fixed.sql.enc']]);
      expect(dumpTo(out).result.status).toBe(0);
      expect(dumpTo(out).result.status).toBe(0);
      expect(encFiles(out)).toHaveLength(3);
    });
  });
});

describe('verify', { timeout: 120_000 }, () => {
  it('refuses a manifest copy that does not match the file', () => {
    const out = fresh('sidecar'); expect(dumpTo(out).result.status).toBe(0);
    const file = join(out, encFiles(out)[0]!);
    const sidecar = JSON.parse(readFileSync(`${file}.manifest.json`, 'utf8')); sidecar.counts.excerpts = 99;
    writeFileSync(`${file}.manifest.json`, JSON.stringify(sidecar));
    expect(text(run(backup, ['verify', file]).result.stderr)).toContain('does not match the file');
  });
});

describe('restore', { timeout: 180_000 }, () => {
  const attempt = (extra: Record<string, string | undefined> = {}, args: string[] = ['--confirm'], file = sourceBackup, ref = 'drillprojectref0') =>
    run(backup, ['restore', file, '--target-ref', ref, ...args], { BACKUP_RESTORE_URL: DRILL, ...extra });
  const plaintextOf = () => text(crypt('decrypt', readFileSync(sourceBackup)).result.stdout);
  const encrypted = (name: string, plain: string) => { const file = join(dir, `${name}-${++sequence}.sql.enc`); writeFileSync(file, crypt('encrypt', Buffer.from(plain)).result.stdout); return file; };

  it('refuses the authoritative project, a mismatched reference, a missing confirmation, a mixed-up URL and the transaction pooler before running any tool', () => {
    const cases: [string, ReturnType<typeof attempt>, string][] = [
      ['authoritative project', attempt({ BACKUP_RESTORE_URL: `postgresql://postgres.${AUTH_REF}:pw@${HOST}:5432/postgres?sslmode=verify-full` }, ['--confirm'], sourceBackup, AUTH_REF), 'authoritative'],
      ['authoritative project by explicit reference', attempt({ PUBLIC_SUPABASE_URL: 'https://api.example.org', BACKUP_AUTHORITATIVE_REF: 'drillprojectref0' }), 'authoritative'],
      ['reference mismatch', attempt({}, ['--confirm'], sourceBackup, 'someotherref0'), 'does not match'],
      ['no confirmation', attempt({}, []), '--confirm'],
      ['production host with a drill user', attempt({ BACKUP_RESTORE_URL: `postgresql://postgres.drillprojectref0:pw@db.${AUTH_REF}.supabase.co:5432/postgres?sslmode=verify-full` }), 'but the user names'],
      ['transaction pooler', attempt({ BACKUP_RESTORE_URL: DRILL.replace(':5432', ':6543') }), 'transaction pooler'],
      ['weaker TLS', attempt({ BACKUP_RESTORE_URL: DRILL.replace('verify-full', 'require') }), 'does not verify the server'],
    ];
    for (const [name, outcome, message] of cases) expect([name, outcome.result.status, outcome.calls.length, outcome.shown.includes(message)]).toEqual([name, 1, 0, true]);
  });

  it('fails closed when it cannot tell which project is authoritative', () => {
    const emptyRoot = join(dir, `restore-empty-${++sequence}`); mkdirSync(emptyRoot);
    const { result, calls, shown } = attempt({ COMMONPLACE_BACKUP_TEST_ROOT: emptyRoot, PUBLIC_SUPABASE_URL: undefined });
    expect([result.status, calls.length, shown.includes('cannot tell which project is the authoritative one')]).toEqual([1, 0, true]);
  });

  it('validates the whole backup before connecting: an authentic but incomplete or tampered-with-content backup never reaches the database', () => {
    const good = plaintextOf();
    const lines = good.split('\n');
    const withoutLine = (needle: string) => { const at = lines.findIndex((line) => line.startsWith(needle)); return [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n'); };
    const lastComplete = good.lastIndexOf('-- PostgreSQL database dump complete');
    const cases: Record<string, string> = {
      'second dump cut off': good.slice(0, lastComplete),
      'a row missing': withoutLine('row-0-secret-hash'),
      'no manifest line': lines.slice(1).join('\n'),
      'structure missing': good.replace('CREATE TABLE private.schema_migrations', 'CREATE TABLE private.other'),
      'sessions included': good.replace('-- PostgreSQL database dump complete\n', 'COPY public.admin_sessions (id) FROM stdin;\nsession-row\n\\.\n-- PostgreSQL database dump complete\n'),
      'account data missing': good.replace(/COPY auth\.mfa_factors[\s\S]*?\\\.\n/, ''),
    };
    for (const [name, plain] of Object.entries(cases)) {
      const outcome = attempt({}, ['--confirm'], encrypted('incomplete', plain));
      expect([name, outcome.result.status, outcome.calls.length]).toEqual([name, 1, 0]);
    }
    const damaged = Buffer.from(readFileSync(sourceBackup)); damaged[damaged.length - 40]! ^= 1;
    const file = join(dir, `damaged-${++sequence}.enc`); writeFileSync(file, damaged);
    expect([attempt({}, ['--confirm'], file).calls.length, attempt({}, ['--confirm'], file).result.status]).toEqual([0, 1]);
  });

  it('refuses a target that is not empty, holds accounts, is older than the source or has different auth tables', () => {
    const different = { ...AUTH_COLUMNS, users: [...AUTH_COLUMNS.users, 'new_required:text:NEVER'] };
    const cases: [string, Record<string, string>, string][] = [
      ['tables present', { FAKE_TARGET_OBJECTS: '3' }, 'already holds tables'],
      ['accounts present', { FAKE_TARGET_ACCOUNTS: '2' }, 'already has accounts'],
      ['older server', { FAKE_TARGET_VERSION: '15.8' }, 'older than the backup'],
      ['different auth tables', { FAKE_TARGET_AUTH: JSON.stringify(different) }, 'auth tables differ'],
    ];
    for (const [name, extra, message] of cases) {
      const { result, calls, shown } = attempt(extra);
      expect([name, result.status, shown.includes(message), calls.some((line) => line.startsWith('psql-restore'))]).toEqual([name, 1, true, false]);
    }
    const accepted = attempt({ FAKE_TARGET_AUTH: JSON.stringify(different) }, ['--confirm', '--accept-auth-schema-difference']);
    expect(accepted.result.status, accepted.shown).toBe(0);
  });

  it('shows no row, hash or MFA secret when psql fails, only the error code', () => {
    const { result, calls, shown } = attempt({ FAKE_RESTORE_FAILS: '1' });
    expect(result.status).toBe(1);
    for (const secret of ['secret-totp-seed', '$2a$10$abc', 'secret-hash', 'Key (id)', 'DETAIL', 'CONTEXT', 'drill-pw']) expect(shown).not.toContain(secret);
    expect(shown).toContain('23505');
    expect(shown).toContain('exited with status 3');
    expect(shown).toContain('withheld');
    const restoreCall = calls.find((line) => line.startsWith('psql-restore'))!;
    for (const flag of ['--single-transaction', 'VERBOSITY=sqlstate', 'SHOW_CONTEXT=never', 'ON_ERROR_STOP=1', ' -w ', 'session_replication_role = replica']) expect(restoreCall).toContain(flag);
  });

  it('describes a failure to start psql differently from a failed restore, and does not claim a rollback it cannot know', () => {
    const missing = attempt({ COMMONPLACE_BACKUP_TEST_PSQL: join(dir, 'does-not-exist') });
    expect([missing.result.status, missing.shown.includes('could not be started')]).toEqual([1, true]);
    expect(attempt({ FAKE_RESTORE_FAILS: '1' }).shown).not.toMatch(/rolled back and nothing was kept/);
  });

  it('restores accounts before content in one transaction, then compares every table count with the manifest', () => {
    const good = attempt();
    expect(good.result.status, good.shown).toBe(0);
    const sent = readFileSync(join(dir, `restore-input-${sequence}`), 'utf8');
    // The target is prepared first, then the backup follows unchanged apart from the one omitted statement.
    expect(sent.indexOf('alter default privileges')).toBeLessThan(sent.indexOf('-- COMMONPLACE-MANIFEST '));
    expect(sent.indexOf('COPY auth.users')).toBeLessThan(sent.indexOf('CREATE TABLE public.excerpts'));
    expect(good.shown).toContain('every table count matches the manifest');
    expect(good.shown).toContain('not yet a verified recovery');
    const bad = attempt({ FAKE_POST_COUNTS: JSON.stringify({ ...COUNTS, excerpts: 2 }) });
    expect(bad.result.status).toBe(1);
    expect(bad.shown).toContain('committed, but these tables differ');
    expect(bad.shown).toContain('public.excerpts (2 instead of 3)');
  });

  it('refuses a missing or repeated CREATE SCHEMA public, or a table without data, before running any tool', () => {
    const good = plaintextOf();
    for (const [name, plain, message] of [
      ['missing', good.replace('CREATE SCHEMA public;\n', ''), 'holds 0'],
      ['repeated', good.replace('CREATE SCHEMA public;\n', 'CREATE SCHEMA public;\nCREATE SCHEMA public;\n'), 'holds 2'],
      ['table without a data section', good.replace('CREATE SCHEMA public;\n', 'CREATE SCHEMA public;\nCREATE TABLE public.recycled_links (id uuid);\n'), 'no data section, so no row count, for public.recycled_links'],
    ] as const) {
      const outcome = attempt({}, ['--confirm'], encrypted('guard', plain));
      expect([name, outcome.result.status, outcome.calls.length, outcome.shown.includes(message)]).toEqual([name, 1, 0, true]);
    }
  });

  it('leaves verify as it was: it still accepts what only restore refuses', () => {
    const file = encrypted('verify-unchanged', plaintextOf().replace('CREATE SCHEMA public;\n', ''));
    expect(run(backup, ['verify', file]).result.status).toBe(0);
  });

  it('refuses a contaminated target, or one it could not check, without sending anything', () => {
    for (const [key, message] of [
      ['private_schema', 'a schema "private" already exists'], ['public_routines', 'functions or procedures'], ['public_types', 'already holds types'],
      ['public_other', 'other objects'], ['misplaced_extensions', 'outside the "extensions" schema'], ['global_default_privileges', 'global default privileges'], ['missing_roles', 'do not all exist'], ['unsafe_api_roles', 'must not have'],
    ] as const) {
      for (const [value, expected] of [[1, message], [null, `no answer to the check "${key}"`]] as const) {
        const { result, calls, shown } = attempt({ FAKE_TARGET_EXTRA: JSON.stringify({ [key]: value }) });
        expect([key, result.status, shown.includes(expected), calls.some((line) => line.startsWith('psql-restore'))]).toEqual([key, 1, true, false]);
      }
    }
  });

  it('never reports success when a check inside the transaction fails, or when the checks did not report', () => {
    for (const [code, message] of [['CPR01', 'number of rows'], ['CPR02', 'Privileges'], ['CPR03', 'Row-level security'], ['CPR04', 'not empty enough'], ['CPR05', 'default privileges'], ['CPR06', 'Default privileges differ'], ['CPR07', 'function, trigger, index or constraint']] as const) {
      const { result, shown } = attempt({ FAKE_CHECK_FAILS: code });
      expect([code, result.status, shown.includes(message), shown.includes(code), shown.includes('Restored,')]).toEqual([code, 1, true, true, false]);
    }
    const silent = attempt({ FAKE_NO_MARKER: '1' });
    expect([silent.result.status, silent.shown.includes('unverified'), silent.shown.includes('Restored,')]).toEqual([1, true, false]);
  });

  it('sends preparation, backup and checks to the one transaction, in that order, checking every table', () => {
    const good = attempt();
    expect(good.result.status, good.shown).toBe(0);
    const sent = readFileSync(join(dir, `restore-input-${sequence}`), 'utf8');
    const order = ['commonplace_restore_probe', '-- COMMONPLACE-MANIFEST ', 'savepoint commonplace_privileges;', 'CP_RESTORE_VALIDATED_'].map((part) => sent.indexOf(part));
    expect(order.every((position, index) => position >= 0 && (index === 0 || position > order[index - 1]!))).toBe(true);
    expect(sent).not.toMatch(/^CREATE SCHEMA public;$/m);
    expect(sent).toContain('from private.schema_migrations) <> 2');
    expect(sent).toContain('from public.excerpts) <> 3');
    expect(good.shown).toContain(`all ${TABLES.length + 4} tables`);
  });
});

const pids = (calls: string[]) => calls.flatMap((line) => { const match = /pid=(\d+)/.exec(line); return match ? [Number(match[1])] : []; });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pgDumpCalls = (calls: string[]) => calls.filter((line) => line.startsWith('pg_dump#'));

describe('snapshot output', { timeout: 180_000 }, () => {
  it('reads values that psql prints over several lines, with nested objects, arrays, blank lines and CRLF', () => {
    for (const [name, extra] of [
      ['one line', {}], ['pretty printed', { FAKE_MULTILINE: 'pretty' }], ['json_agg style separators', { FAKE_MULTILINE: 'agg' }],
      ['pretty printed with CRLF', { FAKE_MULTILINE: 'pretty', FAKE_CRLF: '1' }],
    ] as const) {
      const out = fresh('multiline');
      const { result, shown } = dumpTo(out, extra);
      expect([name, result.status, shown.slice(0, 200)]).toEqual([name, 0, shown.slice(0, 200)]);
      const file = join(out, encFiles(out)[0]!);
      const sidecar = JSON.parse(readFileSync(`${file}.manifest.json`, 'utf8'));
      expect([name, sidecar.counts, sidecar.auth_columns, sidecar.server_version]).toEqual([name, COUNTS, AUTH_COLUMNS, '17.6']);
    }
  });

  it('fails closed on malformed, truncated or implausible output, before any dump runs or any file exists', () => {
    for (const [mode, expected] of [
      ['snapshot', 'usable snapshot'], ['counts-cut', 'unreadable row counts'], ['counts-text', 'unreadable row counts'], ['counts-missing', 'unreadable row counts'],
      ['counts-string', 'unreadable row counts'], ['counts-negative', 'unreadable row counts'], ['source-cut', 'unreadable source information'], ['source-no-version', 'unreadable source information'],
    ] as const) {
      const out = fresh('malformed');
      const { result, calls, shown } = dumpTo(out, { FAKE_MALFORMED: mode });
      expect([mode, result.status, pgDumpCalls(calls).length, readdirSync(out), shown.includes(expected), shown.includes('nothing was written')]).toEqual([mode, 1, 0, [], true, true]);
      expect(pids(calls).every((pid) => !alive(pid))).toBe(true);
    }
  });

  it('refuses when the counts cannot be read for lack of permission, without running a dump', () => {
    const out = fresh('denied');
    const { result, calls, shown } = dumpTo(out, { FAKE_COUNTS_DENIED: '1' });
    expect([result.status, pgDumpCalls(calls).length, readdirSync(out), shown.includes('42501')]).toEqual([1, 0, [], true]);
  });
});

describe('auth table metadata', { timeout: 180_000 }, () => {
  const without = (table: string) => Object.fromEntries(Object.entries(AUTH_COLUMNS).filter(([name]) => name !== table));
  const cases: [string, unknown, string][] = [
    ['nothing visible (no permission)', {}, 'not visible'],
    ['a table missing', without('mfa_factors'), 'auth.mfa_factors are not visible'],
    ['a table with no columns', { ...AUTH_COLUMNS, identities: [] }, 'auth.identities are not visible'],
    ['a required column missing', { ...AUTH_COLUMNS, users: ['email:text:NEVER', 'id:uuid:NEVER'] }, 'lacks expected columns (encrypted_password)'],
    ['not an object', [], 'missing or unreadable'],
  ];

  it('refuses to dump from a source whose auth tables are not fully visible, before running pg_dump', () => {
    for (const [name, columns, message] of cases) {
      const out = fresh('auth-source');
      const { result, calls, shown } = dumpTo(out, { FAKE_AUTH: JSON.stringify(columns) });
      expect([name, result.status, pgDumpCalls(calls).length, readdirSync(out), shown.includes(message)]).toEqual([name, 1, 0, [], true]);
    }
  });

  it('refuses a restore target whose auth tables are not fully visible, even with --accept-auth-schema-difference', () => {
    for (const [name, columns, message] of cases) {
      for (const args of [['--confirm'], ['--confirm', '--accept-auth-schema-difference']]) {
        const { result, calls, shown } = run(backup, ['restore', sourceBackup, '--target-ref', 'drillprojectref0', ...args], { BACKUP_RESTORE_URL: DRILL, FAKE_TARGET_AUTH: JSON.stringify(columns) });
        expect([name, args.length, result.status, calls.some((line) => line.startsWith('psql-restore')), shown.includes(message)]).toEqual([name, args.length, 1, false, true]);
      }
    }
  });

  it('refuses a backup whose manifest carries empty or partial auth metadata, for verify and restore, before any connection', () => {
    const plain = text(crypt('decrypt', readFileSync(sourceBackup)).result.stdout);
    const [first, ...rest] = plain.split('\n');
    const manifest = JSON.parse(first!.slice('-- COMMONPLACE-MANIFEST '.length));
    for (const [name, columns] of [['empty', {}], ['partial', without('identities')]] as const) {
      const forged = ['-- COMMONPLACE-MANIFEST ' + JSON.stringify({ ...manifest, auth_columns: columns }), ...rest].join('\n');
      const file = join(dir, `forged-${++sequence}.sql.enc`); writeFileSync(file, crypt('encrypt', Buffer.from(forged)).result.stdout);
      const restored = run(backup, ['restore', file, '--target-ref', 'drillprojectref0', '--confirm'], { BACKUP_RESTORE_URL: DRILL });
      expect([name, restored.result.status, restored.calls.length, restored.shown.includes('The backup manifest')]).toEqual([name, 1, 0, true]);
      expect([name, run(backup, ['verify', file]).result.status]).toEqual([name, 1]);
    }
  });
});

describe('time limits', { timeout: 180_000 }, () => {
  it('rejects nonsensical limits before running anything', () => {
    for (const [variable, value] of [['BACKUP_SNAPSHOT_TIMEOUT_SECONDS', 'abc'], ['BACKUP_SNAPSHOT_TIMEOUT_SECONDS', '0'], ['BACKUP_SNAPSHOT_TIMEOUT_SECONDS', '-5'], ['BACKUP_SNAPSHOT_TIMEOUT_SECONDS', '601'], ['BACKUP_DUMP_TIMEOUT_SECONDS', '99999']] as const) {
      const { result, calls, shown } = dumpTo(fresh('limit'), { [variable]: value });
      expect([variable, value, result.status, calls.length, shown.includes(`${variable} must be a number of seconds`)]).toEqual([variable, value, 1, 0, true]);
    }
  });

  it('ends a snapshot session that never becomes ready, runs no dump and leaves nothing behind', () => {
    const out = fresh('slow-snapshot');
    const started = Date.now();
    const { result, calls, shown } = dumpTo(out, { FAKE_SNAPSHOT_HANGS: '1', BACKUP_SNAPSHOT_TIMEOUT_SECONDS: '1' });
    expect([result.status, pgDumpCalls(calls).length, readdirSync(out), shown.includes('within 1 seconds'), shown.includes('nothing was written')]).toEqual([1, 0, [], true, true]);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(pids(calls).length).toBeGreaterThan(0);
    expect(pids(calls).every((pid) => !alive(pid))).toBe(true);
  });

  it('ends every child, aborts the snapshot and publishes nothing when a dump hangs past the overall limit', () => {
    for (const hangOn of ['1', '2']) {
      const out = fresh(`slow-dump-${hangOn}`);
      const { result, calls, shown } = dumpTo(out, { FAKE_DUMP_HANGS_ON: hangOn, BACKUP_DUMP_TIMEOUT_SECONDS: '5' });
      expect([hangOn, result.status, shown.includes('exceeded BACKUP_DUMP_TIMEOUT_SECONDS'), shown.includes('nothing was published')]).toEqual([hangOn, 1, true, true]);
      expect([hangOn, readdirSync(out)]).toEqual([hangOn, []]);
      expect(calls.some((line) => line.startsWith('psql-session-rollback'))).toBe(false);
      expect(calls.some((line) => line.startsWith('psql-session-open'))).toBe(true);
      expect([hangOn, pids(calls).every((pid) => !alive(pid))]).toEqual([hangOn, true]);
    }
  });
});

describe('authoritative project sources', { timeout: 180_000 }, () => {
  const DRILL_URL = 'https://drillprojectref0.supabase.co';
  const rootWith = (files: Record<string, string>) => {
    const root = join(dir, `sources-${++sequence}`); mkdirSync(join(root, 'supabase', '.temp'), { recursive: true });
    for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
    return root;
  };
  const linked = (ref: string) => ({ 'supabase/.temp/linked-project.json': JSON.stringify({ ref }) });

  it('refuses a drill URL left in the environment while the linked-project file names production, for a dump and for a restore', () => {
    const root = rootWith(linked(AUTH_REF));
    const dumped = dumpTo(fresh('conflict'), { COMMONPLACE_BACKUP_TEST_ROOT: root, PUBLIC_SUPABASE_URL: DRILL_URL });
    expect([dumped.result.status, dumped.calls.length, dumped.shown.includes('disagree')]).toEqual([1, 0, true]);
    expect(dumped.shown).toContain(AUTH_REF);
    expect(dumped.shown).toContain('drillprojectref0');
    const restored = run(backup, ['restore', sourceBackup, '--target-ref', 'drillprojectref0', '--confirm'], { BACKUP_RESTORE_URL: DRILL, COMMONPLACE_BACKUP_TEST_ROOT: root, PUBLIC_SUPABASE_URL: DRILL_URL });
    expect([restored.result.status, restored.calls.length, restored.shown.includes('disagree')]).toEqual([1, 0, true]);
  });

  it('refuses disagreement between the environment and .env, and an unreadable linked-project file', () => {
    const envRoot = rootWith({ '.env': `PUBLIC_SUPABASE_URL=https://${AUTH_REF}.supabase.co\n` });
    const conflict = dumpTo(fresh('env-conflict'), { COMMONPLACE_BACKUP_TEST_ROOT: envRoot, PUBLIC_SUPABASE_URL: DRILL_URL });
    expect([conflict.result.status, conflict.calls.length, conflict.shown.includes('disagree')]).toEqual([1, 0, true]);
    for (const [name, content] of [['not json', 'nope'], ['no reference', '{}'], ['bad reference', JSON.stringify({ ref: 'X Y' })]] as const) {
      const root = rootWith({ 'supabase/.temp/linked-project.json': content });
      const outcome = dumpTo(fresh('bad-linked'), { COMMONPLACE_BACKUP_TEST_ROOT: root, PUBLIC_SUPABASE_URL: `https://${AUTH_REF}.supabase.co` });
      expect([name, outcome.result.status, outcome.calls.length, outcome.shown.includes('readable project reference')]).toEqual([name, 1, 0, true]);
    }
  });

  it('combines sources that agree, and lets BACKUP_AUTHORITATIVE_REF only add protection', () => {
    const agreeing = dumpTo(fresh('agree'), { COMMONPLACE_BACKUP_TEST_ROOT: rootWith({ ...linked(AUTH_REF), '.env': `PUBLIC_SUPABASE_URL="https://${AUTH_REF}.supabase.co"\n` }) });
    expect(agreeing.result.status, agreeing.shown).toBe(0);
    const fromDotEnv = dumpTo(fresh('dotenv'), { COMMONPLACE_BACKUP_TEST_ROOT: rootWith({ '.env': `PUBLIC_SUPABASE_URL=https://${AUTH_REF}.supabase.co\n` }), PUBLIC_SUPABASE_URL: undefined });
    expect(fromDotEnv.result.status, fromDotEnv.shown).toBe(0);
    const protectedDrill = run(backup, ['restore', sourceBackup, '--target-ref', 'drillprojectref0', '--confirm'], { BACKUP_RESTORE_URL: DRILL, COMMONPLACE_BACKUP_TEST_ROOT: rootWith(linked(AUTH_REF)), PUBLIC_SUPABASE_URL: `https://${AUTH_REF}.supabase.co`, BACKUP_AUTHORITATIVE_REF: 'drillprojectref0' });
    expect([protectedDrill.result.status, protectedDrill.calls.length, protectedDrill.shown.includes('authoritative')]).toEqual([1, 0, true]);
  });
});
