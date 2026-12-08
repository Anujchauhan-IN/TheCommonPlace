-- A passage is attributed only to its own author (operator decision, 8 December 2026). A work's authors are no longer
-- borrowed by its passages in search, the author directory or the author spotlight. Book pages and book search are unchanged.
-- Forward-only: four functions replaced, differing from their previous definitions only in those clauses, and the search
-- index rebuilt. No content row, policy or grant is changed. Ship together with the application change.
-- Refuses to apply while the author spotlight holds a passage that does not name its author. Remove those passages in the
-- Homepage Manager first; nothing is removed here.
-- Tested on an in-memory PostgreSQL 17 engine (tests/direct-attribution-migration.test.ts), not yet on Supabase.
begin;

do $$
declare v_invalid text;
begin
  -- Locked as a homepage save locks them, so no save can add such a passage before this commits.
  perform 1 from public.homepage_sections order by id for update;
  select pg_catalog.string_agg(h.excerpt_id::text, ', ' order by h.position) into v_invalid
  from public.homepage_sections s
  join public.homepage_selections h on h.section_id = s.id
  join public.excerpts e on e.id = h.excerpt_id
  where s.section_key = 'author' and not coalesce(e.author_id = (
    select x.author_id from public.homepage_selections x where x.section_id = s.id and x.author_id is not null limit 1), false);
  if v_invalid is not null then
    raise exception 'author spotlight holds passage(s) not naming its author: %; nothing was changed', v_invalid;
  end if;
end $$;

