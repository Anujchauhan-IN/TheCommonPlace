// Authenticated encryption for backup files (AES-256-GCM, scrypt key). No dependency; used by scripts/backup.mjs.
//
//   BACKUP_PASSPHRASE_FILE=/private/file node scripts/backup-crypto.mjs encrypt < dump > dump.enc
//   BACKUP_PASSPHRASE_FILE=/private/file node scripts/backup-crypto.mjs decrypt < dump.enc > dump
//
// Format "CPB2": magic(4) | log2 scrypt N(1) | salt(16) | base IV(12) | frames.
// Frame: length(4, big endian) | ciphertext | tag(16). The IV of frame n is the base IV with n XORed into its last
// 8 bytes. Each frame authenticates the whole header, its counter and whether it is the last frame, so a changed
// header, a reordered, removed or appended frame, or a cut-off file all fail. Decryption verifies every frame
// before it returns a single byte, so a damaged backup can never be half-restored.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MAGIC = Buffer.from('CPB2');
const HEADER = 4 + 1 + 16 + 12;
export const FRAME = 1 << 20;
const LOG_N = 17; // 128 MiB of memory per derivation; the exponent is stored so it can be raised later
// The header is untrusted until a frame authenticates, and the key must be derived before that, so its cost is bounded here.
const MIN_LOG_N = 15;
const MAX_LOG_N = 18; // 256 MiB of memory at most
const MAX_BYTES = 256 * 1024 * 1024;
export const MIN_PASSPHRASE = 20;

/** Reads a secret from a file that only its owner can read. Secrets are never taken from arguments or the environment. */
export function readSecretFile(path, label, variable) {
  if (!path) throw new Error(`Set ${variable} to a file holding the ${label}.`);
  let info;
  try { info = statSync(path); } catch { throw new Error(`The ${label} file cannot be read.`); }
  if (!info.isFile()) throw new Error(`The ${label} path is not a file.`);
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) throw new Error(`The ${label} file must not be accessible by anyone but its owner (chmod 600).`);
  return readFileSync(path, 'utf8').replace(/\r?\n$/, '');
}

const WEAK_WORDS = ['password', 'commonplace', 'qwerty', '123456', 'abcdef', 'letmein'];
/** A floor, not a guarantee: long passphrases of random words or characters are what protect the backups. Throws with the reason. */
export function checkPassphraseStrength(value) {
  const characters = [...value];
  if (characters.length < MIN_PASSPHRASE) throw new Error(`The passphrase must be at least ${MIN_PASSPHRASE} characters.`);
  if (new Set(characters).size < 10) throw new Error('The passphrase uses too few different characters.');
  if (/^(.+?)\1+$/su.test(value)) throw new Error('The passphrase is one block repeated.');
  if (/(.)\1{4,}/su.test(value)) throw new Error('The passphrase repeats a character five or more times in a row.');
  if (/^[\d\s]+$/u.test(value)) throw new Error('The passphrase is only digits.');
  const lower = value.toLowerCase();
  if (WEAK_WORDS.some((word) => lower.includes(word))) throw new Error('The passphrase contains a common or project-related word.');
}

export function readPassphrase(path) {
  const value = readSecretFile(path, 'passphrase', 'BACKUP_PASSPHRASE_FILE');
  checkPassphraseStrength(value);
  return value;
}

const deriveKey = (passphrase, salt, logN) => scryptSync(passphrase.normalize('NFKC'), salt, 32, { N: 2 ** logN, r: 8, p: 1, maxmem: 2 ** logN * 8 * 128 * 2 });
const frameIv = (base, counter) => { const iv = Buffer.from(base); const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(counter)); for (let i = 0; i < 8; i++) iv[4 + i] ^= n[i]; return iv; };
const frameAad = (header, counter, last) => { const tail = Buffer.alloc(9); tail.writeBigUInt64BE(BigInt(counter)); tail[8] = last ? 1 : 0; return Buffer.concat([header, tail]); };

/** Encrypts an async iterable of Buffers; yields encrypted Buffers. The final frame is only written when the source ends cleanly. */
export async function* encrypt(source, passphrase) {
  const salt = randomBytes(16), base = randomBytes(12);
  const header = Buffer.concat([MAGIC, Buffer.from([LOG_N]), salt, base]);
  const key = deriveKey(passphrase, salt, LOG_N);
  yield header;
  let counter = 0, held = Buffer.alloc(0), pending = null;
  const seal = (plain, last) => {
    const cipher = createCipheriv('aes-256-gcm', key, frameIv(base, counter));
    cipher.setAAD(frameAad(header, counter, last));
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    const length = Buffer.alloc(4); length.writeUInt32BE(body.length);
    counter++;
    return Buffer.concat([length, body, cipher.getAuthTag()]);
  };
  for await (const piece of source) {
    held = Buffer.concat([held, piece]);
    while (held.length > FRAME) {
      if (pending) yield seal(pending, false);
      pending = held.subarray(0, FRAME); held = held.subarray(FRAME);
    }
  }
  if (pending) yield seal(pending, false);
  yield seal(held, true);
}

/** Decrypts a whole encrypted backup held in memory. Throws, with no output, unless every frame is genuine and the end is present. */
export function decrypt(file, passphrase) {
  if (file.length > MAX_BYTES) throw new Error('The backup is larger than this tool handles.');
  if (file.length < HEADER + 20 || !file.subarray(0, 4).equals(MAGIC)) throw new Error('This is not an encrypted backup of this format.');
  const logN = file[4];
  if (logN < MIN_LOG_N || logN > MAX_LOG_N) throw new Error('The backup header is damaged.');
  const header = file.subarray(0, HEADER);
  const key = deriveKey(passphrase, header.subarray(5, 21), logN);
  const base = header.subarray(21, 33);
  // One output buffer, wiped if anything fails, so no partial plaintext is returned or left behind.
  const out = Buffer.allocUnsafe(file.length);
  let written = 0;
  try {
  for (let at = HEADER, counter = 0; at < file.length; counter++) {
    if (at + 4 > file.length) throw new Error('The backup is truncated.');
    const length = file.readUInt32BE(at);
    const end = at + 4 + length + 16;
    if (length > FRAME || end > file.length) throw new Error('The backup is truncated or damaged.');
    const decipher = createDecipheriv('aes-256-gcm', key, frameIv(base, counter));
    decipher.setAAD(frameAad(header, counter, end === file.length));
    decipher.setAuthTag(file.subarray(end - 16, end));
    let plain;
    try { plain = Buffer.concat([decipher.update(file.subarray(at + 4, at + 4 + length)), decipher.final()]); }
    catch { throw new Error('Wrong passphrase, or the backup is damaged or incomplete.'); }
    plain.copy(out, written); written += plain.length; plain.fill(0);
    at = end;
  }
  } catch (error) { out.fill(0); throw error; }
  const result = Buffer.from(out.subarray(0, written));
  out.fill(0);
  return result;
}

async function main() {
  const [mode] = process.argv.slice(2);
  if (mode !== 'encrypt' && mode !== 'decrypt') throw new Error('Usage: backup-crypto.mjs encrypt|decrypt < input > output');
  const passphrase = readPassphrase(process.env.BACKUP_PASSPHRASE_FILE);
  const write = (chunk) => new Promise((resolve, reject) => process.stdout.write(chunk, (error) => (error ? reject(error) : resolve())));
  if (mode === 'encrypt') { for await (const chunk of encrypt(process.stdin, passphrase)) await write(chunk); return; }
  const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk);
  await write(decrypt(Buffer.concat(chunks), passphrase));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : 'Failed.'); process.exitCode = 1; });
}
