/* eslint-disable @typescript-eslint/ban-ts-comment -- the script under test is a plain Node module without type declarations. */
// @ts-nocheck
// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildProblems, domainProblems, variableProblems } from '../scripts/deploy-guard.mjs';

const env = { PUBLIC_SUPABASE_URL: 'https://abcdefghij0123456789.supabase.co', PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_made_up_for_test' };
const workflow = readFileSync('.github/workflows/deploy-production.yml', 'utf8');
const job = (name: string) => workflow.split(/\n(?= {2}[a-z]+:\n)/).find((part) => part.startsWith(`  ${name}:`)) ?? '';

describe('the deployment workflow', () => {
  it('starts only by hand, refuses other branches and orders tests, build, approval and upload', () => {
    expect(workflow.slice(workflow.indexOf('\non:'), workflow.indexOf('\npermissions:')).match(/^ {2}[a-z_]+:/gm)).toEqual(['  workflow_dispatch:']);
    expect(job('verify')).toContain('if [ "$GITHUB_REF" != "refs/heads/main" ]; then');
    expect(job('build')).toContain('needs: verify');
    expect(job('deploy')).toContain('needs: build');
    expect(job('deploy')).toContain('environment:\n      name: production');
    for (const name of ['build', 'deploy']) expect(job(name)).toContain("if: github.ref == 'refs/heads/main'");
  });

  it('gives Cloudflare credentials to the deployment job only, and uploads only there', () => {
    for (const name of ['verify', 'build']) expect(job(name)).not.toMatch(/secrets\.|CLOUDFLARE_|wrangler deploy/);
    expect(workflow.match(/wrangler deploy --message/g)).toHaveLength(1);
    expect(workflow.replace(/^\s*#.*$/gm, '')).not.toContain('npm run deploy');
    expect(job('deploy').indexOf('deploy-guard.mjs domain')).toBeLessThan(job('deploy').indexOf('wrangler deploy --message'));
  });
});

describe('build settings', () => {
  it('accepts a project address and publishable key only, without echoing values', () => {
    expect(variableProblems(env)).toEqual([]);
    expect(variableProblems({})).toHaveLength(2);
    for (const key of ['sb_secret_do_not_print_me', 'eyJhbGciOiJIUzI1NiJ9.do-not-print']) {
      const problems = variableProblems({ ...env, PUBLIC_SUPABASE_PUBLISHABLE_KEY: key });
      expect(problems).toHaveLength(1);
      expect(problems.join()).not.toContain('do-not-print');
      expect(problems.join()).not.toContain('do_not_print');
    }
  });

  it('refuses output without the settings, for another Worker, or holding a secrets file', () => {
    const make = (name: string, server: string, extra?: string) => {
      const root = mkdtempSync(join(tmpdir(), 'cp-deploy-'));
      mkdirSync(join(root, 'dist/server'), { recursive: true });
      mkdirSync(join(root, 'dist/client'), { recursive: true });
      writeFileSync(join(root, 'dist/client/.assetsignore'), '');
      writeFileSync(join(root, 'dist/server/wrangler.json'), JSON.stringify({ name, routes: [{ pattern: 'digitalcommonplace.com', custom_domain: true }], kv_namespaces: [{ binding: 'SESSION', id: 'x' }], assets: { directory: '../client' } }));
      writeFileSync(join(root, 'dist/server/entry.mjs'), server);
      if (extra) writeFileSync(join(root, extra), 'X=1');
      return buildProblems(root, env);
    };
    const good = `${env.PUBLIC_SUPABASE_URL} ${env.PUBLIC_SUPABASE_PUBLISHABLE_KEY} https://digitalcommonplace.com`;
    expect(make('the-commonplace', good)).toEqual([]);
    expect(make('someone-else', good)).toHaveLength(1);
    expect(make('the-commonplace', 'https://digitalcommonplace.com')).toHaveLength(1);
    expect(make('the-commonplace', good.replace('https://digitalcommonplace.com', 'http://localhost:4321'))).toHaveLength(1);
    expect(make('the-commonplace', good, 'dist/server/.dev.vars')).toHaveLength(1);
  });
});

describe('the domain check', () => {
  const credentials = { CLOUDFLARE_API_TOKEN: 'token-do-not-print', CLOUDFLARE_ACCOUNT_ID: 'account' };
  const answer = (status: number, body: unknown) => () => Promise.resolve({ status, json: () => Promise.resolve(body) });
  const held = (...services: string[]) => answer(200, { success: true, result: services.map((service) => ({ hostname: 'digitalcommonplace.com', service })) });

  it('passes only when this Worker already holds the domain', async () => {
    expect(await domainProblems(credentials, held('the-commonplace'))).toEqual([]);
    for (const reply of [held(), held('hello-world'), held('the-commonplace', 'other'), answer(403, { success: false }), () => Promise.reject(new Error('token-do-not-print'))]) {
      const problems = await domainProblems(credentials, reply);
      expect(problems).toHaveLength(1);
      expect(problems.join()).not.toContain('token-do-not-print');
    }
    expect(await domainProblems({}, held('the-commonplace'))).toHaveLength(1);
  });
});
