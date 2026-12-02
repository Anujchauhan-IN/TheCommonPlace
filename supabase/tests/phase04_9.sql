-- Manual, transaction-scoped Phase 04.9 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261202041010_content_export.sql.
-- Fixtures are uniquely marked, inserted inside the transaction, and the final ROLLBACK is mandatory. Both final counts must be 0.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('phase04_9.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_9.session_id',gen_random_uuid()::text,true);
select set_config('phase04_9.author_id',gen_random_uuid()::text,true);
select set_config('phase04_9.excerpt_id',gen_random_uuid()::text,true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_9.admin_id')::uuid and enabled) then
    raise exception 'phase04_9.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261202041010') then
    raise exception 'Phase 04.9 migration tracking row is missing';
  end if;
  if has_function_privilege('anon','public.admin_export_content()','EXECUTE') then raise exception 'anon unexpectedly has EXECUTE'; end if;
  if not has_function_privilege('authenticated','public.admin_export_content()','EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_9.admin_id')::uuid,current_setting('phase04_9.session_id')::uuid,now()+interval '30 minutes');
insert into public.authors(id,slug,name,deleted_at) values(current_setting('phase04_9.author_id')::uuid,'phase049-author','Phase049 Zoë — नमस्ते',now());
insert into public.excerpts(id,slug,body,status,author_id,classification,source_title,source_date_label,deleted_at)
values(current_setting('phase04_9.excerpt_id')::uuid,'phase049-excerpt',E'Phase049 first\n\n"second" paragraph','draft',current_setting('phase04_9.author_id')::uuid,'letter','Phase049 source','circa 1900',now());
insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision)
values(current_setting('phase04_9.excerpt_id')::uuid,'{"schema":1,"body":"Phase049 working text"}'::jsonb,1,nextval('private.working_draft_revision_seq'));
insert into public.content_revisions(entity_type,entity_id,revision,snapshot,actor_id,action)
values('excerpt',current_setting('phase04_9.excerpt_id')::uuid,1,'{"excerpt":{"body":"Phase049 earlier"}}'::jsonb,current_setting('phase04_9.admin_id')::uuid,'created');

set local role anon;
do $$
begin
  begin perform public.admin_export_content(); raise exception 'anonymous export unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('phase04_9.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_9.session_id')),
    jsonb_build_object('sub',current_setting('phase04_9.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    begin perform public.admin_export_content(); raise exception 'unauthorized export unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_9.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_9.session_id')
)::text,true);
set local role authenticated;

do $$
declare
  data jsonb := public.admin_export_content();
  v_excerpt text := current_setting('phase04_9.excerpt_id'); v_author text := current_setting('phase04_9.author_id');
  t text; n bigint; e jsonb;
begin
  -- Every exported table is complete, including recycled rows.
  foreach t in array array['authors','books','book_authors','editions','topics','excerpts','excerpt_topics','excerpt_working_drafts','content_revisions',
    'homepage_sections','homepage_selections','site_settings','navigation_items','pages','redirects','submissions','content_reports'] loop
    execute format('select count(*) from public.%I',t) into n;
    if jsonb_array_length(data->t) is distinct from n then raise exception 'export of % is incomplete',t; end if;
  end loop;
  if (select count(*) from jsonb_object_keys(data)) <> 17 then raise exception 'unexpected export sections'; end if;
  select item into e from jsonb_array_elements(data->'excerpts') item where item->>'id'=v_excerpt;
  if e->>'author_id' <> v_author or e->>'classification' <> 'letter' or e->>'source_title' <> 'Phase049 source' or e->>'source_date_label' <> 'circa 1900'
    or e->>'status' <> 'draft' or e->>'deleted_at' is null or e->>'body' <> E'Phase049 first\n\n"second" paragraph' then raise exception 'excerpt record is not preserved'; end if;
  if not exists(select 1 from jsonb_array_elements(data->'authors') a where a->>'id'=v_author and a->>'name'='Phase049 Zoë — नमस्ते') then raise exception 'Unicode text was not preserved'; end if;
  if not exists(select 1 from jsonb_array_elements(data->'excerpt_working_drafts') w where w->>'excerpt_id'=v_excerpt and w->'snapshot'->>'body'='Phase049 working text') then raise exception 'working draft is missing'; end if;
  if not exists(select 1 from jsonb_array_elements(data->'content_revisions') r where r->>'entity_id'=v_excerpt and r->>'action'='created' and r->'snapshot'->'excerpt'->>'body'='Phase049 earlier') then raise exception 'revision is missing'; end if;
  if exists(select 1 from jsonb_array_elements(data->'content_revisions') r where r ? 'actor_id') then raise exception 'revision authors were exported'; end if;
  if position(current_setting('phase04_9.admin_id') in data::text) > 0 or position(current_setting('phase04_9.session_id') in data::text) > 0 then raise exception 'an account or session identifier was exported'; end if;
end $$;
reset role;

rollback;

select
  (select count(*) from public.excerpts where slug::text like 'phase049-%') as leftover_excerpts,
  (select count(*) from public.authors where slug::text like 'phase049-%') as leftover_sources;
