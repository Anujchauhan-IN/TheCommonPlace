import node from '@astrojs/node';
import { createAstroConfig } from './astro.config.shared.mjs';

export default createAstroConfig(node({ mode: 'standalone' }));
