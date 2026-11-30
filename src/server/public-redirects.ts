import type { APIContext } from 'astro';
import { createPublicSupabaseClient } from './supabase';

export async function resolvePublicRedirect(context: APIContext, oldPath: string): Promise<string | null> {
  const client=createPublicSupabaseClient(context);
  if(!client)return null;
  const {data,error}=await client.from('redirects').select('new_path').eq('old_path',oldPath).maybeSingle();
  if(error||!data)return null;
  const target=data.new_path;
  return target.startsWith('/')&&!target.startsWith('//')&&!target.includes('://')?target:null;
}
