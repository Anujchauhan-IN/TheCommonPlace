import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { createInlineSource } from '../src/server/excerpt-editor-actions';
import { emptyExcerptValues, saveExcerpt } from '../src/server/excerpt-records';

const migration=readFileSync(new URL('../supabase/migrations/20261130040300_excerpt_editor.sql',import.meta.url),'utf8');
const databaseTest=readFileSync(new URL('../supabase/tests/phase04_3.sql',import.meta.url),'utf8');
const editor=readFileSync(new URL('../src/components/admin/ExcerptEditor.astro',import.meta.url),'utf8');
const publicHeader=readFileSync(new URL('../src/components/SiteHeader.astro',import.meta.url),'utf8');
const adminLayout=readFileSync(new URL('../src/layouts/AdminLayout.astro',import.meta.url),'utf8');
const middleware=readFileSync(new URL('../src/server/request-middleware.ts',import.meta.url),'utf8');
const newRoute=readFileSync(new URL('../src/pages/admin/excerpts/new.astro',import.meta.url),'utf8');
const editRoute=readFileSync(new URL('../src/pages/admin/excerpts/[id]/edit.astro',import.meta.url),'utf8');

const target={id:'10000000-0000-4000-8000-000000000004',revision:null,draftRevision:null,mutationId:'10000000-0000-4000-8000-000000000009'};

function form(entries:Record<string,string|string[]>):FormData{const data=new FormData();for(const [key,value] of Object.entries(entries))for(const item of Array.isArray(value)?value:[value])data.append(key,item);return data;}
function excerptForm(overrides:Record<string,string|string[]>={}):FormData{return form({body:'Only the body is required. — Καλημέρα\n\nSecond paragraph.',title:'',slug:'',author_id:'',book_id:'',edition_id:'',topic_ids:[],chapter:'',page_reference:'',source_url:'',context:'',seo_title:'',seo_description:'',...overrides});}
function saveClient(rpcError:{code?:string;message:string}|null=null){
  const from=vi.fn(()=>{const result={data:[],error:null};const chain={select:()=>chain,eq:()=>chain,is:()=>chain,neq:()=>chain,limit:()=>Promise.resolve(result),then:(resolve:(value:unknown)=>unknown)=>Promise.resolve(result).then(resolve)};return chain;});
  const rpc=vi.fn(()=>Promise.resolve({data:rpcError?null:{id:'10000000-0000-4000-8000-000000000001',revision:1},error:rpcError}));
  return {client:{from,rpc} as unknown as SupabaseClient<Database>,rpc};
}

