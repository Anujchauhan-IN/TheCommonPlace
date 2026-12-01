-- Manual, transaction-scoped verification for excerpt classification and standalone attribution.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run only after applying 20261201040310_excerpt_classification_attribution.sql.
-- Every fixture is uniquely named and the final ROLLBACK is mandatory.
begin;

select set_config('phase04_3b.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_3b.session_id',gen_random_uuid()::text,true);
select set_config('phase04_3b.suffix',replace(gen_random_uuid()::text,'-',''),true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_3b.admin_id')::uuid and enabled) then
    raise exception 'phase04_3b.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261201040310') then
    raise exception 'classification migration tracking row is missing';
  end if;
  if has_function_privilege('anon','public.admin_save_excerpt_v2(uuid,bigint,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text,public.excerpt_classification,text,text)','EXECUTE') then raise exception 'anon unexpectedly has EXECUTE'; end if;
  if not has_function_privilege('authenticated','public.admin_save_excerpt_v2(uuid,bigint,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text,public.excerpt_classification,text,text)','EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_3b.admin_id')::uuid,current_setting('phase04_3b.session_id')::uuid,now()+interval '30 minutes');

select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$ begin
  begin
    perform public.admin_save_excerpt_v2(null,null,'denied-anonymous-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'anonymous RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal2','session_id',gen_random_uuid())::text,true);
set local role authenticated;
do $$ begin
  begin
    perform public.admin_save_excerpt_v2(null,null,'denied-non-admin-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'non-admin RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('phase04_3b.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_3b.session_id'))::text,true);
set local role authenticated;
do $$ begin
  begin
    perform public.admin_save_excerpt_v2(null,null,'denied-aal1-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'aal1 RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('phase04_3b.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())::text,true);
set local role authenticated;
do $$ begin
  begin
    perform public.admin_save_excerpt_v2(null,null,'denied-inactive-session-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'inactive-session RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('phase04_3b.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_3b.session_id'))::text,true);
set local role authenticated;

-- Standalone source: no author, book or edition. Unspecified classification is NULL.
select set_config('phase04_3b.excerpt_id',(
  public.admin_save_excerpt_v2(null,null,'phase-04-3b-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,null,'  ',null)
).id::text,true);
do $$ begin
  if exists(select 1 from public.excerpts where id=current_setting('phase04_3b.excerpt_id')::uuid and (classification is not null or source_title is not null or source_date_label is not null or status<>'draft')) then
    raise exception 'unspecified values were not stored as NULL draft';
  end if;
end $$;

select public.admin_save_excerpt_v2(current_setting('phase04_3b.excerpt_id')::uuid,1,'phase-04-3b-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,'speech',' An address ','1863');
do $$ begin
  if not exists(select 1 from public.excerpts where id=current_setting('phase04_3b.excerpt_id')::uuid and classification='speech' and source_title='An address' and source_date_label='1863' and book_id is null and revision=2) then
    raise exception 'classification or attribution was not saved';
  end if;
  if not exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=current_setting('phase04_3b.excerpt_id')::uuid and revision=2
    and snapshot->'excerpt'->>'classification'='speech' and snapshot->'excerpt'->>'source_title'='An address') then
    raise exception 'revision snapshot is missing the new fields';
  end if;
end $$;

-- The earlier function remains usable and leaves the new columns untouched.
select public.admin_save_excerpt(current_setting('phase04_3b.excerpt_id')::uuid,2,'phase-04-3b-'||current_setting('phase04_3b.suffix'),null,'Body two',null,null,null,'{}',null,null,null,null,null,null);
do $$ begin
  if not exists(select 1 from public.excerpts where id=current_setting('phase04_3b.excerpt_id')::uuid and classification='speech' and source_title='An address' and revision=3) then
    raise exception 'earlier function changed the new columns';
  end if;
end $$;

do $$ begin
  begin
    perform public.admin_save_excerpt_v2(current_setting('phase04_3b.excerpt_id')::uuid,1,'stale-'||current_setting('phase04_3b.suffix'),null,'Stale',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'stale revision unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_save_excerpt_v2(current_setting('phase04_3b.excerpt_id')::uuid,3,'long-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,null,repeat('x',301),null);
    raise exception 'over-length source title unexpectedly succeeded';
  exception when check_violation then null;
  end;
  begin
    perform public.admin_save_excerpt_v2(current_setting('phase04_3b.excerpt_id')::uuid,3,'enum-'||current_setting('phase04_3b.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null,'novel',null,null);
    raise exception 'unknown classification unexpectedly succeeded';
  exception when invalid_text_representation then null;
  end;
  if (select revision from public.excerpts where id=current_setting('phase04_3b.excerpt_id')::uuid)<>3 then raise exception 'failed writes changed the excerpt'; end if;
end $$;

update public.excerpts set status='published',publish_at=now(),first_published_at=now() where id=current_setting('phase04_3b.excerpt_id')::uuid;
do $$ begin
  begin
    perform public.admin_save_excerpt_v2(current_setting('phase04_3b.excerpt_id')::uuid,(select revision from public.excerpts where id=current_setting('phase04_3b.excerpt_id')::uuid),'published-'||current_setting('phase04_3b.suffix'),null,'Unsafe',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'published excerpt edit unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
end $$;

reset role;
rollback;
