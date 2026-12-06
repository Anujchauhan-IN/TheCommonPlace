-- Informational pages: publish, hide, order and add pages.
-- PREPARED, NOT APPLIED. Review, then apply by hand in the Supabase SQL Editor with explicit approval.
--
-- The existing `pages` table held exactly four rows (about, editorial-policy, privacy, contact). They become ordinary
-- informational pages: administrators can edit, publish, hide, reorder, rename and delete them like any page they add.
-- The functional utilities (Search, My Commonplace, Random passage, Appearance) are code, not rows, and the names of
-- the application's routes are reserved here.
begin;
-- Scoped to this transaction only: if the exclusive lock on public.pages cannot be had within 5 seconds, the whole
-- migration fails and changes nothing, instead of queueing every page read behind a long-open transaction.
set local lock_timeout = '5s';

-- The addresses a page can never take: existing routes, files and the functional utilities.
create or replace function private.reserved_page_slug(p_slug text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_slug = any (array[
    'search', 'saved', 'my-commonplace', 'random', 'appearance', 'create-image',
    'excerpts', 'authors', 'books', 'topics', 'admin', 'api',
    'sitemap', 'robots', 'index', 'home', 'login', 'logout', 'scripts', 'fonts', 'assets', 'static', 'favicon', '404', '500'
  ]);
$$;
revoke all on function private.reserved_page_slug(text) from public, anon;
grant execute on function private.reserved_page_slug(text) to authenticated;

alter table public.pages drop constraint if exists pages_slug_check;
alter table public.pages
  add column published boolean not null default true,
  add column hidden boolean not null default false,
  add column position integer not null default 0 check (position >= 0);

-- The four existing pages keep their addresses and take the first four places.
update public.pages set position = case slug::text when 'about' then 1 when 'editorial-policy' then 2 when 'privacy' then 3 else 4 end;

alter table public.pages
  add constraint pages_slug_format check (slug::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug::text) between 2 and 60),
  add constraint pages_slug_reserved check (not private.reserved_page_slug(slug::text));

-- A new page goes to the end of the list unless it is given a place.
create or replace function private.place_new_info_page()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.position = 0 then new.position := coalesce((select pg_catalog.max(p.position) from public.pages p), 0) + 1; end if;
  return new;
end
$$;
create trigger pages_place before insert on public.pages for each row execute function private.place_new_info_page();

-- An address that changes keeps working; a deleted page leaves no redirect behind; an address that a page takes is no
-- longer a redirect to somewhere else.
create or replace function private.info_page_address_changed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.slug::text <> old.slug::text then
    delete from public.redirects where old_path = '/' || new.slug::text;
    perform private.record_slug_redirect('/' || old.slug::text, '/' || new.slug::text);
  elsif tg_op = 'INSERT' then
    delete from public.redirects where old_path = '/' || new.slug::text;
  elsif tg_op = 'DELETE' then
    delete from public.redirects where new_path = '/' || old.slug::text or old_path = '/' || old.slug::text;
  end if;
  return null;
end
$$;
create trigger pages_address_changed after insert or update of slug or delete on public.pages for each row execute function private.info_page_address_changed();

-- Anonymous and signed-in readers see only pages that are published and not hidden. Administrators keep full access
-- through the existing pages_admin_all policy.
drop policy pages_public_read on public.pages;
create policy pages_public_read on public.pages for select to anon, authenticated using (published and not hidden);

-- Moves a page one place up or down in the Utilities list, in one transaction.
create or replace function public.admin_move_info_page(p_slug text, p_direction text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_at integer;
  v_to integer;
  v_swap uuid;
begin
  if not private.is_admin_authorized() then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_direction is null or p_direction not in ('up', 'down') then raise exception 'invalid direction' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('commonplace.info_pages'));
  select pg_catalog.array_agg(p.id order by p.position, p.title, p.id) into v_ids from public.pages p;
  select pg_catalog.array_position(v_ids, p.id) into v_at from public.pages p where p.slug::text = p_slug;
  if v_at is null then raise exception 'page not found' using errcode = 'P0002'; end if;
  v_to := case when p_direction = 'up' then v_at - 1 else v_at + 1 end;
  if v_to < 1 or v_to > pg_catalog.cardinality(v_ids) then return; end if;
  v_swap := v_ids[v_to]; v_ids[v_to] := v_ids[v_at]; v_ids[v_at] := v_swap;
  update public.pages p set position = o.n from (select u.id, u.n::integer from pg_catalog.unnest(v_ids) with ordinality as u(id, n)) o where p.id = o.id and p.position <> o.n;
  insert into public.admin_activity(actor_id, action, entity_type, metadata)
  values (auth.uid(), 'page.moved', 'page', pg_catalog.jsonb_build_object('slug', p_slug, 'direction', p_direction));
end
$$;
revoke all on function public.admin_move_info_page(text, text) from public, anon;
grant execute on function public.admin_move_info_page(text, text) to authenticated;

insert into private.schema_migrations(version, description)
values ('20261206100110', 'informational pages: publish, hide, order and additional pages')
on conflict (version) do nothing;

commit;
