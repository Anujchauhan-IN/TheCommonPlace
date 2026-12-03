import type { APIRoute } from 'astro';
import { configuredOrigin } from '../lib/seo';
import { loadSitemapRows, sitemapEntries, sitemapXml } from '../lib/sitemap';

const unavailable = () => new Response('Sitemap temporarily unavailable', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '300' } });

export const GET: APIRoute = async (context) => {
  const origin = configuredOrigin(context.url);
  if (!origin) return unavailable();
  try {
    const xml = sitemapXml(origin, sitemapEntries(await loadSitemapRows(context)));
    return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'no-store' } });
  } catch (error) {
    console.error('[sitemap]', error instanceof Error ? error.message : 'unknown error');
    return unavailable();
  }
};
