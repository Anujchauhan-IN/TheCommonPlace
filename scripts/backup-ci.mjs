// Upload and retention for the weekly GitHub Actions backup (.github/workflows/weekly-backup.yml). See "Automated weekly backups" in
// docs/supabase-phase03.md. It does NOT dump, encrypt or verify by itself: `scripts/backup.mjs dump` makes the encrypted file and
// its manifest, and this script calls the same `verify` before and after the upload. It only moves a finished backup to Google Drive
// (through rclone) and then trims old automated backups.
//
//   RCLONE_CONFIG=<rclone.conf> BACKUP_PASSPHRASE_FILE=<file> [BACKUP_REMOTE=gdrive:TheCommonplace-Backups] [BACKUP_KEEP=2] \
//     node scripts/backup-ci.mjs publish <commonplace-….sql.enc>
//
// Safety order, each step failing the run before the next one starts:
//   1. the local file and its manifest copy verify (authenticated, whole, counts match);
//   2. the remote can be listed (this proves the credentials work) and holds nothing with this run's names;
//   3. the file is uploaded under a temporary `.partial` name, downloaded again and verified byte for byte (SHA-256 against the
//      manifest copy) and with the same `verify`;
//   4. only then is it renamed to its final name and its manifest copy uploaded;
//   5. only after that is retention applied: the newest BACKUP_KEEP complete automated backups stay, older automated ones go.
// Nothing outside the automated names (`weekly-commonplace-<stamp>-<hex>.sql.enc` and its `.manifest.json`) is ever listed for
// deletion, so backups made by hand are never touched. Deletions are by exact name, one file at a time, never a pattern, a folder or a sync.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verify } from './backup.mjs';

const fail = (message) => { throw new Error(message); };

// Test seam, honoured only in the automated tests (the same rule as scripts/backup.mjs).
const testMode = process.env.COMMONPLACE_BACKUP_TEST_MODE === '1';
if (!testMode && process.env.COMMONPLACE_BACKUP_TEST_RCLONE !== undefined) fail('Refusing: COMMONPLACE_BACKUP_TEST_RCLONE may only be set by the automated tests.');
const rcloneBin = (testMode && process.env.COMMONPLACE_BACKUP_TEST_RCLONE) || 'rclone';

export const PREFIX = 'weekly-';
const LOCAL_NAME = /^(commonplace-(\d{8}T\d{6}Z)-[0-9a-f]{8})\.sql\.enc$/;
const REMOTE_ENC = /^weekly-(commonplace-(\d{8}T\d{6}Z)-[0-9a-f]{8})\.sql\.enc$/;
const REMOTE_PARTIAL = /^weekly-(commonplace-(\d{8}T\d{6}Z)-[0-9a-f]{8})\.sql\.enc\.partial$/;
const REMOTE_SPEC = /^[A-Za-z0-9_-]+:[A-Za-z0-9 ._-]+(?:\/[A-Za-z0-9 ._-]+)*$/;
export const MAX_DELETIONS = 6;

/** The three remote names of one backup. */
export const remoteNames = (localName) => {
  const match = LOCAL_NAME.exec(localName);
  if (!match) fail('The backup file name is not one that scripts/backup.mjs produces (commonplace-<UTC stamp>-<8 hex>.sql.enc).');
  const final = `${PREFIX}${localName}`;
  return { stamp: match[2], final, partial: `${final}.partial`, manifest: `${final}.manifest.json` };
};

/**
 * Decides what the remote listing allows to be deleted. Pure: no file is touched. Throws, deleting nothing, whenever the listing does
 * not show the new backup as complete and among the newest, or when more would go than a weekly run ever should remove.
 */
