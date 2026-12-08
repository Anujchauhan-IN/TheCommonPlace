-- Manual, transaction-scoped verification of 20261209100110_direct_excerpt_attribution.sql. Run only on the in-memory engine, never on Supabase.
-- Replace the UUID below with the existing enabled administrator Auth user ID, apply the migration, then run the whole
-- file once. Everything happens inside one transaction ending in ROLLBACK; only fixtures created here (zzat) are touched.
-- An excerpt has one author column, so "several direct authors" is shown as several passages of one work, each with its
-- own author. The author spotlight check rewrites the homepage inside the transaction; the rollback restores it.
-- This script must never create a table.
begin;
set local statement_timeout = '120s';
set local lock_timeout = '5s';

select set_config('at.admin_id', 'REPLACE_WITH_EXISTING_ADMIN_USER_UUID', true);
select set_config('at.session_id', gen_random_uuid()::text, true);

do $$
begin
  if not exists (select 1 from public.admin_users where user_id = current_setting('at.admin_id')::uuid and enabled) then
    raise exception 'at.admin_id must be an existing enabled administrator';
  end if;
  if not exists (select 1 from private.schema_migrations where version = '20261209100110') then raise exception 'migration tracking row is missing'; end if;
end $$;

insert into public.admin_sessions(user_id, session_id, expires_at) values (current_setting('at.admin_id')::uuid, current_setting('at.session_id')::uuid, now() + interval '30 minutes');

create schema zzat_t;
grant usage on schema zzat_t to public;
create function zzat_t.id(p_k text) returns uuid language sql stable as $$ select md5(current_setting('at.session_id') || ':' || p_k)::uuid $$;
create function zzat_t.slug(p_k text) returns text language sql stable as $$ select 'zzat-' || left(replace(current_setting('at.session_id'), '-', ''), 12) || '-' || p_k $$;
create function zzat_t.check(p_ok boolean, p_label text) returns void language plpgsql as $$ begin if p_ok is distinct from true then raise exception 'FAILED: %', p_label; end if; end $$;
-- The passages an author filter returns, as sorted keys.
create function zzat_t.by_author(p_k text) returns text language sql as $$
  select coalesce(string_agg(k, ',' order by k), '') from unnest(array['x1','x2','x3']) k
  where public.search_excerpts(p_author => zzat_t.slug(p_k), p_size => 50)->'ids' ? zzat_t.id(k)::text
$$;
create function zzat_t.listed(p_kind text, p_q text) returns integer language sql as $$ select (public.search_directory(p_kind, p_q)->>'total')::integer $$;
create function zzat_t.found(p_q text) returns integer language sql as $$ select (public.search_excerpts(p_q => p_q)->>'total')::integer $$;
create function zzat_t.recycle(p_k text, p_recycled boolean) returns void language plpgsql as $$
begin perform public.admin_set_source_recycled('author', zzat_t.id(p_k), (select revision from public.authors where id = zzat_t.id(p_k)), p_recycled); end $$;
grant all on all functions in schema zzat_t to public;

-- Authors a and b wrote the work; c did not. x1 is by a, x2 names nobody, x3 is by c. All three belong to the work.
insert into public.authors(id, slug, name) values (zzat_t.id('a'), zzat_t.slug('a'), 'Zzatalpha'), (zzat_t.id('b'), zzat_t.slug('b'), 'Zzatbeta'), (zzat_t.id('c'), zzat_t.slug('c'), 'Zzatgamma');
insert into public.books(id, slug, title) values (zzat_t.id('k'), zzat_t.slug('k'), 'Zzatwork');
insert into public.book_authors(book_id, author_id, position) values (zzat_t.id('k'), zzat_t.id('a'), 0), (zzat_t.id('k'), zzat_t.id('b'), 1);
insert into public.excerpts(id, slug, body, book_id, author_id, status, publish_at) values
  (zzat_t.id('x1'), zzat_t.slug('x1'), 'zzat passage one', zzat_t.id('k'), zzat_t.id('a'), 'published', now() - interval '1 minute'),
  (zzat_t.id('x2'), zzat_t.slug('x2'), 'zzat passage two', zzat_t.id('k'), null, 'published', now() - interval '1 minute'),
  (zzat_t.id('x3'), zzat_t.slug('x3'), 'zzat passage three', zzat_t.id('k'), zzat_t.id('c'), 'published', now() - interval '1 minute');

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('at.admin_id'), 'role', 'authenticated', 'aal', 'aal2', 'session_id', current_setting('at.session_id'))::text, true);

set local role anon;
do $$
begin
  perform zzat_t.check(zzat_t.by_author('a') = 'x1', 'a has only the passage naming a');
  perform zzat_t.check(zzat_t.by_author('b') = '', 'a work author gets no passage from the work');
  perform zzat_t.check(zzat_t.by_author('c') = 'x3', 'c has the passage naming c');
  perform zzat_t.check(zzat_t.found('Zzatbeta') = 0, 'a work author''s name finds no passage');
  perform zzat_t.check(zzat_t.listed('authors', 'Zzatbeta') = 0, 'a work author without a passage is not in the author directory');
  perform zzat_t.check(zzat_t.listed('books', 'Zzatbeta') = 1, 'the book is still found by its author');
