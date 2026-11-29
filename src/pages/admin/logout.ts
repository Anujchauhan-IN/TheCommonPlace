import type { APIRoute } from 'astro';
import { createRequestSupabaseClient } from '../../server/supabase';
import { verifyCsrfToken, verifySameOrigin } from '../../server/security';
export const POST: APIRoute = async (context) => { const form=await context.request.formData(); if(!verifySameOrigin(context)||!verifyCsrfToken(context,form.get('csrf'))) return new Response('Forbidden',{status:403,headers:{'cache-control':'private, no-store'}}); const supabase=createRequestSupabaseClient(context); if(supabase){await supabase.rpc('revoke_admin_session');await supabase.auth.signOut();} return context.redirect('/admin/login',303); };
