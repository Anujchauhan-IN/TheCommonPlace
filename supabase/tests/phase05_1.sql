-- Manual, transaction-scoped Phase 05.1 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261202050110_homepage_and_redirects.sql.
-- The saved homepage is rearranged inside the transaction only; the final ROLLBACK is mandatory. The final count must be 0.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('p051.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('p051.session_id',gen_random_uuid()::text,true);
select set_config('p051.live',gen_random_uuid()::text,true);
select set_config('p051.live2',gen_random_uuid()::text,true);
select set_config('p051.draft',gen_random_uuid()::text,true);
select set_config('p051.author',gen_random_uuid()::text,true);
select set_config('p051.book',gen_random_uuid()::text,true);
select set_config('p051.topic',gen_random_uuid()::text,true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('p051.admin_id')::uuid and enabled) then
    raise exception 'p051.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261202050110') then
    raise exception 'Phase 05.1 migration tracking row is missing';
  end if;
  if has_function_privilege('anon','public.admin_save_homepage(jsonb)','EXECUTE') then raise exception 'anon unexpectedly has EXECUTE'; end if;
  if not has_function_privilege('authenticated','public.admin_save_homepage(jsonb)','EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('p051.admin_id')::uuid,current_setting('p051.session_id')::uuid,now()+interval '30 minutes');
insert into public.authors(id,slug,name) values(current_setting('p051.author')::uuid,'p051-author','P051 Author');
insert into public.books(id,slug,title) values(current_setting('p051.book')::uuid,'p051-book','P051 Book');
insert into public.book_authors(book_id,author_id,position) values(current_setting('p051.book')::uuid,current_setting('p051.author')::uuid,0);
insert into public.topics(id,slug,name) values(current_setting('p051.topic')::uuid,'p051-topic','P051 Topic');
-- The first passage names the author itself; belonging to the author's book would not be enough.
insert into public.excerpts(id,slug,body,status,book_id,author_id,publish_at,first_published_at) values
  (current_setting('p051.live')::uuid,'p051-live','P051 live passage','published',current_setting('p051.book')::uuid,current_setting('p051.author')::uuid,now()-interval '1 day',now()-interval '1 day'),
  (current_setting('p051.live2')::uuid,'p051-live-two','P051 second passage','published',null,null,now()-interval '1 day',now()-interval '1 day');
insert into public.excerpts(id,slug,body,status) values(current_setting('p051.draft')::uuid,'p051-draft','P051 draft passage','draft');
insert into public.excerpt_topics(excerpt_id,topic_id) values(current_setting('p051.live')::uuid,current_setting('p051.topic')::uuid);

-- Builds the whole payload from the current revisions.
create function pg_temp.p051(p_featured uuid[], p_long uuid[], p_author uuid, p_author_ids uuid[], p_book uuid default null, p_book_ids uuid[] default '{}')
returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('key',k.key,'revision',s.revision,'enabled',true,
    'entity_id',case k.key when 'author' then p_author when 'bookshelf' then p_book end,
    'excerpt_ids',to_jsonb(case k.key when 'featured' then p_featured when 'long-reading' then p_long when 'author' then p_author_ids when 'bookshelf' then p_book_ids else '{}'::uuid[] end)) order by k.n)
  from unnest(array['recent','featured','long-reading','author','bookshelf']) with ordinality as k(key,n)
  join public.homepage_sections s on s.section_key=k.key
$$;
create function pg_temp.refused(p_payload jsonb, p_code text, p_label text) returns void language plpgsql as $$
begin
  begin
    perform public.admin_save_homepage(p_payload);
  exception when others then
    if sqlstate <> p_code then raise exception '% raised % (%), expected %',p_label,sqlstate,sqlerrm,p_code; end if;
    return;
  end;
  raise exception '% unexpectedly succeeded',p_label;
end $$;
grant execute on function pg_temp.p051(uuid[],uuid[],uuid,uuid[],uuid,uuid[]), pg_temp.refused(jsonb,text,text) to anon, authenticated;

