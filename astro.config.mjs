import cloudflare from '@astrojs/cloudflare';
import { createAstroConfig } from './astro.config.shared.mjs';

export default createAstroConfig(cloudflare({ imageService: 'passthrough' }));
