import type { APIRoute } from 'astro';
import { configuredOrigin } from '../lib/seo';

// Search and saved pages stay crawlable so that their noindex directive can be read.
// These rules are not access control.
export const GET: APIRoute = ({ url }) => {
  const origin = configuredOrigin(url);
  const lines = ['User-agent: *', 'Disallow: /admin', 'Disallow: /api/', 'Disallow: /random', ...(origin ? ['', `Sitemap: ${origin}/sitemap.xml`] : [])];
  return new Response(`${lines.join('\n')}\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
};