create or replace function private.refresh_excerpt_search(p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_ids is null or cardinality(p_ids) = 0 then return; end if;
  -- One refresh at a time, so concurrent edits of related records cannot leave a stale document.
  perform pg_advisory_xact_lock(hashtext('commonplace.excerpt_search'));

  delete from public.excerpt_search s where s.excerpt_id = any(p_ids) and not exists (
    select 1 from public.excerpts e where e.id = s.excerpt_id and e.deleted_at is null and e.status in ('published','scheduled'));

  insert into public.excerpt_search(excerpt_id, document, names)
  select e.id,
    setweight(to_tsvector('pg_catalog.simple', coalesce(e.title, '')), 'A')
      || setweight(to_tsvector('pg_catalog.simple', concat_ws(' ', who.names, work.titles)), 'B')
      || setweight(to_tsvector('pg_catalog.simple', concat_ws(' ', subject.names, edition.translator)), 'C')
      || setweight(to_tsvector('pg_catalog.simple', e.body), 'D'),
    lower(concat_ws(E'\n', e.title, work.titles, who.names))
  from public.excerpts e
  -- A standalone source title is shown, and therefore searchable, only without a work.
  cross join lateral (
    select case when e.book_id is null then e.source_title
      else (select concat_ws(E'\n', b.title, b.original_title) from public.books b where b.id = e.book_id and b.deleted_at is null)
    end as titles
  ) work
  -- Only the passage's own author. The work's authors are never borrowed.
  cross join lateral (
    select string_agg(a.name, E'\n' order by a.name, a.id) as names from public.authors a
    where a.deleted_at is null and a.id = e.author_id
  ) who
  cross join lateral (
    select string_agg(t.name, E'\n' order by t.name, t.id) as names
    from public.excerpt_topics et join public.topics t on t.id = et.topic_id
    where et.excerpt_id = e.id and t.deleted_at is null
  ) subject
  cross join lateral (
    select (select d.translator from public.editions d where d.id = e.edition_id and d.deleted_at is null) as translator
  ) edition
  where e.id = any(p_ids) and e.deleted_at is null and e.status in ('published','scheduled')
  on conflict (excerpt_id) do update set document = excluded.document, names = excluded.names;
end
$$;

create or replace function public.search_excerpts(
  p_q text default null, p_author text default null, p_book text default null, p_topic text default null,
  p_classification text default null, p_from integer default null, p_to integer default null,
  p_sort text default null, p_page integer default 1, p_size integer default 20
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_q text := btrim(left(coalesce(p_q, ''), 200));
  v_sort text := coalesce(p_sort, case when btrim(coalesce(p_q, '')) = '' then 'newest' else 'relevance' end);
  v_size integer := least(greatest(coalesce(p_size, 20), 1), 50);
  v_query tsquery;
  v_patterns text[];
  v_result jsonb;
begin
  if v_q <> '' then
    v_query := websearch_to_tsquery('pg_catalog.simple', v_q);
    -- Partial name and title matching applies to plain keywords, not to phrases, exclusions or OR.
    if position('"' in v_q) = 0 and v_q !~ '(^|\s)-' and v_q !~* '(^|\s)or(\s|$)' then
      select array_agg('%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%' order by length(term) desc, term)
      into v_patterns from regexp_split_to_table(lower(v_q), '\s+') term where length(term) >= 2;
    end if;
  end if;

  with hits as materialized (
    select s.excerpt_id from public.excerpt_search s where v_q <> '' and s.document @@ v_query
    union
    -- The first, longest pattern lets the trigram index apply.
    select s.excerpt_id from public.excerpt_search s
    where v_patterns is not null and s.names like v_patterns[1] and s.names like all (v_patterns)
  ), matched as (
    select e.id, e.publish_at,
      case when v_q = '' then 0 else coalesce((
        select ts_rank(s.document, v_query) + case when v_patterns is not null and s.names like all (v_patterns) then 1 else 0 end
        from public.excerpt_search s where s.excerpt_id = e.id), 0) end as rank,
      case when v_sort = 'author' then
        (select lower(a.name) from public.authors a where a.id = e.author_id and a.deleted_at is null) end as author_name
    from public.excerpts e
    where private.excerpt_is_visible(e)
      and (v_q = '' or e.id in (select h.excerpt_id from hits h))
      and (p_author is null or exists (
        select 1 from public.authors a where a.slug operator(extensions.=) p_author::extensions.citext and a.deleted_at is null
          and a.id = e.author_id))
      and (p_book is null or exists (
        select 1 from public.books b where b.id = e.book_id and b.deleted_at is null
          and b.slug operator(extensions.=) p_book::extensions.citext))
      and (p_topic is null or exists (
        select 1 from public.excerpt_topics et join public.topics t on t.id = et.topic_id
        where et.excerpt_id = e.id and t.deleted_at is null and t.slug operator(extensions.=) p_topic::extensions.citext))
      and (p_classification is null or e.classification::text = p_classification)
      -- The work's original publication year; an unknown year is excluded only while this filter is set.
      and ((p_from is null and p_to is null) or exists (
        select 1 from public.books b where b.id = e.book_id and b.deleted_at is null and b.publication_year is not null
          and (p_from is null or b.publication_year >= p_from) and (p_to is null or b.publication_year <= p_to)))
  ), numbered as (
    select m.id, count(*) over () as total, row_number() over (order by
      case when v_sort = 'relevance' then m.rank end desc nulls last,
      case when v_sort = 'author' then m.author_name end asc nulls last,
      case when v_sort = 'oldest' then m.publish_at end asc,
      case when v_sort = 'oldest' then m.id end asc,
      m.publish_at desc, m.id desc) as position
    from matched m
  ), paging as (
    -- A page past the end shows the last page.
    select coalesce(max(total), 0) as total,
      least(greatest(coalesce(p_page, 1), 1), greatest(ceil(coalesce(max(total), 0)::numeric / v_size), 1))::integer as page
    from numbered
  )
  select jsonb_build_object('total', p.total, 'page', p.page, 'ids', coalesce((
    select jsonb_agg(n.id order by n.position) from numbered n
    where n.position > (p.page - 1) * v_size and n.position <= p.page * v_size), '[]'::jsonb))
  into v_result from paging p;
  return v_result;
end
$$;

create or replace function public.search_directory(
  p_kind text, p_q text default null, p_page integer default 1, p_size integer default 20
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_size integer := least(greatest(coalesce(p_size, 20), 1), 50);
  v_patterns text[];
  v_result jsonb;
begin
  select array_agg('%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  into v_patterns from regexp_split_to_table(lower(btrim(left(coalesce(p_q, ''), 200))), '\s+') term where term <> '';

  with visible as materialized (
    select e.id, e.book_id, e.author_id, e.publish_at from public.excerpts e where private.excerpt_is_visible(e)
  ), links as (
    select v.author_id as source_id, v.id as excerpt_id, v.publish_at from visible v where p_kind = 'authors' and v.author_id is not null
    union all
    select v.book_id, v.id, v.publish_at from visible v where p_kind = 'books' and v.book_id is not null
    union all
    select et.topic_id, v.id, v.publish_at from visible v join public.excerpt_topics et on et.excerpt_id = v.id where p_kind = 'topics'
  ), sources as (
    select a.id, a.name, a.name as haystack from public.authors a where p_kind = 'authors' and a.deleted_at is null
    union all
    select b.id, b.title, concat_ws(E'\n', b.title, b.original_title, (
      select string_agg(a.name, E'\n') from public.book_authors ba join public.authors a on a.id = ba.author_id
      where ba.book_id = b.id and a.deleted_at is null))
    from public.books b where p_kind = 'books' and b.deleted_at is null
    union all
    select t.id, t.name, t.name from public.topics t where p_kind = 'topics' and t.deleted_at is null
  ), matched as (
    select s.id, s.name, count(*) as passages,
      case when p_kind = 'books' then (array_agg(l.excerpt_id order by l.publish_at desc, l.excerpt_id desc))[1:2] end as previews
    from sources s join links l on l.source_id = s.id
    where v_patterns is null or lower(s.haystack) like all (v_patterns)
    group by s.id, s.name
  ), numbered as (
    select m.*, count(*) over () as total, row_number() over (order by lower(m.name), m.id) as position from matched m
  ), paging as (
    select coalesce(max(total), 0) as total,
      least(greatest(coalesce(p_page, 1), 1), greatest(ceil(coalesce(max(total), 0)::numeric / v_size), 1))::integer as page
    from numbered
  )
  select jsonb_build_object('total', p.total, 'page', p.page, 'items', coalesce((
    select jsonb_agg(jsonb_build_object('id', n.id, 'count', n.passages, 'previews', coalesce(to_jsonb(n.previews), '[]'::jsonb)) order by n.position)
    from numbered n where n.position > (p.page - 1) * v_size and n.position <= p.page * v_size), '[]'::jsonb))
  into v_result from paging p;
  return v_result;
end
$$;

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
            and coalesce(e.author_id = v_entity, false)) then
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
      -- Attribution is required of every author spotlight passage, including one already placed.
      if v_item.value->>'key' = 'author' and not coalesce(v_excerpt.author_id = v_entity, false) then
        raise exception 'excerpt does not belong to the spotlight' using errcode='23514', detail=v_id::text;
      end if;
      if v_entity is not distinct from v_old_entity
        and exists(select 1 from public.homepage_selections where section_id=v_section and excerpt_id=v_id) then
        continue;
      end if;
      if not private.excerpt_is_visible(v_excerpt) then
        raise exception 'excerpt is not published' using errcode='23514', detail=v_id::text;
      end if;
      if v_item.value->>'key' = 'bookshelf' and v_excerpt.book_id is distinct from v_entity then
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

-- The index still holds borrowed author names until it is rebuilt.
select private.refresh_excerpt_search(array(select id from public.excerpts));

insert into private.schema_migrations(version,description)
values('20261209100110','direct excerpt attribution')
on conflict(version) do nothing;

commit;
