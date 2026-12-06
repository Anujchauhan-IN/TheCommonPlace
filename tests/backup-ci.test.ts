/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- the scripts are untyped .mjs files and Buffer resolves loosely here */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { encrypt } from '../scripts/backup-crypto.mjs';
import { MAX_DELETIONS, planRetention, remoteNames, sanitizeRcloneOutput } from '../scripts/backup-ci.mjs';

// The upload and retention step of the weekly workflow, driven as a child process against a stand-in `rclone` whose "Google Drive"
// is a local folder. Nothing here touches a network, a database or a real Drive. It proves the script's ordering and refusals; it does
// not prove that Google Drive authentication works, which only a real run of the workflow shows.
vi.setConfig({ testTimeout: 90_000 }); // each publish decrypts the backup three times (scrypt)
const script = join(process.cwd(), 'scripts/backup-ci.mjs');
const PASSPHRASE = 'a long test-only passphrase 4711';
const REMOTE = 'gdrive:TheCommonplace-Backups';
const COUNTED = ['authors', 'books', 'book_authors', 'editions', 'topics', 'excerpts', 'excerpt_topics', 'excerpt_working_drafts', 'content_revisions', 'homepage_sections', 'homepage_selections', 'site_settings', 'navigation_items', 'pages', 'redirects', 'submissions', 'content_reports', 'admin_users', 'admin_activity'];
const AUTH = { auth_users: 'auth.users', auth_identities: 'auth.identities', auth_mfa_factors: 'auth.mfa_factors' };
const AUTH_COLUMNS = {
  users: ['email:character varying:NEVER', 'encrypted_password:character varying:NEVER', 'id:uuid:NEVER'],
  identities: ['id:uuid:NEVER', 'identity_data:jsonb:NEVER', 'provider:text:NEVER', 'user_id:uuid:NEVER'],
  mfa_factors: ['factor_type:USER-DEFINED:NEVER', 'id:uuid:NEVER', 'secret:text:NEVER', 'user_id:uuid:NEVER'],
};

const FAKE_RCLONE = `
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
const args = process.argv.slice(2);
const [command, ...rest] = args;
const positional = rest.filter((item, index) => !item.startsWith('--') && !(index > 0 && ['--retries', '--low-level-retries', '--timeout', '--contimeout'].includes(rest[index - 1])));
const flag = (name) => rest.includes(name);
appendFileSync(process.env.FAKE_LOG, [command, ...positional].join(' ') + '\\n');
const count = Number(process.env['FAKE_N_' + command] ?? 0) + 1; process.env['FAKE_N_' + command] = String(count);
const path = (spec) => { const [name, folder] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)]; return name === 'gdrive' ? join(process.env.FAKE_DRIVE, folder) : spec; };
const isRemote = (spec) => spec.startsWith('gdrive:');
const die = (message, code = 1) => { process.stderr.write(message + '\\n'); process.exit(code); };
if (process.env.FAKE_AUTH_FAILS) die('2026/12/07 03:23:01 CRITICAL: Failed to create file system for "gdrive:": couldn\\'t login: oauth2: token ya29.SECRETTOKEN expired {"refresh_token":"1//0gSECRETREFRESH"} https://oauth2.googleapis.com/token?x=1', 1);
if (command === 'lsjson') {
  const folder = path(positional[0]);
  if (!existsSync(folder)) die('2026/12/07 ERROR : error listing: directory not found', 3);
  process.stdout.write(JSON.stringify(readdirSync(folder).map((Name) => ({ Name, Size: statSync(join(folder, Name)).size, IsDir: false }))));
} else if (command === 'copyto' || command === 'moveto') {
  const [from, to] = positional.map(path);
  const upload = isRemote(positional[1]);
  if (process.env['FAKE_FAIL_' + command + '_' + (upload ? 'up' : 'down')]) die('2026/12/07 ERROR : ' + command + ': quota exceeded', 1);
  if (!existsSync(from)) die('2026/12/07 ERROR : source not found', 3);
  if (flag('--immutable') && existsSync(to)) die('2026/12/07 ERROR : immutable file modified', 9);
  mkdirSync(dirname(to), { recursive: true });
  if (command === 'moveto') renameSync(from, to);
  else if (upload && process.env.FAKE_CORRUPT_UPLOAD && to.endsWith('.partial')) writeFileSync(to, Buffer.concat([readFileSync(from), Buffer.from('x')]));
  else copyFileSync(from, to);
} else if (command === 'deletefile') {
  if (process.env.FAKE_FAIL_DELETE) die('2026/12/07 ERROR : delete: rate limit exceeded', 1);
  unlinkSync(path(positional[0]));
} else die('unknown command ' + command, 2);
`;

