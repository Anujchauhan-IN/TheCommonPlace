import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { emptySourceValues, saveSourceRecord, sourceCollections } from '../src/server/source-records';

const migration=readFileSync(new URL('../supabase/migrations/20261130040100_source_record_management.sql',import.meta.url),'utf8');
const databaseTest=readFileSync(new URL('../supabase/tests/phase04_2.sql',import.meta.url),'utf8');

function clientForSave(){
  const rpc=vi.fn(()=>Promise.resolve({data:{id:'10000000-0000-4000-8000-000000000001'},error:null}));
  const chain={select:()=>chain,eq:()=>chain,neq:()=>chain,limit:()=>Promise.resolve({data:[],error:null})};
  return {client:{from:()=>chain,rpc} as unknown as SupabaseClient<Database>,rpc};
}
function form(entries:Record<string,string|string[]>):FormData{const data=new FormData();for(const [key,value] of Object.entries(entries)){for(const item of Array.isArray(value)?value:[value])data.append(key,item);}return data;}

describe('Phase 04.2 source record management',()=>{
  it('defines all four source collections and keeps optional fields blank by default',()=>{
    expect(sourceCollections).toEqual(['authors','books','editions','topics']);
    expect(emptySourceValues('authors').biography).toBe('');
    expect(emptySourceValues('books').author_ids).toEqual([]);
    expect(emptySourceValues('editions').source_url).toBe('');
  });

  it('generates a safe slug and preserves optional author metadata',async()=>{
    const {client,rpc}=clientForSave();
    const result=await saveSourceRecord(client,'authors',form({name:'Émilie du Châtelet',slug:'',birth_year:'',death_year:'',lifespan_label:'',biography:''}),null,null);
    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('admin_save_author',expect.objectContaining({p_slug:'emilie-du-chatelet',p_birth_year:null,p_biography:null}));
  });

  it('rejects duplicate ordered book authors before an RPC write',async()=>{
    const {client,rpc}=clientForSave();
    const author='10000000-0000-4000-8000-000000000002';
    const result=await saveSourceRecord(client,'books',form({title:'A work',slug:'a-work',work_type:'book',publication_year:'',original_title:'',date_label:'',description:'',author_ids:[author,author]}),null,null);
    expect(result.ok).toBe(false);
    expect(result.fieldErrors?.author_ids).toBeDefined();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('prepares atomic concurrency, revision, audit, redirect and recycle RPCs',()=>{
    for(const fn of ['admin_save_author','admin_save_book','admin_save_edition','admin_save_topic','admin_set_source_recycled'])expect(migration).toContain(`function public.${fn}`);
    expect(migration).toContain("errcode='40001'");
    expect(migration).toContain("offset 50");
    expect(migration).toContain('insert into public.content_revisions');
    expect(migration).toContain('insert into public.admin_activity');
    expect(migration).toContain('update public.redirects set new_path = p_new_path where new_path = p_old_path');
    expect(migration).toContain("raise exception 'author has dependencies'");
    expect(migration).toContain('for key share');
    expect(migration).toContain('for update');
    expect(migration).toContain('public.homepage_selections where author_id=p_id');
    expect(migration).toContain("values('20261130040100','source record management transactions')");
    expect(migration).not.toMatch(/grant\s+(insert|update|delete|all)[^;]+\s+to\s+anon/i);
    expect(migration).not.toContain('service_role');
  });

  it('keeps database verification isolated, authorization-complete and rollback-only',()=>{
    expect(databaseTest.trimStart()).toMatch(/^--[\s\S]*?begin;/i);
    expect(databaseTest.trimEnd()).toMatch(/rollback;$/i);
    expect(databaseTest).not.toMatch(/\bcommit\s*;/i);
    expect(databaseTest).toContain("set local role anon");
    expect(databaseTest).toContain("'aal','aal1'");
    expect(databaseTest).toContain("current_setting('phase04.non_admin_id')");
    expect(databaseTest).toContain("'aal','aal2'");
    expect(databaseTest).toContain('exception when serialization_failure');
    expect(databaseTest).toContain('forced revision collision unexpectedly succeeded');
    expect(databaseTest).toContain("select set_config('phase04.suffix',replace(gen_random_uuid()::text,'-',''),true)");
    expect(databaseTest).toContain("select set_config('phase04.book_id'");
    expect(databaseTest).not.toMatch(/create\s+(temporary|temp)\s+table/i);
    expect(databaseTest).not.toContain('phase04_sources');
    expect(databaseTest).not.toMatch(/(update|delete from)\s+auth\./i);
  });
});
