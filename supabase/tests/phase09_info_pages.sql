-- Manual, transaction-scoped verification of 20261206100110_informational_pages.sql.
-- Replace the UUID below with the existing enabled administrator Auth user ID, apply the migration, then run the whole
-- script once. Everything happens inside one transaction and the final ROLLBACK is mandatory.
-- It creates only pages whose addresses start with p09-, and restores nothing because nothing persists.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('p09.admin_id', 'REPLACE_WITH_EXISTING_ADMIN_USER_UUID', true);
select set_config('p09.session_id', gen_random_uuid()::text, true);
select set_config('p09.stranger', gen_random_uuid()::text, true);

do $$
begin
  if not exists (select 1 from public.admin_users where user_id = current_setting('p09.admin_id')::uuid and enabled) then
    raise exception 'p09.admin_id must be an existing enabled administrator';
  end if;
  if not exists (select 1 from private.schema_migrations where version = '20261206100110') then raise exception 'migration tracking row is missing'; end if;
  if has_function_privilege('anon', 'public.admin_move_info_page(text,text)', 'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on the move function'; end if;
  if not has_function_privilege('authenticated', 'public.admin_move_info_page(text,text)', 'EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id, session_id, expires_at) values (current_setting('p09.admin_id')::uuid, current_setting('p09.session_id')::uuid, now() + interval '30 minutes');

-- Runs a statement and requires it to fail with one SQLSTATE.
create function pg_temp.refused(p_sql text, p_code text, p_label text) returns void language plpgsql as $$
declare v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> p_code then raise exception '% failed with % instead of %', p_label, v_state, p_code; end if;
    return;
  end;
  raise exception '% was allowed', p_label;
end $$;
create function pg_temp.count_of(p_sql text) returns integer language plpgsql as $$
declare v integer; begin execute p_sql into v; return v; end $$;
grant all on function pg_temp.refused(text, text, text), pg_temp.count_of(text) to public;

create function pg_temp.as_admin() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('p09.admin_id'), 'role', 'authenticated', 'aal', 'aal2', 'session_id', current_setting('p09.session_id'))::text, true);
end $$;

-- 1. The four existing pages are ordinary pages: ordered, and visible to everyone.
do $$
begin
  if (select string_agg(slug::text, ',' order by position) from public.pages where slug in ('about','editorial-policy','privacy','contact')) <> 'about,editorial-policy,privacy,contact' then raise exception 'seeded order'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'pages' and column_name = 'protected') then raise exception 'there must be no protected column'; end if;
end $$;

-- 2. Administrator lifecycle.
set local role authenticated;
select pg_temp.as_admin();

insert into public.pages(slug, title, body, seo_title, seo_description) values ('p09-first', 'P09 First', 'Body one', 'SEO title', 'SEO description');
insert into public.pages(slug, title, body) values ('p09-second', 'P09 Second', 'Body two');
do $$
begin
  if (select position from public.pages where slug = 'p09-second') <= (select position from public.pages where slug = 'p09-first') then raise exception 'new pages must be added at the end'; end if;
end $$;

