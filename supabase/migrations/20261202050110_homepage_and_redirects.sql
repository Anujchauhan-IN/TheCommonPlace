-- Phase 05.1 homepage management and automatic slug redirects.
-- Additive: one unique index, functions and triggers. No table or column change and no row is changed or removed.
-- Requires 20261202041010. Refuses to apply while an excerpt holds more than one homepage placement.
begin;

do $$
declare v_duplicates text;
begin
  select pg_catalog.string_agg(excerpt_id::text, ', ') into v_duplicates
  from (select excerpt_id from public.homepage_selections where excerpt_id is not null group by excerpt_id having pg_catalog.count(*) > 1) d;
  if v_duplicates is not null then
    raise exception 'duplicate homepage placements exist for excerpt(s) %; nothing was changed', v_duplicates;
  end if;
end $$;

create unique index homepage_selections_one_placement_idx on public.homepage_selections(excerpt_id) where excerpt_id is not null;

-- Saves order, visibility and every curated selection of the five homepage sections in one transaction.
-- p_sections is the ordered list: {key, revision, enabled, entity_id, excerpt_ids}. The retired 'subject' section is left untouched.
create or replace function public.admin_save_homepage(p_sections jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_keys constant text[] := array['featured','long-reading','author','bookshelf','recent'];
  v_item record;
  v_section uuid;
  v_entity uuid;
  v_old_entity uuid;
  v_ids uuid[];
  v_all uuid[] := '{}';
  v_id uuid;
  v_excerpt public.excerpts;
  v_offset integer;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_sections is null or pg_catalog.jsonb_typeof(p_sections) is distinct from 'array' or pg_catalog.jsonb_array_length(p_sections) <> 5 then
    raise exception 'invalid homepage' using errcode='22023';
  end if;
  if exists(select 1 from pg_catalog.jsonb_to_recordset(p_sections) as i(key text, revision bigint, enabled boolean, excerpt_ids jsonb)
      where i.key is null or not (i.key = any(c_keys)) or i.revision is null or i.enabled is null or pg_catalog.jsonb_typeof(i.excerpt_ids) is distinct from 'array')
    or (select pg_catalog.count(distinct i.key) from pg_catalog.jsonb_to_recordset(p_sections) as i(key text)) <> 5 then
    raise exception 'invalid homepage' using errcode='22023';
  end if;

  -- Every save updates all five rows, so any concurrent save changes a revision that is checked here.
  perform 1 from public.homepage_sections order by id for update;
  if exists(select 1 from pg_catalog.jsonb_to_recordset(p_sections) as i(key text, revision bigint)
      left join public.homepage_sections s on s.section_key=i.key where s.id is null or s.revision<>i.revision) then
    raise exception 'stale homepage' using errcode='40001';
  end if;

  -- Validate everything before anything changes. A saved pairing is preserved even after it stops being public.
  for v_item in select i.value from pg_catalog.jsonb_array_elements(p_sections) as i loop
    select id into v_section from public.homepage_sections where section_key = v_item.value->>'key';
    v_entity := nullif(v_item.value->>'entity_id','')::uuid;
    v_ids := array(select t.e::uuid from pg_catalog.jsonb_array_elements_text(v_item.value->'excerpt_ids') with ordinality as t(e,n) order by t.n);
    if pg_catalog.cardinality(v_ids) > 6
      or (v_item.value->>'key' not in ('author','bookshelf') and v_entity is not null)
      or (v_item.value->>'key' = 'recent' and pg_catalog.cardinality(v_ids) > 0)
      or (v_item.value->>'key' in ('author','bookshelf') and v_entity is null and pg_catalog.cardinality(v_ids) > 0) then
      raise exception 'invalid homepage section' using errcode='22023', detail=v_item.value->>'key';
    end if;
    v_all := v_all || v_ids;

    v_old_entity := null;
    select coalesce(author_id, book_id) into v_old_entity from public.homepage_selections
    where section_id=v_section and (author_id is not null or book_id is not null) limit 1;
    if v_entity is not null and v_entity is distinct from v_old_entity then
      if v_item.value->>'key' = 'author' then
        perform 1 from public.authors where id=v_entity and deleted_at is null for share;
        if not found or not exists(select 1 from public.excerpts e where private.excerpt_is_visible(e)
            and coalesce(e.author_id, (select ba.author_id from public.book_authors ba where ba.book_id=e.book_id order by ba.position limit 1)) = v_entity) then
          raise exception 'author is not eligible' using errcode='23514', detail=v_entity::text;
        end if;
      else
        perform 1 from public.books where id=v_entity and deleted_at is null for share;
        if not found or not exists(select 1 from public.excerpts e where private.excerpt_is_visible(e) and e.book_id=v_entity) then
          raise exception 'book is not eligible' using errcode='23514', detail=v_entity::text;
        end if;
      end if;
    end if;

    foreach v_id in array v_ids loop
      -- The lock makes recycling this excerpt wait until the placement is visible to it.
      select * into v_excerpt from public.excerpts where id=v_id for share;
      if not found then raise exception 'excerpt not found' using errcode='23514', detail=v_id::text; end if;
      if v_entity is not distinct from v_old_entity
        and exists(select 1 from public.homepage_selections where section_id=v_section and excerpt_id=v_id) then
        continue;
      end if;
      if not private.excerpt_is_visible(v_excerpt) then
        raise exception 'excerpt is not published' using errcode='23514', detail=v_id::text;
      end if;
      if (v_item.value->>'key' = 'author' and coalesce(v_excerpt.author_id, (select ba.author_id from public.book_authors ba where ba.book_id=v_excerpt.book_id order by ba.position limit 1)) is distinct from v_entity)
        or (v_item.value->>'key' = 'bookshelf' and v_excerpt.book_id is distinct from v_entity) then
        raise exception 'excerpt does not belong to the spotlight' using errcode='23514', detail=v_id::text;
      end if;
    end loop;
  end loop;

  if pg_catalog.cardinality(v_all) <> (select pg_catalog.count(distinct u.id) from pg_catalog.unnest(v_all) as u(id)) then
    raise exception 'duplicate placement' using errcode='23505';
  end if;

  delete from public.homepage_selections h using public.homepage_sections s where s.id=h.section_id and s.section_key = any(c_keys);

  -- Positions are unique and checked per row, so they are moved out of the way first.
  select coalesce(pg_catalog.max(position),0)+1 into v_offset from public.homepage_sections;
  update public.homepage_sections set position = position + v_offset + 5 where position >= 0;
  for v_item in select i.value, i.ordinality from pg_catalog.jsonb_array_elements(p_sections) with ordinality as i loop
    update public.homepage_sections set position = v_item.ordinality - 1, enabled = (v_item.value->>'enabled')::boolean
    where section_key = v_item.value->>'key' returning id into v_section;
    v_entity := nullif(v_item.value->>'entity_id','')::uuid;
    if v_entity is not null then
      insert into public.homepage_selections(section_id,position,author_id,book_id)
      values(v_section, 0, case when v_item.value->>'key'='author' then v_entity end, case when v_item.value->>'key'='bookshelf' then v_entity end);
    end if;
    -- An excerpt still held by the retired section is refused here by the unique index.
    insert into public.homepage_selections(section_id,position,excerpt_id)
    select v_section, t.n::integer, t.e::uuid from pg_catalog.jsonb_array_elements_text(v_item.value->'excerpt_ids') with ordinality as t(e,n);
  end loop;
  update public.homepage_sections s set position = 4 + o.n
  from (select id, pg_catalog.row_number() over (order by position)::integer as n from public.homepage_sections where not (section_key = any(c_keys))) o
  where s.id = o.id;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'homepage.saved','homepage',null,pg_catalog.jsonb_build_object('sections',p_sections));
