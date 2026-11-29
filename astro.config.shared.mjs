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
    },
  });
}
