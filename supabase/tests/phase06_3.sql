-- Manual, transaction-scoped verification of co-author eligibility for the author spotlight.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261203080110_spotlight_coauthors.sql.
-- The saved homepage is rearranged inside the transaction only; the final ROLLBACK is mandatory. The final count must be 0.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('s3.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('s3.session_id',gen_random_uuid()::text,true);
select set_config('s3.m','zzspot'||substr(replace(gen_random_uuid()::text,'-',''),1,10),true);
select set_config('s3.'||name,gen_random_uuid()::text,true)
from unnest(array['first','second','other','book','shared','shared2','overridden']) as name;

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('s3.admin_id')::uuid and enabled) then
    raise exception 's3.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261203080110') then
    raise exception 'spotlight migration tracking row is missing';
  end if;
  if (select prosecdef from pg_proc where oid='public.admin_save_homepage(jsonb)'::regprocedure) then raise exception 'the function must stay security invoker'; end if;
  if has_function_privilege('anon','public.admin_save_homepage(jsonb)','EXECUTE') then raise exception 'anon unexpectedly has EXECUTE'; end if;
  if not has_function_privilege('authenticated','public.admin_save_homepage(jsonb)','EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('s3.admin_id')::uuid,current_setting('s3.session_id')::uuid,now()+interval '30 minutes');
insert into public.authors(id,slug,name)
select current_setting('s3.'||k)::uuid, current_setting('s3.m')||'-'||k, current_setting('s3.m')||' '||k from unnest(array['first','second','other']) k;
insert into public.books(id,slug,title) values(current_setting('s3.book')::uuid,current_setting('s3.m')||'-book',current_setting('s3.m')||' Book');
insert into public.book_authors(book_id,author_id,position) values
  (current_setting('s3.book')::uuid,current_setting('s3.first')::uuid,0),(current_setting('s3.book')::uuid,current_setting('s3.second')::uuid,1);
-- Two passages of a co-authored work, and one explicitly attributed to someone else.
insert into public.excerpts(id,slug,body,status,book_id,author_id,publish_at,first_published_at)
select current_setting('s3.'||k)::uuid, current_setting('s3.m')||'-'||k, 'passage '||k, 'published', current_setting('s3.book')::uuid,
  case when k='overridden' then current_setting('s3.other')::uuid end, now()-interval '1 day', now()-interval '1 day'
from unnest(array['shared','shared2','overridden']) k;

-- Every section as saved, but with the author spotlight replaced and the other sections emptied.
create function pg_temp.s3(p_author uuid, p_ids uuid[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('key',k.key,'revision',s.revision,'enabled',true,
    'entity_id',case k.key when 'author' then p_author end,
    'excerpt_ids',to_jsonb(case k.key when 'author' then p_ids else '{}'::uuid[] end)) order by k.n)
  from unnest(array['recent','featured','long-reading','author','bookshelf']) with ordinality as k(key,n)
  join public.homepage_sections s on s.section_key=k.key
$$;
create function pg_temp.refused(p_payload jsonb, p_label text) returns void language plpgsql as $$
begin
  begin
    perform public.admin_save_homepage(p_payload);
  exception when check_violation then return;
  end;
  raise exception '% unexpectedly succeeded',p_label;
end $$;
grant execute on function pg_temp.s3(uuid,uuid[]), pg_temp.refused(jsonb,text) to authenticated;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('s3.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('s3.session_id'))::text,true),
       set_config('request.jwt.claim.sub',current_setting('s3.admin_id'),true);
set local role authenticated;
do $$
declare
  v_first uuid := current_setting('s3.first')::uuid;
  v_second uuid := current_setting('s3.second')::uuid;
  v_other uuid := current_setting('s3.other')::uuid;
  v_shared uuid := current_setting('s3.shared')::uuid;
  v_shared2 uuid := current_setting('s3.shared2')::uuid;
  v_over uuid := current_setting('s3.overridden')::uuid;
  v_section uuid;
begin
  select id into v_section from public.homepage_sections where section_key='author';

  perform public.admin_save_homepage(pg_temp.s3(v_second, array[v_shared]));
  if (select count(*) from public.homepage_selections where section_id=v_section and (author_id=v_second or excerpt_id=v_shared)) <> 2 then
    raise exception 'the second co-author was not saved';
  end if;
  -- Adding to an unchanged spotlight takes the other check.
  perform public.admin_save_homepage(pg_temp.s3(v_second, array[v_shared,v_shared2]));
  perform pg_temp.refused(pg_temp.s3(v_second, array[v_shared,v_over]), 'a passage attributed to someone else');
  perform public.admin_save_homepage(pg_temp.s3(v_first, array[v_shared]));
  perform pg_temp.refused(pg_temp.s3(v_other, array[v_shared]), 'a passage the author did not write');
  perform public.admin_save_homepage(pg_temp.s3(v_other, array[v_over]));
  -- An explicit attribution replaces the work's authors.
  perform pg_temp.refused(pg_temp.s3(v_second, array[v_over]), 'a co-author of an explicitly attributed passage');
  begin
    perform public.admin_save_homepage(pg_temp.s3(null, array[v_shared]));
    raise exception 'passages without a chosen author unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
end $$;
reset role;

select 'co-author spotlight checks passed' as result;
rollback;

select count(*) as leftover_zzspot_rows from (
  select 1 from public.excerpts where slug::text like 'zzspot%' union all select 1 from public.authors where slug::text like 'zzspot%'
  union all select 1 from public.books where slug::text like 'zzspot%'
) x;
