-- Manual, transaction-scoped verification of public search and discovery.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261203070110_public_search.sql.
-- Fixtures carry a random marker word, the final ROLLBACK is mandatory and the last result must show 0.
begin;
set local statement_timeout = '60s';
set local lock_timeout = '5s';

select set_config('s.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('s.session_id',gen_random_uuid()::text,true);
select set_config('s.m','zzsrch'||substr(replace(gen_random_uuid()::text,'-',''),1,10),true);
select set_config('s.'||name,gen_random_uuid()::text,true)
from unnest(array['a','b','c','book','edition','topic','e1','e4','e5','e6','e7']) as name;
-- e2 and e3 share a publication time, so only the identifier separates them; e2 has the lower one.
select set_config('s.e2','00000001'||substr(gen_random_uuid()::text,9),true),
       set_config('s.e3','00000002'||substr(gen_random_uuid()::text,9),true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('s.admin_id')::uuid and enabled) then
    raise exception 's.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261203070110') then
    raise exception 'public search migration tracking row is missing';
  end if;
  if exists(select 1 from pg_proc where oid in ('public.search_excerpts(text,text,text,text,text,integer,integer,text,integer,integer)'::regprocedure,
      'public.search_directory(text,text,integer,integer)'::regprocedure,'public.random_excerpt(text)'::regprocedure) and prosecdef) then
    raise exception 'public search functions must be security invoker';
  end if;
  if has_function_privilege('anon','private.refresh_excerpt_search(uuid[])','EXECUTE') or has_function_privilege('authenticated','private.refresh_excerpt_search(uuid[])','EXECUTE') then
    raise exception 'a client role can refresh the index';
  end if;
  if has_table_privilege('anon','public.excerpt_search','INSERT,UPDATE,DELETE') or has_table_privilege('authenticated','public.excerpt_search','INSERT,UPDATE,DELETE') then
    raise exception 'a client role can write the index';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.excerpt_search'::regclass) then raise exception 'row level security is off'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('s.admin_id')::uuid,current_setting('s.session_id')::uuid,now()+interval '30 minutes');

insert into public.authors(id,slug,name)
select current_setting('s.'||k)::uuid, current_setting('s.m')||'-'||k, current_setting('s.m')||' '||n
from (values ('a','Quillfeather'),('b','Secondhand'),('c','Override')) v(k,n);
insert into public.books(id,slug,title,publication_year) values(current_setting('s.book')::uuid,current_setting('s.m')||'-book',current_setting('s.m')||' Chronicle',-400);
insert into public.book_authors(book_id,author_id,position) values
  (current_setting('s.book')::uuid,current_setting('s.a')::uuid,0),(current_setting('s.book')::uuid,current_setting('s.b')::uuid,1);
insert into public.editions(id,book_id,title,translator) values(current_setting('s.edition')::uuid,current_setting('s.book')::uuid,'Edition',current_setting('s.m')||'translator');
insert into public.topics(id,slug,name) values(current_setting('s.topic')::uuid,current_setting('s.m')||'-topic',current_setting('s.m')||'topic');

-- e1 to e3 are public. e4 draft, e5 scheduled, e6 unpublished, e7 recycled.
insert into public.excerpts(id,slug,title,body,context,seo_title,book_id,edition_id,status,publish_at)
values(current_setting('s.e1')::uuid,current_setting('s.m')||'-e1',current_setting('s.m')||' Opening',current_setting('s.m')||' the quick brown fox',
  current_setting('s.m')||'context',current_setting('s.m')||'seo',current_setting('s.book')::uuid,current_setting('s.edition')::uuid,'published',now()-interval '1 day');
insert into public.excerpts(id,slug,body,source_title,classification,status,publish_at)
values(current_setting('s.e2')::uuid,current_setting('s.m')||'-e2',current_setting('s.m')||' standalone',current_setting('s.m')||' Gazette','letter','published',now()-interval '2 days');
insert into public.excerpts(id,slug,body,book_id,author_id,status,publish_at)
values(current_setting('s.e3')::uuid,current_setting('s.m')||'-e3',current_setting('s.m')||' attributed',current_setting('s.book')::uuid,current_setting('s.c')::uuid,'published',now()-interval '2 days');
insert into public.excerpts(id,slug,body,status,publish_at,deleted_at)
select current_setting('s.'||k)::uuid, current_setting('s.m')||'-'||k, current_setting('s.m')||' hidden'||k, s::public.publication_status, p, d
from (values ('e4','draft',null::timestamptz,null::timestamptz),('e5','scheduled',now()+interval '1 day',null),
  ('e6','unpublished',now()-interval '1 day',null),('e7','published',now()-interval '1 day',now())) v(k,s,p,d);
insert into public.excerpt_topics(excerpt_id,topic_id) values(current_setting('s.e1')::uuid,current_setting('s.topic')::uuid);
insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision)
values(current_setting('s.e1')::uuid,jsonb_build_object('body',current_setting('s.m')||'draftonly','title',current_setting('s.m')||'draftonly'),1,1);

