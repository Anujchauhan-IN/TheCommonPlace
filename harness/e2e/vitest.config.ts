import { defineConfig } from 'vitest/config';

// Authenticated tests against `npm run dev`. Serial: one saved session whose tokens rotate.
export default defineConfig({
  test: { include: ['harness/e2e/**/*.e2e.ts'], environment: 'node', testTimeout: 240_000, hookTimeout: 400_000, fileParallelism: false, retry: 0, disableConsoleIntercept: true },
});