let dir = ''; let sequence = 0; let passphraseFile = ''; let rcloneBin = ''; let rcloneConf = '';
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const fresh = (name: string) => { const path = join(dir, `${name}-${++sequence}`); mkdirSync(path, { recursive: true }); return path; };

async function makeBackup(out: string, stamp: string, hex = 'abcdef01', counts: Record<string, number> = {}) {
  const base = `commonplace-${stamp}-${hex}`;
  const tables = { ...Object.fromEntries(COUNTED.map((name) => [`public.${name}`, name === 'excerpts' ? 3 : 1])), ...Object.fromEntries(Object.values(AUTH).map((name) => [name, 1])) };
  const manifestCounts = { ...Object.fromEntries(COUNTED.map((name) => [name, name === 'excerpts' ? 3 : 1])), ...Object.fromEntries(Object.keys(AUTH).map((name) => [name, 1])), ...counts };
  const manifest = { format: 'commonplace-backup', version: 1, created: '2026-12-07T03:23:00.000Z', server_version: '17.12', counts: manifestCounts, auth_columns: AUTH_COLUMNS };
  let text = `-- COMMONPLACE-MANIFEST ${JSON.stringify(manifest)}\n`;
  for (const [table, rows] of Object.entries(tables)) text += `COPY ${table} (id) FROM stdin;\n${Array.from({ length: rows }, (_, i) => `row-${i}`).join('\n')}\n\\.\n`;
  text += 'CREATE TABLE public.excerpts (id uuid);\nCREATE TABLE private.schema_migrations (v text);\n-- PostgreSQL database dump complete\n-- PostgreSQL database dump complete\n';
  const chunks: Buffer[] = [];
  function* source() { yield Buffer.from(text); }
  for await (const chunk of encrypt(source(), PASSPHRASE)) chunks.push(Buffer.from(chunk as Uint8Array));
  const file = join(out, `${base}.sql.enc`);
  const encrypted = Buffer.concat(chunks);
  writeFileSync(file, encrypted);
  writeFileSync(`${file}.manifest.json`, `${JSON.stringify({ ...manifest, plaintext_bytes: text.length, encrypted_sha256: sha(encrypted) })}\n`);
  return { file, name: `${base}.sql.enc`, bytes: encrypted };
}

/** Puts an automated backup (file and manifest copy) into the fake Drive folder without going through the script. */
const seed = (drive: string, name: string, manifest = true) => {
  mkdirSync(join(drive, 'TheCommonplace-Backups'), { recursive: true });
  writeFileSync(join(drive, 'TheCommonplace-Backups', `weekly-${name}`), `older ${name}`);
  if (manifest) writeFileSync(join(drive, 'TheCommonplace-Backups', `weekly-${name}.manifest.json`), '{}');
};
const folder = (drive: string) => { const path = join(drive, 'TheCommonplace-Backups'); return existsSync(path) ? readdirSync(path).sort() : null; };

function publish(file: string, drive: string, extra: Record<string, string | undefined> = {}) {
  const log = join(drive, '..', `${sequence}-${Math.random().toString(16).slice(2)}.log`);
  writeFileSync(log, '');
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH, HOME: dir, TMPDIR: dir,
    COMMONPLACE_BACKUP_TEST_MODE: '1', COMMONPLACE_BACKUP_TEST_RCLONE: rcloneBin,
    RCLONE_CONFIG: rcloneConf, BACKUP_PASSPHRASE_FILE: passphraseFile, BACKUP_REMOTE: REMOTE,
    FAKE_DRIVE: drive, FAKE_LOG: log, ...extra,
  };
  const result = spawnSync(process.execPath, [script, 'publish', file], { env, encoding: 'utf8' });
  const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { status: result.status, out: `${result.stdout}${result.stderr}`, calls };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'backup-ci-test-'));
  passphraseFile = join(dir, 'passphrase'); writeFileSync(passphraseFile, PASSPHRASE, { mode: 0o600 }); chmodSync(passphraseFile, 0o600);
  rcloneConf = join(dir, 'rclone.conf'); writeFileSync(rcloneConf, '[gdrive]\ntype = drive\n', { mode: 0o600 }); chmodSync(rcloneConf, 0o600);
  rcloneBin = join(dir, 'fake-rclone'); writeFileSync(rcloneBin, `#!${process.execPath}\n${FAKE_RCLONE}`, { mode: 0o700 });
  // The fake is an ES module script; give it a package scope that says so.
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
});

