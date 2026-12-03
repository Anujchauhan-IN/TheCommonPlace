-- Author spotlight eligibility includes every co-author of a passage's work, not only the first.
-- An explicit excerpt author still replaces the work's authors. Only admin_save_homepage changes, in those two
-- checks; its signature, security, grants, locking, revision and audit behaviour are as before. No data changes.
begin;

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
            and coalesce(e.author_id = v_entity, exists(select 1 from public.book_authors ba where ba.book_id=e.book_id and ba.author_id=v_entity))) then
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
      if (v_item.value->>'key' = 'author' and not coalesce(v_excerpt.author_id = v_entity, exists(select 1 from public.book_authors ba where ba.book_id=v_excerpt.book_id and ba.author_id=v_entity)))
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

insert into private.schema_migrations(version, description)
values ('20261203080110', 'author spotlight co-author eligibility')
on conflict (version) do nothing;

commit;