-- Anonymous, non-administrator, AAL1 and inactive-session callers are denied.
set local role anon;
do $$ begin
  begin perform public.admin_save_homepage('[]'); raise exception 'anonymous save unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('p051.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('p051.session_id')),
    jsonb_build_object('sub',current_setting('p051.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    perform pg_temp.refused('[]'::jsonb,'42501','unauthorized save');
    reset role;
  end loop;
end $$;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('p051.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('p051.session_id'))::text,true);
set local role authenticated;

-- Start from an empty curated homepage (rolled back at the end).
do $$ begin perform public.admin_save_homepage(pg_temp.p051('{}','{}',null,'{}')); end $$;

do $$
declare
  v_live uuid := current_setting('p051.live'); v_two uuid := current_setting('p051.live2'); v_draft uuid := current_setting('p051.draft');
  v_author uuid := current_setting('p051.author'); v_book uuid := current_setting('p051.book');
  v_stale jsonb; v_order text; v_count integer;
begin
  v_stale := pg_temp.p051('{}','{}',null,'{}');
  perform public.admin_save_homepage(pg_temp.p051(array[v_two],'{}',v_author,array[v_live],v_book,'{}'));
  select string_agg(section_key, ',' order by position) into v_order from public.homepage_sections where section_key <> 'subject';
  if v_order <> 'recent,featured,long-reading,author,bookshelf' then raise exception 'order not saved: %',v_order; end if;
  select count(*) into v_count from public.homepage_selections h join public.homepage_sections s on s.id=h.section_id where s.section_key <> 'subject';
  if v_count <> 4 then raise exception 'expected 4 selection rows, found %',v_count; end if;

  update public.excerpts set author_id=null where id=v_live;
  perform pg_temp.refused(pg_temp.p051(array[v_two],'{}',v_author,array[v_live],v_book,'{}'),'23514','saved passage that only belongs to the author''s book');
  update public.excerpts set author_id=v_author where id=v_live;

  perform pg_temp.refused(v_stale,'40001','stale save');
  perform pg_temp.refused(pg_temp.p051(array[v_two],array[v_two],null,'{}'),'23505','duplicate placement');
  perform pg_temp.refused(pg_temp.p051(array[v_draft],'{}',null,'{}'),'23514','unpublished placement');
  perform pg_temp.refused(pg_temp.p051('{}','{}',v_author,array[v_two]),'23514','passage by another author');
  perform pg_temp.refused(pg_temp.p051('{}','{}',null,array[v_live]),'22023','passages without an author');
  perform pg_temp.refused(pg_temp.p051('{}','{}',null,'{}',v_book,array[v_two]),'23514','passage from another book');
  perform pg_temp.refused(pg_temp.p051(array(select gen_random_uuid() from generate_series(1,7)),'{}',null,'{}'),'22023','seven passages');

  -- A saved placement survives unpublishing and further saves, but cannot be newly made elsewhere.
  update public.excerpts set status='unpublished' where id=v_two;
  perform public.admin_save_homepage(pg_temp.p051(array[v_two],'{}',v_author,array[v_live]));
  if not exists(select 1 from public.homepage_selections where excerpt_id=v_two) then raise exception 'saved placement was removed'; end if;
  perform pg_temp.refused(pg_temp.p051('{}',array[v_two],v_author,array[v_live]),'23514','moving an unpublished placement');
  begin
    insert into public.homepage_selections(section_id,position,excerpt_id) select id,9000,v_two from public.homepage_sections where section_key='long-reading';
    raise exception 'duplicate row unexpectedly succeeded';
  exception when unique_violation then null; end;
end $$;

reset role;
set local role anon;
do $$ begin
  if exists(select 1 from public.homepage_selections where excerpt_id=current_setting('p051.live2')::uuid) then raise exception 'hidden placement is public'; end if;
  if not exists(select 1 from public.homepage_selections where excerpt_id=current_setting('p051.live')::uuid) then raise exception 'visible placement is missing'; end if;
end $$;
reset role;
set local role authenticated;

-- Redirects.
do $$
declare
  v_live uuid := current_setting('p051.live'); v_two uuid := current_setting('p051.live2'); v_draft uuid := current_setting('p051.draft');
  v_target text;
begin
  update public.excerpts set slug='p051-draft-renamed' where id=v_draft;
  if exists(select 1 from public.redirects where old_path like '/excerpts/p051-draft%') then raise exception 'never-public draft created a redirect'; end if;

  -- Previously public, currently unpublished: A -> B -> C collapses, and returning to A removes the loop.
  update public.excerpts set slug='p051-two-b' where id=v_two;
  update public.excerpts set slug='p051-two-c' where id=v_two;
  if (select count(*) from public.redirects where new_path='/excerpts/p051-two-c') <> 2 then raise exception 'chain was not collapsed'; end if;
  begin update public.excerpts set slug='p051-live-two' where id=v_draft; raise exception 'another record took a redirected address';
  exception when unique_violation then null; end;
  begin insert into public.excerpts(id,slug,body,status) values(gen_random_uuid(),'p051-two-b','P051','draft'); raise exception 'a new record took a redirected address';
  exception when unique_violation then null; end;
  update public.excerpts set slug='p051-live-two' where id=v_two;
  if exists(select 1 from public.redirects where old_path='/excerpts/p051-live-two') then raise exception 'live address still redirects'; end if;
  if (select count(*) from public.redirects where new_path='/excerpts/p051-live-two') <> 2 then raise exception 'former addresses were not repointed'; end if;

  update public.authors set slug='p051-author-b' where id=current_setting('p051.author')::uuid;
  update public.books set slug='p051-book-b' where id=current_setting('p051.book')::uuid;
  update public.topics set slug='p051-topic-b' where id=current_setting('p051.topic')::uuid;
  foreach v_target in array array['/authors/p051-author','/books/p051-book','/topics/p051-topic'] loop
    if not exists(select 1 from public.redirects where old_path=v_target and new_path=v_target||'-b') then raise exception 'missing redirect for %',v_target; end if;
  end loop;
end $$;

-- The existing source save function records through the same rule, including a return to the former address.
do $$
declare v_record public.authors;
begin
  select * into v_record from public.authors where id=current_setting('p051.author')::uuid;
  v_record := public.admin_save_author(v_record.id,v_record.revision,v_record.name,'p051-author-c',null,null,null,null);
  v_record := public.admin_save_author(v_record.id,v_record.revision,v_record.name,'p051-author',null,null,null,null);
  if exists(select 1 from public.redirects where old_path='/authors/p051-author')
    or (select count(*) from public.redirects where new_path='/authors/p051-author') <> 2 then raise exception 'author save left a loop or chain'; end if;
end $$;

reset role;
select 'phase05_1 checks passed' as result;
rollback;

select count(*) as leftover_p051_rows from (
  select 1 from public.excerpts where slug::text like 'p051-%'
  union all select 1 from public.redirects where old_path like '%/p051-%'
) x;