const OLD = ['20261101T032300Z-00000001', '20261108T032300Z-00000002', '20261115T032300Z-00000003', '20261122T032300Z-00000004'].map((id) => `commonplace-${id}.sql.enc`) as [string, string, string, string];
const NEW_STAMP = '20261129T032300Z';

describe('publish: success path', () => {
  it('uploads, verifies the downloaded copy, then keeps the two newest and removes older automated backups only', async () => {
    const out = fresh('local'); const drive = fresh('drive');
    for (const name of OLD) seed(drive, name);
    writeFileSync(join(drive, 'TheCommonplace-Backups', 'commonplace-manual-by-hand.sql.enc'), 'mine');
    writeFileSync(join(drive, 'TheCommonplace-Backups', 'notes.txt'), 'mine too');
    const made = await makeBackup(out, NEW_STAMP);
    const result = publish(made.file, drive);
    expect(result.out).toContain('Uploaded and verified');
    expect(result.status).toBe(0);
    const names = folder(drive)!;
    expect(names).toEqual([
      'commonplace-manual-by-hand.sql.enc', 'notes.txt',
      `weekly-${OLD[3]}`, `weekly-${OLD[3]}.manifest.json`,
      `weekly-commonplace-${NEW_STAMP}-abcdef01.sql.enc`, `weekly-commonplace-${NEW_STAMP}-abcdef01.sql.enc.manifest.json`,
    ].sort());
    expect(readFileSync(join(drive, 'TheCommonplace-Backups', `weekly-${made.name}`))).toEqual(made.bytes);
    // Order: list, upload, download, rename, manifest, list, and only then deletes.
    const verbs = result.calls.map((line) => line.split(' ')[0]);
    expect(verbs.slice(0, 6)).toEqual(['lsjson', 'copyto', 'copyto', 'moveto', 'copyto', 'lsjson']);
    expect(verbs.slice(6)).toEqual(Array(6).fill('deletefile'));
    expect(result.calls.filter((line) => line.startsWith('deletefile')).every((line) => /weekly-commonplace-\d{8}T\d{6}Z-[0-9a-f]{8}\.sql\.enc(\.manifest\.json)?$/.test(line))).toBe(true);
  });

  it('removes nothing on the first runs: an empty folder, then one earlier backup', async () => {
    const drive = fresh('drive'); mkdirSync(join(drive, 'TheCommonplace-Backups'));
    const first = publish((await makeBackup(fresh('local'), '20261101T032300Z', '11111111')).file, drive);
    expect(first.status).toBe(0);
    const second = publish((await makeBackup(fresh('local'), '20261108T032300Z', '22222222')).file, drive);
    expect(second.status).toBe(0);
    expect(second.calls.some((line) => line.startsWith('deletefile'))).toBe(false);
    expect(folder(drive)).toHaveLength(4);
  });
});