do $$
declare v_indexed text[];
begin
  select array_agg(split_part(e.slug::text,'-',2) order by 1) into v_indexed
  from public.excerpt_search s join public.excerpts e on e.id=s.excerpt_id where e.slug::text like current_setting('s.m')||'-%';
  if v_indexed <> array['e1','e2','e3','e5'] then raise exception 'unexpected indexed excerpts: %',v_indexed; end if;
  if exists(select 1 from public.excerpt_search s where s.excerpt_id=current_setting('s.e1')::uuid
      and (s.document::text||s.names) ~ (current_setting('s.m')||'(draftonly|context|seo)')) then
    raise exception 'private text was indexed';
  end if;
end $$;

set local role anon;
do $$
declare
  m text := current_setting('s.m');
  e1 text := current_setting('s.e1'); e2 text := current_setting('s.e2'); e3 text := current_setting('s.e3');
  r jsonb; got text; v_case record; v_page integer; v_seen jsonb := '[]';
begin
  if (select count(*) from public.excerpt_search where excerpt_id=current_setting('s.e5')::uuid) <> 0 then raise exception 'anon can read a scheduled index row'; end if;

  for v_case in select * from (values
    ('visible only', m, null::text, null::text, null::text, null::text, null::int, null::int, null::text, jsonb_build_array(e1,e2,e3)),
    ('draft text', m||'draftonly', null,null,null,null,null,null,null, '[]'),
    ('context', m||'context', null,null,null,null,null,null,null, '[]'),
    ('seo', m||'seo', null,null,null,null,null,null,null, '[]'),
    ('hidden body', m||' hiddene4', null,null,null,null,null,null,null, '[]'),
    ('keywords in any order', m||' brown quick', null,null,null,null,null,null,null, jsonb_build_array(e1)),
    ('phrase', '"quick brown" '||m, null,null,null,null,null,null,null, jsonb_build_array(e1)),
    ('phrase order matters', '"brown quick" '||m, null,null,null,null,null,null,null, '[]'),
    ('exclusion', m||' -fox', null,null,null,null,null,null,'newest', jsonb_build_array(e3,e2)),
    ('a work author''s name finds no passage', m||' quillfea', null,null,null,null,null,null,null, '[]'),
    ('partial own author', m||' overri', null,null,null,null,null,null,null, jsonb_build_array(e3)),
    ('partial book', m||' chron', null,null,null,null,null,null,'newest', jsonb_build_array(e1,e3)),
    ('standalone source', m||' gazet', null,null,null,null,null,null,null, jsonb_build_array(e2)),
    ('translator', m||'translator', null,null,null,null,null,null,null, jsonb_build_array(e1)),
    ('topic word', m||'topic', null,null,null,null,null,null,null, jsonb_build_array(e1)),
    ('wildcards are literal', m||'%', null,null,null,null,null,null,null, jsonb_build_array(e1,e2,e3)),
    ('a work co-author filter finds nothing', m, m||'-b', null,null,null,null,null,null, '[]'),
    ('own author filter', null, m||'-c', null,null,null,null,null,null, jsonb_build_array(e3)),
    ('book filter', null, null, m||'-book', null,null,null,null,null, jsonb_build_array(e1,e3)),
    ('topic filter', null, null,null, m||'-topic', null,null,null,null, jsonb_build_array(e1)),
    ('classification filter', m, null,null,null,'letter',null,null,null, jsonb_build_array(e2)),
    ('BCE range is inclusive', m, null,null,null,null,-400,-400,'newest', jsonb_build_array(e1,e3)),
    ('outside the range', m, null,null,null,null,-300,null,null, '[]'),
    ('newest', m, null,null,null,null,null,null,'newest', jsonb_build_array(e1,e3,e2)),
    ('oldest', m, null,null,null,null,null,null,'oldest', jsonb_build_array(e2,e3,e1)),
    ('author order, unknown last', m, null,null,null,null,null,null,'author', jsonb_build_array(e3,e1,e2))
  ) as c(label,q,author,book,topic,class,from_year,to_year,sort,expected)
  loop
    r := public.search_excerpts(v_case.q,v_case.author,v_case.book,v_case.topic,v_case.class,v_case.from_year,v_case.to_year,v_case.sort);
    -- Order is asserted only where a sort is named; the other cases compare as sets.
    if v_case.sort is not null then
      if r->'ids' <> v_case.expected then raise exception '%: %',v_case.label,r; end if;
    elsif not (r->'ids' @> v_case.expected and v_case.expected @> (r->'ids')) then
      raise exception '%: %',v_case.label,r;
    end if;
    if (r->>'total')::int <> jsonb_array_length(v_case.expected) then raise exception '% total: %',v_case.label,r; end if;
  end loop;

  for v_page in 1..3 loop
    r := public.search_excerpts(p_q=>m,p_sort=>'newest',p_page=>v_page,p_size=>1);
    v_seen := v_seen||(r->'ids');
  end loop;
  if v_seen <> jsonb_build_array(e1,e3,e2) then raise exception 'pages overlap or skip: %',v_seen; end if;
  r := public.search_excerpts(p_q=>m,p_sort=>'newest',p_page=>99,p_size=>1);
  if (r->>'page')::int <> 3 or r->'ids' <> jsonb_build_array(e2) then raise exception 'page past the end: %',r; end if;

  r := public.search_directory('authors',m);
  if (r->>'total')::int <> 1 or (r->'items'->0->>'count')::int <> 1 or r->'items'->0->>'id' <> current_setting('s.c') then raise exception 'author directory: %',r; end if;
  r := public.search_directory('books',m||' quillf');
  if (r->>'total')::int <> 1 or (r->'items'->0->>'count')::int <> 2 or r->'items'->0->'previews' <> jsonb_build_array(e1,e3) then raise exception 'book directory: %',r; end if;
  r := public.search_directory('topics',m);
  if (r->>'total')::int <> 1 or (r->'items'->0->>'count')::int <> 1 then raise exception 'topic directory: %',r; end if;

  for v_page in 1..10 loop
    got := public.random_excerpt(m||'-e1');
    if got is null or got = m||'-e1' or got in (m||'-e4',m||'-e5',m||'-e6',m||'-e7') then raise exception 'random excerpt: %',got; end if;
  end loop;
