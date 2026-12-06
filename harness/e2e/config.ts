import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Everything the authenticated suite writes. `.verification/` is git-ignored. */
export const PRIVATE_DIR = '.verification/e2e';
export const SESSION_FILE = join(PRIVATE_DIR, 'session.json');
export const SECOND_SESSION_FILE = join(PRIVATE_DIR, 'session-second.json');

export class Refused extends Error {}

/** Only the local development server over loopback is ever a target. */
export function targetOrigin(value: string | undefined = process.env.E2E_BASE_URL): string {
  const url = new URL(value || 'http://localhost:4321');
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || url.username || url.password) {
    throw new Refused('Refusing to run: the target must be http://localhost or http://127.0.0.1.');
  }
  return url.origin;
}

/** The configured project's reference, read from the same variable the server uses. No other value is read from `.env`. */
export function projectRef(env: Record<string, string | undefined> = process.env, file = '.env'): string {
  const line = existsSync(file) ? readFileSync(file, 'utf8').split('\n').find((item) => item.startsWith('PUBLIC_SUPABASE_URL=')) : undefined;
  const value = env.PUBLIC_SUPABASE_URL ?? line?.slice('PUBLIC_SUPABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!value) throw new Refused('Refusing to run: PUBLIC_SUPABASE_URL is not configured.');
  const [ref] = new URL(value).hostname.split('.');
  if (!ref) throw new Refused('Refusing to run: the configured project could not be identified.');
  return ref;
}

export interface Mutation { runId: string; marker: string }
/** Database-changing tests need both the flag and a run identifier; null means they are skipped. */
export function mutationOptIn(env: Record<string, string | undefined> = process.env): Mutation | null {
  if (env.E2E_MUTATE !== 'yes') return null;
  const runId = env.E2E_RUN_ID ?? '';
  if (!/^[a-z0-9][a-z0-9-]{3,23}$/.test(runId)) throw new Refused('E2E_MUTATE=yes also needs E2E_RUN_ID: 4 to 24 lowercase letters, digits or hyphens.');
  return { runId, marker: `E2E-${runId}` };
}

/** Writes owner-only, atomically. Contents are never logged. */
export function writePrivate(path: string, data: unknown): void {
  mkdirSync(PRIVATE_DIR, { recursive: true, mode: 0o700 });
  chmodSync(PRIVATE_DIR, 0o700);
  const temporary = `${path}.tmp`;
  rmSync(temporary, { force: true });
  writeFileSync(temporary, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  renameSync(temporary, path);
}
