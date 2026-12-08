import { defineConfig } from '@playwright/test';
import { chromiumProject } from './playwright.config';

// Administrator sign-in tests against an in-process stand-in for Supabase (e2e/auth/fake-supabase.mjs). No account,
// credential or network is needed, and none is used. One server and one stateful stand-in, so tests run one at a time.
const PORT = 4329;

export default defineConfig({
  testDir: './e2e/auth',
  outputDir: 'test-results/auth',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  projects: [chromiumProject],
  webServer: {
    command: `node --import ./e2e/auth/fake-supabase.mjs node_modules/astro/bin/astro.mjs dev --config e2e/auth/astro.config.mjs --host 127.0.0.1 --port ${PORT} --ignore-lock`,
    url: `http://127.0.0.1:${PORT}/admin/login`,
    // A server already on this port would not have the stand-in loaded.
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      PUBLIC_SUPABASE_URL: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co',
      PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_only',
      SITE_URL: `http://127.0.0.1:${PORT}`,
      ASTRO_TELEMETRY_DISABLED: '1',
    },
  },
});