end $$;
reset role;

-- Edits made by the authorized administrator must reach the index in the same transaction.
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('s.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('s.session_id'))::text,true),
       set_config('request.jwt.claim.sub',current_setting('s.admin_id'),true);
set local role authenticated;
do $$
declare
  m text := current_setting('s.m');
  e1 uuid := current_setting('s.e1')::uuid;
  n integer;
begin
  if (public.search_excerpts(m)->>'total')::int <> 3 then raise exception 'an administrator search exposes non-public passages'; end if;

  update public.authors set name=m||' Renamedauthor' where id=current_setting('s.c')::uuid;
  if (public.search_excerpts(m||' overri')->>'total')::int <> 0 or (public.search_excerpts(m||' renamedauth')->>'total')::int <> 1 then raise exception 'author rename not indexed'; end if;
  update public.authors set name=m||' Workrenamed' where id=current_setting('s.a')::uuid;
  if (public.search_excerpts(m||' workrenam')->>'total')::int <> 0 then raise exception 'a work author is indexed for its passages'; end if;
  update public.books set title=m||' Annals' where id=current_setting('s.book')::uuid;
  if (public.search_excerpts(m||' chron')->>'total')::int <> 0 or (public.search_excerpts(m||' annal')->>'total')::int <> 2 then raise exception 'book rename not indexed'; end if;
  update public.editions set translator=m||'newtranslator' where id=current_setting('s.edition')::uuid;
  if (public.search_excerpts(m||'translator')->>'total')::int <> 0 or (public.search_excerpts(m||'newtranslator')->>'total')::int <> 1 then raise exception 'translator change not indexed'; end if;
  update public.topics set name=m||'renamedtopic' where id=current_setting('s.topic')::uuid;
  if (public.search_excerpts(m||'renamedtopic')->>'total')::int <> 1 then raise exception 'topic rename not indexed'; end if;
  delete from public.excerpt_topics where excerpt_id=e1;
  if (public.search_excerpts(m||'renamedtopic')->>'total')::int <> 0 then raise exception 'removed topic still indexed'; end if;
  delete from public.book_authors where book_id=current_setting('s.book')::uuid and author_id=current_setting('s.b')::uuid;
  if (public.search_excerpts(m||' secondhand')->>'total')::int <> 0 then raise exception 'a removed work co-author is indexed'; end if;
  update public.excerpts set body=m||' rewritten wording' where id=e1;
  if (public.search_excerpts(m||' brown')->>'total')::int <> 0 or (public.search_excerpts(m||' rewritten')->>'total')::int <> 1 then raise exception 'passage edit not indexed'; end if;

  update public.excerpts set status='published',publish_at=now() where id=current_setting('s.e4')::uuid;
  if (public.search_excerpts(m||' hiddene4')->>'total')::int <> 1 then raise exception 'publication not indexed'; end if;
  update public.excerpts set publish_at=now()-interval '1 minute' where id=current_setting('s.e5')::uuid;
  if (public.search_excerpts(m||' hiddene5')->>'total')::int <> 1 then raise exception 'due scheduled passage not searchable'; end if;
  update public.excerpts set status='unpublished' where id=e1;
  if (public.search_excerpts(m||' rewritten')->>'total')::int <> 0 then raise exception 'unpublished passage still searchable'; end if;
  select count(*) into n from public.excerpt_search where excerpt_id=e1;
  if n <> 0 then raise exception 'unpublished passage still indexed'; end if;
  update public.excerpts set deleted_at=now() where id=current_setting('s.e2')::uuid;
  if (public.search_excerpts(m||' gazet')->>'total')::int <> 0 then raise exception 'recycled passage still searchable'; end if;
end $$;
reset role;

select 'public search checks passed' as result;
rollback;

select count(*) as leftover_zzsrch_rows from (
  select 1 from public.excerpts where slug::text like 'zzsrch%' union all select 1 from public.authors where slug::text like 'zzsrch%'
  union all select 1 from public.books where slug::text like 'zzsrch%' union all select 1 from public.topics where slug::text like 'zzsrch%'
) x;
