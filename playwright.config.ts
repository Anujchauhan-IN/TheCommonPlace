import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Chromium only (operator decision, 8 December 2026). On Android/Alpine the system build is used.
const SYSTEM_CHROMIUM = '/usr/bin/chromium';
export const chromiumProject = {
  name: 'chromium',
  use: {
    ...devices['Desktop Chrome'],
    ...(existsSync(SYSTEM_CHROMIUM) ? { launchOptions: { executablePath: SYSTEM_CHROMIUM, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] } } : {}),
  },
};

export default defineConfig({
  testDir: './e2e',
  // The administrator sign-in tests have their own server and configuration (playwright.signin.config.ts).
  testIgnore: 'auth/**',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4321',
    trace: 'on-first-retry',
  },
  projects: [chromiumProject],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1',
    url: 'http://127.0.0.1:4321',
    reuseExistingServer: !process.env.CI,
  },
});