describe('publish: failures leave existing backups alone', () => {
  const setup = async (extraSeed = OLD) => {
    const drive = fresh('drive'); for (const name of extraSeed) seed(drive, name);
    return { drive, made: await makeBackup(fresh('local'), NEW_STAMP), before: folder(drive) };
  };

  it('failed authentication: nothing uploaded, nothing deleted, no token in the output', async () => {
    const { drive, made, before } = await setup();
    const result = publish(made.file, drive, { FAKE_AUTH_FAILS: '1' });
    expect(result.status).toBe(1);
    expect(result.out).not.toMatch(/SECRETTOKEN|SECRETREFRESH|oauth2\.googleapis/);
    expect(result.calls.map((line) => line.split(' ')[0])).toEqual(['lsjson']);
    expect(folder(drive)).toEqual(before);
  });

  it('missing Drive folder: fails and does not create it', async () => {
    const drive = fresh('drive');
    const result = publish((await makeBackup(fresh('local'), NEW_STAMP)).file, drive);
    expect(result.status).toBe(1);
    expect(folder(drive)).toBeNull();
  });

  it('upload failure: nothing is deleted', async () => {
    const { drive, made, before } = await setup();
    const result = publish(made.file, drive, { FAKE_FAIL_copyto_up: '1' });
    expect(result.status).toBe(1);
    expect(result.calls.some((line) => line.startsWith('deletefile'))).toBe(false);
    expect(folder(drive)).toEqual(before);
  });

  it('a corrupted upload is caught on download: the temporary name stays, nothing is renamed or deleted', async () => {
    const { drive, made, before } = await setup();
    const result = publish(made.file, drive, { FAKE_CORRUPT_UPLOAD: '1' });
    expect(result.status).toBe(1);
    expect(result.out).toContain('differs from the local file');
    expect(result.calls.some((line) => /^(deletefile|moveto)/.test(line))).toBe(false);
    expect(folder(drive)).toEqual([...before!, `weekly-${made.name}.partial`].sort());
  });

  it('a failed download-back stops before renaming or deleting', async () => {
    const { drive, made, before } = await setup();
    const result = publish(made.file, drive, { FAKE_FAIL_copyto_down: '1' });
    expect(result.status).toBe(1);
    expect(result.calls.some((line) => /^(deletefile|moveto)/.test(line))).toBe(false);
    expect(folder(drive)).toEqual([...before!, `weekly-${made.name}.partial`].sort());
  });

  it('a failed deletion fails the run, but the new backup and the kept one are complete', async () => {
    const { drive, made } = await setup();
    const result = publish(made.file, drive, { FAKE_FAIL_DELETE: '1' });
    expect(result.status).toBe(1);
    expect(result.out).toContain('Removing');
    const names = folder(drive)!;
    expect(names).toContain(`weekly-${made.name}`); expect(names).toContain(`weekly-${made.name}.manifest.json`);
    expect(names).toContain(`weekly-${OLD[3]}`);
  });

  it('refuses before any rclone call when the local file or its manifest copy is wrong', async () => {
    const { drive, made } = await setup();
    writeFileSync(`${made.file}.manifest.json`, readFileSync(`${made.file}.manifest.json`, 'utf8').replace(/"encrypted_sha256":"[0-9a-f]+"/, '"encrypted_sha256":"00"'));
    expect(publish(made.file, drive).calls).toEqual([]);
    const tampered = await makeBackup(fresh('local'), '20261201T032300Z', '99999999');
    const bytes = readFileSync(tampered.file); bytes[bytes.length - 3] = (bytes[bytes.length - 3] ?? 0) ^ 1; writeFileSync(tampered.file, bytes);
    const bad = publish(tampered.file, drive);
    expect(bad.status).toBe(1); expect(bad.calls).toEqual([]);
    const lone = await makeBackup(fresh('local'), '20261202T032300Z', '88888888');
    writeFileSync(lone.file + '.manifest.json', '');
    expect(publish(lone.file, drive).status).toBe(1);
  });

  it('refuses a backup whose rows disagree with its manifest, before any upload', async () => {
    const drive = fresh('drive'); seed(drive, OLD[0]);
    const made = await makeBackup(fresh('local'), NEW_STAMP, 'abcdef01', { excerpts: 99 });
    const result = publish(made.file, drive);
    expect(result.status).toBe(1); expect(result.calls).toEqual([]);
  });

  it('refuses a name that is already on the remote, and a name that is not from backup.mjs', async () => {
    const { drive, made } = await setup();
    seed(drive, made.name);
    const again = publish(made.file, drive);
    expect(again.status).toBe(1); expect(again.calls.map((line) => line.split(' ')[0])).toEqual(['lsjson']);
    const odd = join(fresh('local'), 'something.sql.enc'); writeFileSync(odd, 'x');
    expect(publish(odd, drive).calls).toEqual([]);
  });

  it('honours the test seam only in test mode, and needs a private rclone configuration', async () => {
    const { drive, made } = await setup();
    const seam = spawnSync(process.execPath, [script, 'publish', made.file], { env: { PATH: process.env.PATH, COMMONPLACE_BACKUP_TEST_RCLONE: rcloneBin }, encoding: 'utf8' });
    expect(seam.status).toBe(1); expect(seam.stderr).toContain('may only be set by the automated tests');
    const open = join(dir, 'open.conf'); writeFileSync(open, 'x', { mode: 0o644 }); chmodSync(open, 0o644);
    const result = publish(made.file, drive, { RCLONE_CONFIG: open });
    expect(result.status).toBe(1); expect(result.out).toContain('must not be accessible'); expect(result.calls).toEqual([]);
  });
});

