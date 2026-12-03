-- Manual, transaction-scoped Phase 05.3 verification. No migration: site settings use the existing tables and policies.
-- Replace the UUID below with the existing enabled administrator Auth user ID. The final ROLLBACK is mandatory.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('p053.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('p053.session_id',gen_random_uuid()::text,true);
insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('p053.admin_id')::uuid,current_setting('p053.session_id')::uuid,now()+interval '30 minutes');
select set_config('p053.settings_revision',(select revision::text from public.site_settings where id=1),true);
select set_config('p053.page_revision',(select revision::text from public.pages where slug='about'),true);

-- Anonymous readers can read but never write.
set local role anon;
do $$ begin
  perform 1 from public.site_settings; perform 1 from public.pages;
  begin update public.site_settings set brand='P053' where id=1; raise exception 'anonymous settings update unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin update public.pages set body='P053' where slug='about'; raise exception 'anonymous page update unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- An AAL1 session changes no row.
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('p053.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('p053.session_id'))::text,true);
set local role authenticated;
do $$ declare v_count integer; begin
  update public.site_settings set brand='P053' where id=1; get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'AAL1 settings update changed a row'; end if;
  update public.pages set body='P053' where slug='about'; get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'AAL1 page update changed a row'; end if;
end $$;
reset role;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('p053.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('p053.session_id'))::text,true);
set local role authenticated;
do $$ declare v_count integer; v_settings bigint := current_setting('p053.settings_revision'); v_page bigint := current_setting('p053.page_revision'); begin
  update public.site_settings set brand='P053 brand', contact_email=null where id=1 and revision=v_settings; get diagnostics v_count = row_count;
  if v_count <> 1 then raise exception 'administrator settings update failed'; end if;
  update public.site_settings set brand='P053 stale' where id=1 and revision=v_settings; get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'stale settings update changed a row'; end if;
  update public.pages set body='P053 text' where slug='about' and revision=v_page; get diagnostics v_count = row_count;
  if v_count <> 1 then raise exception 'administrator page update failed'; end if;
  update public.pages set body='P053 stale' where slug='about' and revision=v_page; get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'stale page update changed a row'; end if;
  insert into public.admin_activity(actor_id,action,entity_type,metadata)
  values(current_setting('p053.admin_id')::uuid,'settings.saved','settings','{"section":"p053"}');
end $$;
reset role;
select 'phase05_3 checks passed' as result;
rollback;

select count(*) as leftover_p053_rows from (
  select 1 from public.site_settings where brand like 'P053%' union all select 1 from public.pages where body like 'P053%'
  union all select 1 from public.admin_activity where metadata->>'section'='p053'
) x;
