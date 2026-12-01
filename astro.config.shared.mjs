import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

export function createAstroConfig(adapter) {
  return defineConfig({
    output: 'server',
    adapter,
    integrations: [react()],
    vite: {
      plugins: [tailwindcss()],
      // Astro inlines small component scripts below this limit; inline scripts are
      // blocked by the `script-src 'self'` CSP, so always emit same-origin files.
      build: { assetsInlineLimit: 0 },
    },
  });
}