describe('planRetention', () => {
  const pair = (id: string) => [`weekly-commonplace-${id}.sql.enc`, `weekly-commonplace-${id}.sql.enc.manifest.json`];
  const ids: [string, string, string, string] = ['20261101T032300Z-00000001', '20261108T032300Z-00000002', '20261115T032300Z-00000003', '20261122T032300Z-00000004'];
  const current = 'commonplace-20261122T032300Z-00000004.sql.enc';

  it('keeps the newest two complete backups and lists the older pairs, by exact name', () => {
    const plan = planRetention(ids.flatMap(pair), current, 2);
    expect(plan.kept).toEqual([pair(ids[3])[0], pair(ids[2])[0]]);
    expect(plan.remove).toEqual([...pair(ids[1]), ...pair(ids[0])]);
  });

  it('never counts an incomplete backup as one of those kept, and never deletes it as a complete one', () => {
    const names = [...ids.slice(0, 2).flatMap(pair), pair(ids[2])[0], ...pair(ids[3])];
    const plan = planRetention(names, current, 2);
    expect(plan.kept).toEqual([pair(ids[3])[0], pair(ids[1])[0]]);
    expect(plan.remove).toEqual(pair(ids[0]));
    expect(plan.remove).not.toContain(pair(ids[2])[0]);
  });

  it('ignores everything that is not an automated backup name', () => {
    const plan = planRetention([...ids.flatMap(pair), 'commonplace-20200101T000000Z-aaaaaaaa.sql.enc', 'weekly-notes.txt', 'weekly-commonplace-bad.sql.enc', 'x.manifest.json'], current, 2);
    expect(plan.remove.every((name) => /^weekly-commonplace-\d{8}T\d{6}Z-[0-9a-f]{8}\.sql\.enc(\.manifest\.json)?$/.test(name))).toBe(true);
    expect(plan.remove).toHaveLength(4);
  });

  it('removes interrupted uploads that are older than everything kept, and keeps newer ones', () => {
    const names = [...ids.slice(2).flatMap(pair), `weekly-commonplace-${ids[0]}.sql.enc.partial`, 'weekly-commonplace-20261201T032300Z-0000000f.sql.enc.partial'];
    const plan = planRetention(names, current, 2);
    expect(plan.remove).toEqual([`weekly-commonplace-${ids[0]}.sql.enc.partial`]);
  });

  it('deletes nothing when the new backup is not complete, or not among the newest, or when too much would go', () => {
    expect(() => planRetention(ids.slice(0, 3).flatMap(pair), current, 2)).toThrow('does not appear complete');
    expect(() => planRetention([...ids.flatMap(pair), pair('20261129T032300Z-00000005')[0]], 'commonplace-20261129T032300Z-00000005.sql.enc', 2)).toThrow('does not appear complete');
    expect(() => planRetention(ids.flatMap(pair), 'commonplace-20261101T032300Z-00000001.sql.enc', 2)).toThrow('not among the newest');
    const many = Array.from({ length: MAX_DELETIONS + 2 }, (_, i) => `2026110${i}T032300Z-0000000${i}`);
    expect(() => planRetention([...many.flatMap(pair), ...pair('20261201T032300Z-0000000a')], 'commonplace-20261201T032300Z-0000000a.sql.enc', 2)).toThrow('more than');
  });

  it('refuses a keep count below two', () => {
    expect(() => planRetention(pair(ids[0]), 'commonplace-20261101T032300Z-00000001.sql.enc', 1)).toThrow('BACKUP_KEEP');
    expect(() => planRetention(pair(ids[0]), 'commonplace-20261101T032300Z-00000001.sql.enc', 2.5)).toThrow('BACKUP_KEEP');
  });

  it('derives the remote names from the local name only', () => {
    expect(remoteNames('commonplace-20261101T032300Z-0a1b2c3d.sql.enc')).toEqual({ stamp: '20261101T032300Z', final: 'weekly-commonplace-20261101T032300Z-0a1b2c3d.sql.enc', partial: 'weekly-commonplace-20261101T032300Z-0a1b2c3d.sql.enc.partial', manifest: 'weekly-commonplace-20261101T032300Z-0a1b2c3d.sql.enc.manifest.json' });
    for (const bad of ['../x.sql.enc', 'commonplace-x.sql.enc', 'weekly-commonplace-20261101T032300Z-0a1b2c3d.sql.enc', 'commonplace-20261101T032300Z-0a1b2c3d.sql.enc.partial']) expect(() => remoteNames(bad)).toThrow();
  });
});

