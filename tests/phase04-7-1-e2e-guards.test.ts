import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mutationOptIn, projectRef, targetOrigin } from '../harness/e2e/config';
import { Ledger } from '../harness/e2e/ledger';
import { guard } from '../harness/e2e/app';

const ID = '10000000-0000-4000-8000-000000000001';
const read = (path: string) => readFileSync(path, 'utf8');

describe('authenticated suite guards', () => {
  it('targets only loopback over http', () => {
    expect(targetOrigin('')).toBe('http://localhost:4321');
    expect(targetOrigin('http://127.0.0.1:5000/x')).toBe('http://127.0.0.1:5000');
    for (const bad of ['https://example.com', 'http://localhost.example.com', 'http://192.168.1.2:4321', 'https://localhost', 'http://user@localhost']) expect(() => targetOrigin(bad)).toThrow();
  });
  it('identifies the configured project and refuses without one', () => {
    expect(projectRef({ PUBLIC_SUPABASE_URL: 'https://abcdef.supabase.co' }, 'missing')).toBe('abcdef');
    expect(() => projectRef({}, 'missing')).toThrow();
  });
  it('skips mutations without both the flag and a valid run identifier', () => {
    expect(mutationOptIn({})).toBeNull();
    expect(mutationOptIn({ E2E_RUN_ID: 'run-1' })).toBeNull();
    expect(() => mutationOptIn({ E2E_MUTATE: 'yes' })).toThrow();
    expect(() => mutationOptIn({ E2E_MUTATE: 'yes', E2E_RUN_ID: '../x' })).toThrow();
    expect(mutationOptIn({ E2E_MUTATE: 'yes', E2E_RUN_ID: 'run-1' })).toEqual({ runId: 'run-1', marker: 'E2E-run-1' });
  });
  it('removes only recorded records that carry the run marker', () => {
    const directory = mkdtempSync(join(tmpdir(), 'e2e-ledger-'));
    const ledger = new Ledger({ runId: 'run-1', marker: 'E2E-run-1' }, directory);
    try {
      expect(() => guard(ledger, ID, 'E2E-run-1 title')).toThrow();
      expect(() => ledger.add('excerpt', 'not-an-id')).toThrow();
      ledger.add('excerpt', ID); ledger.add('excerpt', ID);
      expect(ledger.entries()).toEqual([{ type: 'excerpt', id: ID }]);
      expect(statSync(ledger.path).mode & 0o077).toBe(0);
      expect(() => guard(ledger, ID, 'Somebody else’s title')).toThrow();
      expect(() => guard(ledger, ID, 'E2E-run-1 title')).not.toThrow();
      ledger.forget(ID);
      expect(ledger.entries()).toEqual([]);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
  it('keeps session material private, git-ignored and out of output', () => {
    expect(read('.gitignore')).toContain('.verification/');
    expect(read('harness/e2e/config.ts')).toContain("PRIVATE_DIR = '.verification/e2e'");
    expect(read('harness/e2e/config.ts')).toContain('mode: 0o600');
    for (const file of ['config', 'session', 'session-cli', 'app', 'cleanup', 'cleanup-cli', 'ledger']) {
      const source = read(`harness/e2e/${file}.ts`);
      expect(source).not.toMatch(/console\.\w+\([^)]*(password|code\b|cookies|state\)|token)/i);
      expect(source).not.toMatch(/SERVICE_ROLE|service_role|ignoreHTTPSErrors|bypassCSP|tracing|screenshot|recordHar|recordVideo/);
    }
  });
});
