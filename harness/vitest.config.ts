import { getViteConfig } from 'astro/config';

// Component-level browser checks. Run with `npm run test:browser` (builds first).
export default getViteConfig(
  { test: { include: ['harness/**/*.browser.ts'], environment: 'node', testTimeout: 90_000, hookTimeout: 90_000, fileParallelism: false } },
  { configFile: 'astro.config.local.mjs' },
);
