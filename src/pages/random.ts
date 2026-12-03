import type { APIRoute } from 'astro';
import { loadPublicArchive } from '../lib/content-repository';
import { createPublicSupabaseClient } from '../server/supabase';

const redirect = (location: string) => new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

/** One random published passage, other than `not` where another exists. */
export const GET: APIRoute = async (context) => {
  const exclude = context.url.searchParams.get('not')?.slice(0, 120) || undefined;
  const client = createPublicSupabaseClient(context);
  let slug: string | undefined;
  if (client) {
    const { data, error } = await client.rpc('random_excerpt', exclude ? { p_exclude: exclude } : {});
    if (error) return new Response('A random passage is temporarily unavailable.', { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '60' } });
    slug = data ?? undefined;
  } else {
    const { excerpts } = await loadPublicArchive(context);
    const others = excerpts.filter((item) => item.slug !== exclude);
    const pool = others.length ? others : excerpts;
    slug = pool[Math.floor(Math.random() * pool.length)]?.slug;
  }
  return redirect(slug ? `/excerpts/${encodeURIComponent(slug)}` : '/excerpts');
};