end $$;
reset role;

-- Author spotlight, saved as the Homepage Manager saves it. The other sections are sent back as they are.
create function zzat_t.homepage(p_author text, p_ids text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('key', s.section_key, 'revision', s.revision, 'enabled', s.enabled,
    'entity_id', case when s.section_key = 'author' then zzat_t.id(p_author)::text else
      (select coalesce(h.author_id, h.book_id)::text from public.homepage_selections h where h.section_id = s.id and h.excerpt_id is null limit 1) end,
    'excerpt_ids', case when s.section_key = 'author' then (select coalesce(jsonb_agg(zzat_t.id(k)), '[]'::jsonb) from unnest(p_ids) k) else
      (select coalesce(jsonb_agg(h.excerpt_id order by h.position), '[]'::jsonb) from public.homepage_selections h where h.section_id = s.id and h.excerpt_id is not null) end
  ) order by s.position)
  from public.homepage_sections s where s.section_key in ('featured','long-reading','author','bookshelf','recent')
$$;
create function zzat_t.refused(p_author text, p_ids text[]) returns boolean language plpgsql as $$
begin perform public.admin_save_homepage(zzat_t.homepage(p_author, p_ids)); return false;
exception when check_violation then return true; end $$;
grant all on all functions in schema zzat_t to public;

set local role authenticated;
do $$
begin
  perform zzat_t.check(zzat_t.refused('b', array[]::text[]), 'a work author without a passage cannot take the spotlight');
  perform zzat_t.check(zzat_t.refused('a', array['x2']), 'a passage naming nobody cannot be placed under a work author');
  perform zzat_t.check(zzat_t.refused('a', array['x3']), 'another author''s passage cannot be placed');
  perform public.admin_save_homepage(zzat_t.homepage('a', array['x1']));
  perform public.admin_save_homepage(zzat_t.homepage('a', array['x1']));
  update public.excerpts set author_id = null where id = zzat_t.id('x1');
  perform zzat_t.check(zzat_t.refused('a', array['x1']), 'a saved placement that lost its author is refused');
  perform public.admin_save_homepage(zzat_t.homepage('a', array[]::text[]));
  update public.excerpts set author_id = zzat_t.id('a') where id = zzat_t.id('x1');
end $$;
reset role;

set local role authenticated;
select zzat_t.recycle('a', true);
do $$
begin
  perform zzat_t.check((select author_id is null and status = 'published' from public.excerpts where id = zzat_t.id('x1')), 'recycled: x1 stays published without an author');
  perform zzat_t.check((select author_id = zzat_t.id('c') from public.excerpts where id = zzat_t.id('x3')), 'recycled: the other author is untouched');
end $$;
reset role;
set local role anon;
do $$ begin perform zzat_t.check(zzat_t.by_author('a') = '' and zzat_t.found('Zzatalpha') = 0 and zzat_t.by_author('b') = '', 'recycled: nothing borrows another name'); end $$;
reset role;

-- Every direct author recycled.
set local role authenticated;
select zzat_t.recycle('c', true);
do $$ begin perform zzat_t.check((select count(*) = 3 from public.excerpts where book_id = zzat_t.id('k') and author_id is null and status = 'published'), 'all recycled: three published, unattributed passages'); end $$;
reset role;
set local role anon;
do $$ begin perform zzat_t.check(zzat_t.listed('authors', 'Zzat') = 0, 'all recycled: no author is listed'); end $$;
reset role;

set local role authenticated;
select zzat_t.recycle('a', false);
select zzat_t.recycle('c', false);
reset role;
set local role anon;
do $$ begin perform zzat_t.check(zzat_t.by_author('a') = 'x1' and zzat_t.by_author('c') = 'x3' and zzat_t.found('Zzatalpha') = 1, 'restored: attribution returns'); end $$;
reset role;

set local role authenticated;
select zzat_t.recycle('a', true);
select public.admin_purge_recycled('author', zzat_t.id('a'), (select revision from public.authors where id = zzat_t.id('a')), 'DELETE', gen_random_uuid());
do $$ begin perform zzat_t.check((select author_id is null and status = 'published' from public.excerpts where id = zzat_t.id('x1')), 'deleted: x1 stays published without an author'); end $$;
reset role;
set local role anon;
do $$ begin perform zzat_t.check(zzat_t.by_author('b') = '' and zzat_t.found('Zzatalpha') = 0, 'deleted: nothing is attributed in its place'); end $$;
reset role;

select 'direct attribution checks passed' as result;
rollback;

select count(*) as leftover_zzat_rows from (
  select 1 from public.excerpts where slug like 'zzat-%' union all select 1 from public.authors where slug like 'zzat-%'
  union all select 1 from public.books where slug like 'zzat-%' union all select 1 from pg_namespace where nspname = 'zzat_t'
) x;