describe('sanitizeRcloneOutput', () => {
  it('keeps a short error and drops tokens, URLs and long values', () => {
    const text = sanitizeRcloneOutput('2026/12/07 CRITICAL: couldn\'t login: token ya29.a0AbCdEf refresh 1//0gABCDEFGHIJK "client_secret": "GOCSPX-abc" see https://accounts.google.com/o/oauth2?x=1 ' + 'k'.repeat(60));
    expect(text).not.toMatch(/ya29|1\/\/0g|GOCSPX|accounts\.google|kkkk/);
    expect(text).toContain('CRITICAL');
  });
  it('drops lines that are not errors, and limits what it prints', () => {
    expect(sanitizeRcloneOutput('Transferred: 1 / 1\nsecret listing line')).toBe('');
    expect(sanitizeRcloneOutput(Array.from({ length: 9 }, (_, i) => `ERROR : n${i}`).join('\n')).split('\n')).toHaveLength(3);
  });
});

describe('.github/workflows/weekly-backup.yml', () => {
  const workflow = readFileSync(join(process.cwd(), '.github/workflows/weekly-backup.yml'), 'utf8');
  const code = workflow.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');

  it('runs weekly and by hand, one run at a time, with read-only repository access and a time limit', () => {
    expect(code).toMatch(/schedule:\s+- cron: '\d+ \d+ \* \* 0'/);
    expect(code).toMatch(/workflow_dispatch:/);
    expect(code).toMatch(/permissions:\s+contents: read/);
    expect(code).toMatch(/concurrency:\s+group: weekly-database-backup\s+cancel-in-progress: false/);
    expect(code).toMatch(/timeout-minutes: \d+/);
    expect(code).toContain("if: github.ref == 'refs/heads/main'");
    expect(code).not.toMatch(/pull_request|pull_request_target|\bwrite\b/);
  });

  it('reuses the existing scripts and never restores', () => {
    expect(code).toContain('node scripts/backup.mjs dump');
    expect(code).toContain('node scripts/backup.mjs verify');
    expect(code).toContain('node scripts/backup-ci.mjs publish');
    expect(code).not.toMatch(/\brestore\b|pg_dump |pg_restore|psql /);
    expect(code).toContain('gdrive:TheCommonplace-Backups');
    expect(code).toContain("BACKUP_KEEP: '2'");
  });

  it('takes every credential from secrets, only in the steps that need it, and never prints or uploads them', () => {
    const used = [...code.matchAll(/\$\{\{\s*secrets\.(\w+)\s*\}\}/g)].map((match) => match[1]).sort();
    expect(used).toEqual(['BACKUP_AUTHORITATIVE_REF', 'BACKUP_DB_URL', 'BACKUP_PASSPHRASE', 'BACKUP_SSL_ROOT_CERT_PEM', 'BACKUP_SSL_ROOT_CERT_SHA256', 'RCLONE_CONF'].sort());
    for (const line of code.split('\n')) if (line.includes('secrets.')) expect(line).toMatch(/^\s+\w+: \$\{\{ secrets\.\w+ \}\}$/);
    expect(code).not.toMatch(/upload-artifact|actions\/cache|set -x|set -o xtrace|echo "\$\{?BACKUP_(DB_URL|PASSPHRASE)|::debug::|ACTIONS_STEP_DEBUG/);
    expect(code.match(/run: \|[\s\S]*?(?=\n {6}- |\n$)/g)?.some((block) => /\$\{\{/.test(block))).toBe(false);
  });

  it('removes its local secrets and backups even after a failure, and pins every action to a version', () => {
    expect(code).toMatch(/if: always\(\)/);
    for (const [, action] of code.matchAll(/uses: ([^\s]+)/g)) expect(action).toMatch(/@v\d+$/);
  });
});

describe('the documentation', () => {
  it('lists every secret the workflow reads', () => {
    const docs = readFileSync(join(process.cwd(), 'docs/supabase-phase03.md'), 'utf8');
    for (const name of ['BACKUP_AUTHORITATIVE_REF', 'BACKUP_DB_URL', 'BACKUP_PASSPHRASE', 'BACKUP_SSL_ROOT_CERT_PEM', 'BACKUP_SSL_ROOT_CERT_SHA256', 'RCLONE_CONF']) expect(docs).toContain(name);
    expect(docs).toContain('Automated weekly backups');
    // The existing gdrive remote is reused: no instruction to create a new OAuth client, remote or folder.
    expect(docs).not.toMatch(/create an OAuth client|Google Cloud Console|new remote named|Desktop app/i);
    expect(docs).toContain('existing `[gdrive]` section');
  });
});