end
$$;
revoke all on function public.admin_save_homepage(jsonb) from public, anon;
grant execute on function public.admin_save_homepage(jsonb) to authenticated;

-- One rule for every redirect: no chains, no loops, and a live address never redirects.
create or replace function private.record_slug_redirect(p_old_path text, p_new_path text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_old_path = p_new_path then return; end if;
  -- A record returning to its own former address.
  delete from public.redirects where old_path = p_new_path and new_path = p_old_path;
  if exists(select 1 from public.redirects where old_path = p_new_path) then
    raise exception 'that address redirects to another record' using errcode = '23505';
  end if;
  update public.redirects set new_path = p_new_path where new_path = p_old_path;
  insert into public.redirects(old_path, new_path) values (p_old_path, p_new_path)
  on conflict(old_path) do update set new_path = excluded.new_path;
end
$$;

-- The existing source save functions keep calling this; it now follows the shared rule.
create or replace function private.admin_record_slug_redirect(p_old_path text, p_new_path text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.record_slug_redirect(p_old_path, p_new_path);
end
$$;

-- A slug may not take an address that still redirects elsewhere.
create or replace function private.guard_redirected_slug()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare v_new text := '/'||tg_table_name||'/'||new.slug::text;
begin
  if tg_op = 'UPDATE' then
    if old.slug::text = new.slug::text then return new; end if;
    if exists(select 1 from public.redirects where old_path = v_new and new_path <> '/'||tg_table_name||'/'||old.slug::text) then
      raise exception 'that address redirects to another record' using errcode = '23505';
    end if;
  elsif exists(select 1 from public.redirects where old_path = v_new) then
    raise exception 'that address redirects to another record' using errcode = '23505';
  end if;
  return new;
end
$$;

-- Records a redirect when a previously public record changes its slug, whichever function made the change.
create or replace function private.redirect_public_slug()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old text := '/'||tg_table_name||'/'||old.slug::text;
  v_new text := '/'||tg_table_name||'/'||new.slug::text;
  v_public boolean;
begin
  if tg_table_name = 'excerpts' then
    -- The old row: publishing for the first time with a new slug is not a public change.
    v_public := coalesce((pg_catalog.to_jsonb(old)->>'first_published_at')::timestamptz <= pg_catalog.now(), false);
  elsif tg_table_name = 'authors' then
    v_public := exists(select 1 from public.excerpts e where e.first_published_at <= pg_catalog.now()
      and (e.author_id = old.id or exists(select 1 from public.book_authors ba where ba.book_id=e.book_id and ba.author_id=old.id)));
  elsif tg_table_name = 'books' then
    v_public := exists(select 1 from public.excerpts e where e.first_published_at <= pg_catalog.now() and e.book_id = old.id);
  else
    v_public := exists(select 1 from public.excerpt_topics et join public.excerpts e on e.id=et.excerpt_id
      where et.topic_id = old.id and e.first_published_at <= pg_catalog.now());
  end if;
  -- An address that is already a redirect target has been public, even if its content has since moved.
  if v_public or exists(select 1 from public.redirects where new_path = v_old) then
    perform private.record_slug_redirect(v_old, v_new);
  else
    delete from public.redirects where old_path = v_new and new_path = v_old;
  end if;
  return null;
end
$$;

revoke all on function private.record_slug_redirect(text,text), private.guard_redirected_slug(), private.redirect_public_slug() from public, anon;
grant execute on function private.record_slug_redirect(text,text), private.guard_redirected_slug(), private.redirect_public_slug() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['excerpts','authors','books','topics'] loop
    execute pg_catalog.format('create trigger %I before insert or update of slug on public.%I for each row execute function private.guard_redirected_slug()', t||'_slug_guard', t);
    execute pg_catalog.format('create trigger %I after update of slug on public.%I for each row when (old.slug::text is distinct from new.slug::text) execute function private.redirect_public_slug()', t||'_slug_redirect', t);
  end loop;
end $$;

insert into private.schema_migrations(version, description)
values ('20261202050110', 'homepage management and slug redirects')
on conflict (version) do nothing;

commit;