export function planRetention(names, currentName, keep) {
  if (!Number.isInteger(keep) || keep < 2 || keep > 10) fail('BACKUP_KEEP must be a whole number from 2 to 10.');
  const present = new Set(names);
  const complete = names
    .map((name) => REMOTE_ENC.exec(name))
    .filter((match) => match !== null && present.has(`${match[0]}.manifest.json`))
    .map((match) => ({ name: match[0], stamp: match[2] }))
    .sort((a, b) => (a.stamp === b.stamp ? b.name.localeCompare(a.name) : b.stamp.localeCompare(a.stamp)));
  const current = remoteNames(currentName);
  if (!complete.some((item) => item.name === current.final)) fail('Retention was skipped: the new backup does not appear complete (file and manifest) in the remote listing.');
  const kept = complete.slice(0, keep);
  if (!kept.some((item) => item.name === current.final)) fail('Retention was skipped: the new backup is not among the newest, which suggests a wrong clock or a mis-named file. Nothing was deleted.');
  const oldestKept = kept[kept.length - 1].stamp;
  const remove = [];
  for (const item of complete.slice(keep)) remove.push(item.name, `${item.name}.manifest.json`);
  // Interrupted uploads of earlier automated runs: ours, incomplete, and older than everything kept.
  for (const name of names) { const match = REMOTE_PARTIAL.exec(name); if (match && name !== current.partial && match[2] < oldestKept) remove.push(name); }
  if (remove.length > MAX_DELETIONS) fail(`Retention was skipped: it would delete ${remove.length} files (more than ${MAX_DELETIONS}). Nothing was deleted; inspect the folder.`);
  return { kept: kept.map((item) => item.name), remove };
}

