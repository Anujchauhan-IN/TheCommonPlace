import type { APIContext } from 'astro';
import { createPublicSupabaseClient } from './supabase';

/** The saved target for a former address, and only while that target is public. */
export async function resolvePublicRedirect(context: APIContext, oldPath: string, isPublic: (slug: string) => boolean | Promise<boolean>): Promise<string | null> {
  const client=createPublicSupabaseClient(context);
  if(!client)return null;
  const {data,error}=await client.from('redirects').select('new_path').eq('old_path',oldPath).maybeSingle();
  if(error||!data)return null;
  const target=data.new_path;
  const section=oldPath.slice(0,oldPath.lastIndexOf('/')+1);
  const slug=target.slice(section.length);
  return target.startsWith(section)&&!slug.includes('/')&&await isPublic(slug)?target:null;
}