select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('p09-first', 'Again', '')$q$, '23505', 'duplicate address');
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('Upper-Case', 'x', '')$q$, '23514', 'upper-case address');
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('with space', 'x', '')$q$, '23514', 'address with a space');
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('a', 'x', '')$q$, '23514', 'one-character address');
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('double--dash', 'x', '')$q$, '23514', 'double hyphen');
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('with/slash', 'x', '')$q$, '23514', 'address with a slash');
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('', 'x', '')$q$, '23514', 'empty address');
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('p09-title', '   ', '')$q$, '23514', 'blank title');
do $$
declare v text;
begin
  foreach v in array array['search', 'saved', 'my-commonplace', 'random', 'appearance', 'create-image', 'authors', 'books', 'topics', 'excerpts', 'admin', 'api', 'sitemap', 'robots'] loop
    perform pg_temp.refused(format('insert into public.pages(slug, title, body) values (%L, ''x'', '''')', v), '23514', 'reserved address ' || v);
  end loop;
end $$;

-- Editing the title, address, text and search metadata; the old address keeps working.
update public.pages set title = 'P09 First, edited', body = 'Edited body', seo_title = 'New SEO title', seo_description = 'New SEO description', slug = 'p09-renamed' where slug = 'p09-first';
do $$
begin
  if not exists (select 1 from public.pages where slug = 'p09-renamed' and title = 'P09 First, edited' and seo_title = 'New SEO title' and revision >= 2) then raise exception 'the edit was not saved with a new revision'; end if;
  if not exists (select 1 from public.redirects where old_path = '/p09-first' and new_path = '/p09-renamed') then raise exception 'the former address must redirect'; end if;
end $$;

-- The utilities order, and moving a page.
select public.admin_move_info_page('p09-second', 'up');
do $$
begin
  if (select position from public.pages where slug = 'p09-second') >= (select position from public.pages where slug = 'p09-renamed') then raise exception 'move up did not reorder'; end if;
end $$;
select public.admin_move_info_page('p09-second', 'down');
select pg_temp.refused($q$select public.admin_move_info_page('p09-second', 'sideways')$q$, '22023', 'invalid direction');
select pg_temp.refused($q$select public.admin_move_info_page('p09-missing', 'up')$q$, 'P0002', 'unknown page');

-- 3. What readers see.
reset role;
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
begin
  if pg_temp.count_of($q$select count(*) from public.pages where slug in ('p09-renamed', 'p09-second')$q$) <> 2 then raise exception 'published pages must be public'; end if;
end $$;
reset role;

set local role authenticated;
select pg_temp.as_admin();
update public.pages set published = false where slug = 'p09-second';
update public.pages set hidden = true where slug = 'p09-renamed';
reset role;
set local role anon;
do $$
begin
  if pg_temp.count_of($q$select count(*) from public.pages where slug in ('p09-renamed', 'p09-second')$q$) <> 0 then raise exception 'unpublished and hidden pages must not be public'; end if;
end $$;
reset role;

set local role authenticated;
select pg_temp.as_admin();
do $$
begin
  if (select count(*) from public.pages where slug in ('p09-renamed', 'p09-second')) <> 2 then raise exception 'an administrator must still see them'; end if;
end $$;
update public.pages set published = true where slug = 'p09-second';
update public.pages set hidden = false where slug = 'p09-renamed';
reset role;
set local role anon;
do $$
begin
  if pg_temp.count_of($q$select count(*) from public.pages where slug in ('p09-renamed', 'p09-second')$q$) <> 2 then raise exception 'restored pages must reappear'; end if;
end $$;
-- 4. The four seeded pages follow the same rules as every other page.
reset role;
set local role authenticated;
select pg_temp.as_admin();
do $$
declare v text;
begin
  foreach v in array array['about', 'editorial-policy', 'privacy', 'contact'] loop
    -- edit title, address and text; the old address redirects to the new one
    update public.pages set title = 'P09 ' || v, body = 'Edited ' || v, slug = 'p09-' || v where slug = v;
    if not exists (select 1 from public.pages where slug = 'p09-' || v and body = 'Edited ' || v) then raise exception 'seeded page % was not edited', v; end if;
    if not exists (select 1 from public.redirects where old_path = '/' || v and new_path = '/p09-' || v) then raise exception 'seeded page % left no redirect', v; end if;
    -- unpublish, hide and restore
    update public.pages set published = false where slug = 'p09-' || v;
    update public.pages set published = true, hidden = true where slug = 'p09-' || v;
    update public.pages set hidden = false where slug = 'p09-' || v;
    -- reorder
    perform public.admin_move_info_page('p09-' || v, 'down');
    perform public.admin_move_info_page('p09-' || v, 'up');
  end loop;
end $$;
update public.pages set published = false where slug = 'p09-contact';
update public.pages set hidden = true where slug = 'p09-privacy';
reset role;
set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
begin
  if pg_temp.count_of($q$select count(*) from public.pages where slug in ('p09-contact', 'p09-privacy')$q$) <> 0 then raise exception 'an unpublished or hidden seeded page must not be public'; end if;
  if pg_temp.count_of($q$select count(*) from public.pages where slug in ('p09-about', 'p09-editorial-policy')$q$) <> 2 then raise exception 'the other seeded pages must stay public'; end if;
end $$;
reset role;
set local role authenticated;
select pg_temp.as_admin();
update public.pages set published = true where slug = 'p09-contact';
update public.pages set hidden = false where slug = 'p09-privacy';
-- A renamed seeded address is free again, and taking it removes the redirect from it.
insert into public.pages(slug, title, body) values ('about', 'A new About', '');
do $$
begin
  if exists (select 1 from public.redirects where old_path = '/about') then raise exception 'taking a free address must remove the redirect from it'; end if;
end $$;
delete from public.pages where slug = 'about';
-- All four can be deleted, leaving no redirect behind.
delete from public.pages where slug in ('p09-about', 'p09-editorial-policy', 'p09-privacy', 'p09-contact');
do $$
begin
  if exists (select 1 from public.pages where slug in ('about', 'editorial-policy', 'privacy', 'contact', 'p09-about', 'p09-editorial-policy', 'p09-privacy', 'p09-contact')) then raise exception 'seeded pages were not deleted'; end if;
  if exists (select 1 from public.redirects where old_path in ('/about', '/editorial-policy', '/privacy', '/contact') or new_path like '/p09-about' or new_path like '/p09-editorial-policy' or new_path like '/p09-privacy' or new_path like '/p09-contact') then raise exception 'deleted seeded pages left redirects'; end if;
end $$;
-- Addresses of the application's routes and functional utilities still cannot be taken, by insert or by rename.
select pg_temp.refused($q$update public.pages set slug = 'search' where slug = 'p09-second'$q$, '23514', 'taking a reserved address by renaming');
select pg_temp.refused($q$update public.pages set slug = 'appearance' where slug = 'p09-second'$q$, '23514', 'taking a functional utility address by renaming');

-- 5. Deleting an added page removes its redirects.
delete from public.pages where slug = 'p09-renamed';
do $$
begin
  if exists (select 1 from public.pages where slug = 'p09-renamed') then raise exception 'the page was not deleted'; end if;
  if exists (select 1 from public.redirects where old_path like '/p09-%' or new_path like '/p09-%') then raise exception 'a deleted page must leave no redirect'; end if;
end $$;
reset role;

-- 6. Readers, and administrators without a second factor or a session, cannot change anything.
set local role anon;
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('p09-anon', 'x', '')$q$, '42501', 'anonymous insert');
select pg_temp.refused($q$update public.pages set title = 'x' where slug = 'about'$q$, '42501', 'anonymous update');
select pg_temp.refused($q$delete from public.pages where slug = 'p09-second'$q$, '42501', 'anonymous delete');
select pg_temp.refused($q$select public.admin_move_info_page('about', 'down')$q$, '42501', 'anonymous move');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('p09.stranger'), 'role', 'authenticated', 'aal', 'aal2', 'session_id', gen_random_uuid())::text, true);
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('p09-stranger', 'x', '')$q$, '42501', 'signed-in non-administrator insert');
select pg_temp.refused($q$select public.admin_move_info_page('about', 'down')$q$, '42501', 'non-administrator move');
do $$
declare v integer;
begin
  update public.pages set title = 'Changed' where slug = 'p09-second';
  get diagnostics v = row_count;
  if v <> 0 then raise exception 'a non-administrator changed a page'; end if;
  delete from public.pages where slug = 'p09-second';
  get diagnostics v = row_count;
  if v <> 0 then raise exception 'a non-administrator deleted a page'; end if;
end $$;
-- The same administrator without the second factor.
select set_config('request.jwt.claims', json_build_object('sub', current_setting('p09.admin_id'), 'role', 'authenticated', 'aal', 'aal1', 'session_id', current_setting('p09.session_id'))::text, true);
select pg_temp.refused($q$insert into public.pages(slug, title, body) values ('p09-aal1', 'x', '')$q$, '42501', 'administrator without the second factor');
select pg_temp.refused($q$select public.admin_move_info_page('about', 'down')$q$, '42501', 'move without the second factor');
reset role;

do $$
begin
  if (select count(*) from public.pages where slug like 'p09-%') <> 1 then raise exception 'unexpected pages left'; end if;
  raise notice 'phase09_info_pages: all checks passed';
end $$;

rollback;
-- The count must be 0 after the rollback.
select count(*) as leftover_pages from public.pages where slug like 'p09-%';
