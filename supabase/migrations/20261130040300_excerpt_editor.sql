begin;

create or replace function public.admin_save_excerpt(
  p_id uuid,
  p_expected_revision bigint,
  p_slug text,
  p_title text,
  p_body text,
  p_author_id uuid,
  p_book_id uuid,
  p_edition_id uuid,
  p_topic_ids uuid[],
  p_chapter text,
  p_page_reference text,
  p_source_url text,
  p_context text,
  p_seo_title text,
  p_seo_description text
) returns public.excerpts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_previous public.excerpts;
  v_record public.excerpts;
  v_topic_ids uuid[] := coalesce(p_topic_ids, '{}'::uuid[]);
  v_action text;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if cardinality(v_topic_ids) <> (select count(distinct selected.id) from unnest(v_topic_ids) as selected(id)) then
    raise exception 'duplicate topic' using errcode='23505';
  end if;

  if p_author_id is not null then
    perform 1 from public.authors where id=p_author_id and deleted_at is null for key share;
    if not found then raise exception 'author unavailable' using errcode='23503'; end if;
  end if;
  if p_book_id is not null then
    perform 1 from public.books where id=p_book_id and deleted_at is null for key share;
    if not found then raise exception 'book unavailable' using errcode='23503'; end if;
  end if;
  if p_edition_id is not null then
    perform 1 from public.editions where id=p_edition_id and book_id=p_book_id and deleted_at is null for key share;
    if not found then raise exception 'edition unavailable for selected book' using errcode='23503'; end if;
  end if;
  perform 1 from public.topics where id=any(v_topic_ids) order by id for key share;
  if exists(select 1 from unnest(v_topic_ids) selected(id) left join public.topics t on t.id=selected.id where t.id is null or t.deleted_at is not null) then
    raise exception 'topic unavailable' using errcode='23503';
  end if;

  if p_id is null then
    insert into public.excerpts(
      slug,title,body,author_id,book_id,edition_id,chapter,page_reference,source_url,context,seo_title,seo_description,status
    ) values (
      btrim(p_slug),nullif(btrim(p_title),''),p_body,p_author_id,p_book_id,p_edition_id,
      nullif(btrim(p_chapter),''),nullif(btrim(p_page_reference),''),nullif(btrim(p_source_url),''),
      nullif(btrim(p_context),''),nullif(btrim(p_seo_title),''),nullif(btrim(p_seo_description),''),'draft'
    ) returning * into v_record;
    v_action := 'excerpt.created';
  else
    select * into v_previous from public.excerpts where id=p_id for update;
    if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
    if v_previous.deleted_at is not null then raise exception 'excerpt unavailable' using errcode='23503'; end if;
    if v_previous.status in ('published','scheduled') then raise exception 'published excerpt requires working draft' using errcode='55000'; end if;
    if v_previous.revision <> p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    update public.excerpts set
      slug=btrim(p_slug),title=nullif(btrim(p_title),''),body=p_body,author_id=p_author_id,book_id=p_book_id,edition_id=p_edition_id,
      chapter=nullif(btrim(p_chapter),''),page_reference=nullif(btrim(p_page_reference),''),source_url=nullif(btrim(p_source_url),''),
      context=nullif(btrim(p_context),''),seo_title=nullif(btrim(p_seo_title),''),seo_description=nullif(btrim(p_seo_description),'')
    where id=p_id and revision=p_expected_revision returning * into v_record;
    if not found then raise exception 'stale revision' using errcode='40001'; end if;
    v_action := 'excerpt.updated';
  end if;

  delete from public.excerpt_topics where excerpt_id=v_record.id;
  insert into public.excerpt_topics(excerpt_id,topic_id)
  select v_record.id, selected.id from unnest(v_topic_ids) with ordinality selected(id,position);

  perform private.admin_record_source_revision(
    'excerpt',v_record.id,v_record.revision,
    jsonb_build_object('excerpt',to_jsonb(v_record),'topic_ids',to_jsonb(v_topic_ids))
  );
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),v_action,'excerpt',v_record.id,jsonb_build_object('slug',v_record.slug::text,'topic_count',cardinality(v_topic_ids)));
  return v_record;
end
$$;

create or replace function public.admin_count_excerpt_duplicates(
  p_body text,
  p_exclude_id uuid default null
) returns bigint
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_hash text;
  v_count bigint;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_body is null or p_body = '' then return 0; end if;
  v_hash := pg_catalog.encode(
    extensions.digest(pg_catalog.regexp_replace(pg_catalog.lower(p_body), '\s+', ' ', 'g'), 'sha256'),
    'hex'
  );
  select count(*) into v_count
  from public.excerpts
  where body_hash=v_hash
    and deleted_at is null
    and (p_exclude_id is null or id<>p_exclude_id);
  return v_count;
end
$$;

revoke all on function public.admin_save_excerpt(uuid,bigint,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text) from public,anon;
revoke all on function public.admin_count_excerpt_duplicates(text,uuid) from public,anon;
grant execute on function public.admin_save_excerpt(uuid,bigint,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text) to authenticated;
grant execute on function public.admin_count_excerpt_duplicates(text,uuid) to authenticated;

insert into private.schema_migrations(version,description)
values('20261130040300','excerpt editor transaction')
on conflict(version) do nothing;

commit;