/** What may be printed from rclone: single ERROR lines with anything token-like, URLs and long values removed. */
export function sanitizeRcloneOutput(text) {
  const lines = [];
  for (const raw of String(text ?? '').split('\n')) {
    if (!/\b(ERROR|CRITICAL|Failed|couldn't|not found)\b/i.test(raw)) continue;
    const line = raw.trim()
      .replace(/https?:\/\/\S+/gi, '[url]')
      .replace(/\b(ya29\.[\w-]+|1\/\/[\w-]{10,}|GOCSPX-[\w-]+)/g, '[token]')
      .replace(/("?(?:access_token|refresh_token|client_secret|token|password|passphrase)"?\s*[:=]\s*)\S+/gi, '$1[redacted]')
      .replace(/\b[\w-]{40,}\b/g, '[redacted]');
    lines.push(line.slice(0, 200));
    if (lines.length === 3) break;
  }
  return lines.join('\n');
}

function configuredRemote() {
  const remote = process.env.BACKUP_REMOTE || 'gdrive:TheCommonplace-Backups';
  if (!REMOTE_SPEC.test(remote) || remote.includes('..') || remote.endsWith('/')) fail('BACKUP_REMOTE must look like <remote>:<folder>, for example gdrive:TheCommonplace-Backups.');
  const config = process.env.RCLONE_CONFIG;
  if (!config) fail('Set RCLONE_CONFIG to the rclone configuration file.');
  let info; try { info = statSync(config); } catch { fail('The rclone configuration file cannot be read.'); }
  if (!info.isFile()) fail('RCLONE_CONFIG is not a file.');
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) fail('The rclone configuration file must not be accessible by anyone but its owner (chmod 600).');
  return remote;
}

const COMMON = ['--retries', '3', '--low-level-retries', '5', '--timeout', '5m', '--contimeout', '60s', '--no-update-modtime'];
function rclone(args, what, seconds = 900) {
  const result = spawnSync(rcloneBin, [...args, ...COMMON], { encoding: 'utf8', timeout: seconds * 1000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0) {
    const detail = sanitizeRcloneOutput(result.stderr);
    fail(`${what} failed (${result.error ? (result.error.code === 'ETIMEDOUT' ? 'timed out' : 'rclone could not be run') : `exit code ${result.status}`}).${detail ? `\n${detail}` : ''}`);
  }
  return result.stdout;
}

function listRemote(remote, what) {
  let items;
  try { items = JSON.parse(rclone(['lsjson', remote, '--files-only', '--no-modtime'], what, 300)); } catch (error) { if (error instanceof SyntaxError) fail(`${what} returned an unreadable listing.`); throw error; }
  if (!Array.isArray(items) || items.some((item) => typeof item?.Name !== 'string')) fail(`${what} returned an unreadable listing.`);
  return items.map((item) => ({ name: item.Name, size: item.Size }));
}

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

export function publish(file, { keep = Number(process.env.BACKUP_KEEP ?? 2) } = {}) {
  if (!file) fail('Usage: backup-ci.mjs publish <commonplace-….sql.enc>');
  const names = remoteNames(basename(file));
  const remote = configuredRemote();
  const sidecar = `${file}.manifest.json`;
  if (!existsSync(file) || !existsSync(sidecar)) fail('The backup file or its manifest copy is missing; nothing was uploaded.');
  planRetention([names.final, names.manifest], basename(file), keep); // validates `keep` before anything is uploaded

  // 1. Verified locally, with the manifest copy required (backup.mjs verify only compares it when present).
  verify(file);
  const expected = JSON.parse(readFileSync(sidecar, 'utf8')).encrypted_sha256;
  if (typeof expected !== 'string' || expected !== sha256(file)) fail('The manifest copy does not carry the file\'s SHA-256; nothing was uploaded.');

  // 2. The listing proves the credentials and the folder; an existing folder is required, never created here.
  const before = listRemote(remote, 'Listing the backup folder').map((item) => item.name);
  if ([names.final, names.partial, names.manifest].some((name) => before.includes(name))) fail('The remote already holds a file with this backup\'s name; nothing was uploaded or deleted.');

  // 3. Upload under a temporary name, bring it back, and check it.
  const work = mkdtempSync(join(tmpdir(), 'commonplace-backup-check-'));
  try {
    rclone(['copyto', file, `${remote}/${names.partial}`, '--immutable'], 'Uploading the backup');
    const back = join(work, names.final);
    rclone(['copyto', `${remote}/${names.partial}`, back], 'Downloading the upload to check it');
    if (sha256(back) !== expected) fail('The uploaded copy differs from the local file (SHA-256). The temporary upload was left in place; no backup was replaced or deleted.');
    copyFileSync(sidecar, `${back}.manifest.json`);
    verify(back);

    // 4. Final name, then the manifest copy; the pair is what counts as complete.
    rclone(['moveto', `${remote}/${names.partial}`, `${remote}/${names.final}`, '--immutable'], 'Naming the uploaded backup');
    rclone(['copyto', sidecar, `${remote}/${names.manifest}`, '--immutable'], 'Uploading the manifest copy');
    const after = listRemote(remote, 'Listing the backup folder after the upload');
    const sizeOf = (name) => after.find((item) => item.name === name)?.size;
    if (sizeOf(names.final) !== statSync(file).size || sizeOf(names.manifest) !== statSync(sidecar).size) fail('The remote listing after the upload does not show the expected files and sizes. Nothing was deleted.');
    console.log(`Uploaded and verified: ${names.final} (${statSync(file).size} bytes, SHA-256 ${expected}).`);

    // 5. Retention, from a fresh listing, by exact name.
    const plan = planRetention(after.map((item) => item.name), basename(file), keep);
    console.log(`Retention: keeping ${plan.kept.length} automated backup${plan.kept.length === 1 ? '' : 's'}: ${plan.kept.join(', ')}`);
    for (const name of plan.remove) {
      rclone(['deletefile', `${remote}/${name}`], `Removing ${name}`, 300);
      console.log(`Removed (to the Drive trash): ${name}`);
    }
    if (!plan.remove.length) console.log('Retention: nothing older to remove.');
    return plan;
  } finally { rmSync(work, { recursive: true, force: true }); }
}

function main() {
  const [command, file] = process.argv.slice(2);
  if (command === 'publish') publish(file);
  else fail('Usage: backup-ci.mjs publish <commonplace-….sql.enc>');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(); } catch (error) { console.error(error instanceof Error ? error.message : 'Failed.'); process.exitCode = 1; }
}
