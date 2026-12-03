-- Phase 06: maintained public search index and read-only discovery functions.
-- The index holds only committed, publicly attributable metadata of published and scheduled excerpts.
-- Private working drafts, editorial context, SEO fields and unreferenced records are never copied into it.
begin;

create table public.excerpt_search (
  excerpt_id uuid primary key references public.excerpts(id) on delete cascade,
  document tsvector not null,
  names text not null
);
create index excerpt_search_document_idx on public.excerpt_search using gin (document);
create index excerpt_search_names_idx on public.excerpt_search using gin (names extensions.gin_trgm_ops);

alter table public.excerpt_search enable row level security;
-- A scheduled excerpt is indexed in advance; this policy hides it until it is due.
create policy excerpt_search_public_read on public.excerpt_search for select to anon, authenticated
using (exists (select 1 from public.excerpts e where e.id = excerpt_id and private.excerpt_is_visible(e)));
revoke all on public.excerpt_search from public, anon, authenticated;
grant select on public.excerpt_search to anon, authenticated;

-- Definer because no client role may write the index; reachable only through the triggers below.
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
  -- An explicit attribution replaces the work's authors.
  cross join lateral (
    select string_agg(a.name, E'\n' order by a.name, a.id) as names from public.authors a
    where a.deleted_at is null and (a.id = e.author_id or (e.author_id is null and exists (
      select 1 from public.book_authors ba where ba.book_id = e.book_id and ba.author_id = a.id)))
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

create or replace function private.excerpt_search_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_ids uuid[];
begin
  if tg_table_name = 'excerpts' then
    v_ids := array[(v_new->>'id')::uuid];
  elsif tg_table_name = 'excerpt_topics' then
    v_ids := array[(v_new->>'excerpt_id')::uuid, (v_old->>'excerpt_id')::uuid];
  elsif tg_table_name = 'books' then
    select array_agg(e.id) into v_ids from public.excerpts e where e.book_id = (v_new->>'id')::uuid;
  elsif tg_table_name = 'book_authors' then
    select array_agg(e.id) into v_ids from public.excerpts e
    where e.book_id in ((v_new->>'book_id')::uuid, (v_old->>'book_id')::uuid);
  elsif tg_table_name = 'authors' then
    select array_agg(e.id) into v_ids from public.excerpts e
    where e.author_id = (v_new->>'id')::uuid
       or e.book_id in (select ba.book_id from public.book_authors ba where ba.author_id = (v_new->>'id')::uuid);
  elsif tg_table_name = 'editions' then
    select array_agg(e.id) into v_ids from public.excerpts e where e.edition_id = (v_new->>'id')::uuid;
  elsif tg_table_name = 'topics' then
    select array_agg(et.excerpt_id) into v_ids from public.excerpt_topics et where et.topic_id = (v_new->>'id')::uuid;
  end if;
  perform private.refresh_excerpt_search(array_remove(v_ids, null));
  return null;
end
$$;

revoke all on function private.refresh_excerpt_search(uuid[]) from public, anon, authenticated;
revoke all on function private.excerpt_search_changed() from public, anon, authenticated;

create trigger excerpts_search_refresh
after insert or update of title, body, status, deleted_at, source_title, author_id, book_id, edition_id on public.excerpts
for each row execute function private.excerpt_search_changed();
create trigger excerpt_topics_search_refresh after insert or update or delete on public.excerpt_topics
for each row execute function private.excerpt_search_changed();
create trigger book_authors_search_refresh after insert or update or delete on public.book_authors
for each row execute function private.excerpt_search_changed();
create trigger books_search_refresh after update of title, original_title, deleted_at on public.books
for each row execute function private.excerpt_search_changed();
create trigger authors_search_refresh after update of name, deleted_at on public.authors
for each row execute function private.excerpt_search_changed();
create trigger editions_search_refresh after update of translator, deleted_at on public.editions
for each row execute function private.excerpt_search_changed();
create trigger topics_search_refresh after update of name, deleted_at on public.topics
for each row execute function private.excerpt_search_changed();

select private.refresh_excerpt_search((select array_agg(id) from public.excerpts));

-- Returns {total, page, ids}. One row, so the Data API row limit cannot truncate it.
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
      case when v_sort = 'author' then lower(coalesce(
        (select a.name from public.authors a where a.id = e.author_id and a.deleted_at is null),
        (select a.name from public.book_authors ba join public.authors a on a.id = ba.author_id
         where e.author_id is null and ba.book_id = e.book_id and a.deleted_at is null order by ba.position limit 1)
      )) end as author_name
    from public.excerpts e
    where private.excerpt_is_visible(e)
      and (v_q = '' or e.id in (select h.excerpt_id from hits h))
      and (p_author is null or exists (
        select 1 from public.authors a where a.slug operator(extensions.=) p_author::extensions.citext and a.deleted_at is null
          and (a.id = e.author_id or (e.author_id is null and exists (
            select 1 from public.book_authors ba where ba.book_id = e.book_id and ba.author_id = a.id)))))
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

-- Returns {total, page, items: [{id, count, previews}]} for sources with at least one public passage.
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
    select ba.author_id, v.id, v.publish_at from visible v join public.book_authors ba on ba.book_id = v.book_id
    where p_kind = 'authors' and v.author_id is null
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

-- One random public slug. The excluded slug is returned only when it is the sole passage.
create or replace function public.random_excerpt(p_exclude text default null)
returns text language sql volatile security invoker set search_path = '' as $$
  select e.slug::text from public.excerpts e where private.excerpt_is_visible(e)
  order by (e.slug::text is not distinct from p_exclude), random() limit 1
$$;

revoke all on function public.search_excerpts(text,text,text,text,text,integer,integer,text,integer,integer) from public;
revoke all on function public.search_directory(text,text,integer,integer) from public;
revoke all on function public.random_excerpt(text) from public;
grant execute on function public.search_excerpts(text,text,text,text,text,integer,integer,text,integer,integer) to anon, authenticated;
grant execute on function public.search_directory(text,text,integer,integer) to anon, authenticated;
grant execute on function public.random_excerpt(text) to anon, authenticated;

insert into private.schema_migrations(version, description)
values ('20261203070110', 'public search')
on conflict (version) do nothing;

commit;