describe('Phase 04.3 excerpt editor',()=>{
  it('saves a Unicode multiline body-only excerpt as an atomic draft',async()=>{
    const {client,rpc}=saveClient();
    const result=await saveExcerpt(client,excerptForm(),target);
    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('admin_commit_working_draft',expect.objectContaining({p_body:'Only the body is required. — Καλημέρα\n\nSecond paragraph.',p_title:'',p_author_id:null,p_topic_ids:[]}));
  });

  it('preserves optional metadata and selections in the excerpt RPC',async()=>{
    const {client,rpc}=saveClient();
    const topic='10000000-0000-4000-8000-000000000002';
    await saveExcerpt(client,excerptForm({title:'A title',slug:'manual-slug',chapter:'II',page_reference:'p. 9',source_url:'https://example.com/source',context:'Editorial context',seo_title:'SEO title',seo_description:'SEO description',topic_ids:[topic]}),target);
    expect(rpc).toHaveBeenCalledWith('admin_commit_working_draft',expect.objectContaining({p_slug:'manual-slug',p_chapter:'II',p_context:'Editorial context',p_topic_ids:[topic]}));
  });

  it('preserves editor values while inline source creation automatically selects the saved record',async()=>{
    const values={...emptyExcerptValues(),body:'Keep this passage',title:'Keep this title'};
    const chain={select:()=>chain,eq:()=>chain,neq:()=>chain,limit:()=>Promise.resolve({data:[],error:null})};
    const rpc=vi.fn(()=>Promise.resolve({data:{id:'10000000-0000-4000-8000-000000000003'},error:null}));
    const client={from:()=>chain,rpc} as unknown as SupabaseClient<Database>;
    const result=await createInlineSource(client,'author',form({inline_author_name:'New author'}),values);
    expect(result.ok).toBe(true);expect(result.values.body).toBe('Keep this passage');expect(result.values.title).toBe('Keep this title');expect(result.values.author_id).toBe('10000000-0000-4000-8000-000000000003');
  });

  it('reports stale, unauthorized, and incompatible source failures without clearing entered content',async()=>{
    for(const error of [{code:'40001',message:'stale'},{code:'42501',message:'denied'},{code:'23503',message:'recycled'}]){
      const {client}=saveClient(error);const result=await saveExcerpt(client,excerptForm({title:'Preserved'}),{...target,revision:1});
      expect(result.ok).toBe(false);expect(result.values.title).toBe('Preserved');
    }
  });

  it('implements duplicate warnings, counts, preview, writing mode, unsaved warning and dependent editions',()=>{
    expect(editor).toContain('Possible duplicate');expect(editor).toContain('100,000 characters');expect(editor).toContain('Private reading preview');expect(editor).toContain('beforeunload');expect(editor).toContain('data-writing-mode');expect(editor).toContain('data-edition-message');expect(editor).toContain('has-js');expect(editor).toContain('Save draft');expect(newRoute).toContain("params.set('duplicates'");expect(editRoute).toContain("Astro.url.searchParams.get('duplicates')");
  });

  it('defines a narrowly granted atomic RPC with revisions, audit, source validation, and published-edit protection',()=>{
    expect(migration).toContain('function public.admin_save_excerpt');expect(migration).toContain('function public.admin_count_excerpt_duplicates');expect(migration).toContain('security invoker');expect(migration).toContain('private.is_admin_authorized()');expect(migration).toContain('for key share');expect(migration).toContain('delete from public.excerpt_topics');expect(migration).toContain('admin_record_source_revision');expect(migration).toContain("'excerpt.created'");expect(migration).toContain("status in ('published','scheduled')");expect(migration).toContain('grant execute on function public.admin_save_excerpt');expect(migration).toContain('grant execute on function public.admin_count_excerpt_duplicates');expect(migration).not.toContain('service_role');
  });

  it('keeps database verification authorization-complete and rollback-only',()=>{
    expect(databaseTest.trimStart()).toMatch(/^--[\s\S]*?begin;/i);expect(databaseTest.trimEnd()).toMatch(/rollback;$/i);expect(databaseTest).not.toMatch(/\bcommit\s*;/i);expect(databaseTest).toContain("'aal','aal1'");expect(databaseTest).toContain("'aal','aal2'");expect(databaseTest).toContain('anonymous RPC unexpectedly succeeded');expect(databaseTest).toContain('non-admin RPC unexpectedly succeeded');expect(databaseTest).toContain('administrator without active application session unexpectedly succeeded');expect(databaseTest).toContain('successful edit did not advance revision');expect(databaseTest).toContain('stale revision unexpectedly succeeded');expect(databaseTest).toContain('edition from another book unexpectedly succeeded');expect(databaseTest).toContain('published excerpt edit unexpectedly succeeded');expect(databaseTest).toContain('forced revision collision unexpectedly succeeded');expect(databaseTest).toContain('failed RPC left a partial topic change');expect(databaseTest).not.toMatch(/create\s+(temporary|temp)\s+table/i);expect(databaseTest).not.toMatch(/(update|delete from)\s+auth\./i);
  });

  it('shows Compose only from middleware-resolved authorization and never authenticates in layouts',()=>{
    expect(publicHeader).toContain('showCompose && <a class="header-compose"');expect(publicHeader).toContain('/admin/excerpts/new');expect(adminLayout).toContain('admin-compose-link');expect(adminLayout).not.toContain('authorizeAdministrator');expect(publicHeader).not.toContain('authorizeAdministrator');expect(middleware).toContain('context.locals.showAdministration = authorization.authorized');
  });
});
