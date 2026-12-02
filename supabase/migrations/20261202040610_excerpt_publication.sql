-- Phase 04.5 publication and scheduling.
-- Additive only: one helper and two functions. No table, column, policy or existing row changes.
-- Requires 20261201040410 (working drafts). Publication is explicit: autosave, recovery and reconnection never call these functions.
begin;

-- The one definition of an excerpt's effective state. A due scheduled excerpt is published; no job is needed.
create or replace function private.excerpt_effective_state(p_status public.publication_status, p_publish_at timestamptz, p_deleted_at timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_deleted_at is not null then 'recycled'
    when p_status in ('published','scheduled') and p_publish_at is not null and p_publish_at <= now() then 'published'
    when p_status in ('published','scheduled') then 'scheduled'
    else p_status::text
  end
$$;
revoke all on function private.excerpt_effective_state(public.publication_status,timestamptz,timestamptz) from public, anon;
grant execute on function private.excerpt_effective_state(public.publication_status,timestamptz,timestamptz) to authenticated;

-- Publishes, schedules or updates an excerpt by applying its latest confirmed working draft in one transaction.
-- The working draft's server-issued revision binds the confirmation to the exact snapshot; the snapshot is read here, not trusted from the caller.
-- Without a working draft the committed content is published unchanged.
-- p_action: publish_now (draft, unpublished, scheduled) | schedule (draft, unpublished) | update_scheduled (scheduled) | publish_changes (published, including due scheduled).
create or replace function public.admin_publish_excerpt(
  p_id uuid,
  p_action text,
  p_operation_id uuid,
  p_expected_state text,
  p_base_revision bigint,
  p_draft_revision bigint,
  p_publish_at timestamptz,
  p_slug text
) returns public.excerpts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old public.excerpts;
  v_record public.excerpts;
  v_draft public.excerpt_working_drafts;
  v_snap jsonb;
  v_state text;
  v_after text;
  v_content text;
  v_receipt jsonb;
  v_slug text := pg_catalog.btrim(p_slug);
  v_status public.publication_status;
  v_publish_at timestamptz;
  v_first timestamptz;
  v_title text; v_body text; v_author uuid; v_book uuid; v_edition uuid; v_topics uuid[];
  v_chapter text; v_page text; v_url text; v_context text; v_seo_title text; v_seo_description text;
  v_class public.excerpt_classification; v_source_title text; v_source_date text;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_operation_id is null or p_base_revision is null or v_slug is null or v_slug = ''
    or p_action is null or p_action not in ('publish_now','schedule','update_scheduled','publish_changes')
    or p_expected_state is null or p_expected_state not in ('draft','unpublished','scheduled','published') then
    raise exception 'invalid publication request' using errcode='22023';
  end if;
  if (p_action = 'schedule') is distinct from (p_publish_at is not null) then
    raise exception 'a schedule needs a time, and other actions take none' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  -- A retry (lost response) repeats nothing; a reused identifier with other parameters is refused.
  v_content := pg_catalog.md5(jsonb_build_array(
    p_action,p_expected_state,p_base_revision,p_draft_revision,extract(epoch from p_publish_at)::text,v_slug
  )::text);
  select metadata into v_receipt from public.admin_activity
  where action='excerpt.publication' and entity_id=p_id and metadata->>'mutation_id'=p_operation_id::text
  limit 1;
  if found then
    if v_receipt->>'content' is distinct from v_content then
      raise exception 'operation identifier reused' using errcode='22023';
    end if;
    select * into v_record from public.excerpts where id=p_id;
    if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
    return v_record;
  end if;

  select * into v_old from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  if v_old.deleted_at is not null then raise exception 'excerpt unavailable' using errcode='23503'; end if;

  -- The state is rechecked here, at the moment of the change: a schedule that has come due is no longer schedulable.
  v_state := private.excerpt_effective_state(v_old.status, v_old.publish_at, v_old.deleted_at);
  if v_state is distinct from p_expected_state then
    raise exception 'state changed' using errcode='40001';
  end if;
  if not (
    (p_action='publish_now' and v_state in ('draft','unpublished','scheduled'))
    or (p_action='schedule' and v_state in ('draft','unpublished'))
    or (p_action='update_scheduled' and v_state='scheduled')
    or (p_action='publish_changes' and v_state='published')
  ) then
    raise exception 'action not available' using errcode='55000';
  end if;
  if p_action='schedule' and (p_publish_at <= now() or p_publish_at > now() + interval '10 years') then
    raise exception 'schedule time out of range' using errcode='22023';
  end if;
  if v_old.revision is distinct from p_base_revision then
    raise exception 'stale revision' using errcode='40001';
  end if;

  select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id for update;
  if found then
    if v_draft.draft_revision is distinct from p_draft_revision or v_draft.base_revision <> v_old.revision then
      raise exception 'stale draft' using errcode='40001';
    end if;
    v_snap := v_draft.snapshot;
    v_title := nullif(pg_catalog.btrim(v_snap->>'title'),'');
    v_body := v_snap->>'body';
    v_author := nullif(v_snap->>'author_id','')::uuid;
    v_book := nullif(v_snap->>'book_id','')::uuid;
    v_edition := nullif(v_snap->>'edition_id','')::uuid;
    v_topics := coalesce((select pg_catalog.array_agg(t.value::uuid order by t.ordinality) from pg_catalog.jsonb_array_elements_text(coalesce(v_snap->'topic_ids','[]'::jsonb)) with ordinality t(value,ordinality)),'{}'::uuid[]);
    v_chapter := nullif(pg_catalog.btrim(v_snap->>'chapter'),'');
    v_page := nullif(pg_catalog.btrim(v_snap->>'page_reference'),'');
    v_url := nullif(pg_catalog.btrim(v_snap->>'source_url'),'');
    v_context := nullif(pg_catalog.btrim(v_snap->>'context'),'');
    v_seo_title := nullif(pg_catalog.btrim(v_snap->>'seo_title'),'');
    v_seo_description := nullif(pg_catalog.btrim(v_snap->>'seo_description'),'');
    v_class := nullif(v_snap->>'classification','')::public.excerpt_classification;
    v_source_title := nullif(pg_catalog.btrim(v_snap->>'source_title'),'');
    v_source_date := nullif(pg_catalog.btrim(v_snap->>'source_date_label'),'');
  else
    if p_draft_revision is not null then raise exception 'stale draft' using errcode='40001'; end if;
    if p_action in ('update_scheduled','publish_changes') then
      raise exception 'there are no working changes to apply' using errcode='55000';
    end if;
    v_title := v_old.title; v_body := v_old.body; v_author := v_old.author_id; v_book := v_old.book_id; v_edition := v_old.edition_id;
    v_topics := coalesce((select pg_catalog.array_agg(topic_id order by topic_id) from public.excerpt_topics where excerpt_id=p_id),'{}'::uuid[]);
    v_chapter := v_old.chapter; v_page := v_old.page_reference; v_url := v_old.source_url; v_context := v_old.context;
    v_seo_title := v_old.seo_title; v_seo_description := v_old.seo_description; v_class := v_old.classification;
    v_source_title := v_old.source_title; v_source_date := v_old.source_date_label;
  end if;

  if v_body is null or v_body = '' then raise exception 'an excerpt needs a passage' using errcode='22023'; end if;
  if v_slug = 'excerpt-'||pg_catalog.replace(p_id::text,'-','') then
    raise exception 'a permanent slug is required' using errcode='22023';
  end if;
  -- A public address does not change while the excerpt is live.
  if v_state='published' and v_slug is distinct from v_old.slug::text then
    raise exception 'the slug cannot change while published' using errcode='55000';
  end if;

  if pg_catalog.cardinality(v_topics) <> (select pg_catalog.count(distinct selected.id) from pg_catalog.unnest(v_topics) as selected(id)) then
    raise exception 'duplicate topic' using errcode='23505';
  end if;
  if v_author is not null then
    perform 1 from public.authors where id=v_author and deleted_at is null for key share;
    if not found then raise exception 'author unavailable' using errcode='23503'; end if;
  end if;
  if v_book is not null then
    perform 1 from public.books where id=v_book and deleted_at is null for key share;
    if not found then raise exception 'book unavailable' using errcode='23503'; end if;
  end if;
  if v_edition is not null then
    perform 1 from public.editions where id=v_edition and book_id=v_book and deleted_at is null for key share;
    if not found then raise exception 'edition unavailable for selected book' using errcode='23503'; end if;
  end if;
  perform 1 from public.topics where id=any(v_topics) order by id for key share;
  if exists(select 1 from pg_catalog.unnest(v_topics) selected(id) left join public.topics t on t.id=selected.id where t.id is null or t.deleted_at is not null) then
    raise exception 'topic unavailable' using errcode='23503';
  end if;

  -- Timestamps. The first publication time survives every later change; it is the time the excerpt first becomes live.
  -- A first time still in the future means the excerpt has never been live and follows its schedule.
  v_first := v_old.first_published_at;
  if p_action = 'publish_now' then
    v_status := 'published'; v_publish_at := now();
    if v_first is null or v_first > now() then v_first := v_publish_at; end if;
  elsif p_action = 'schedule' then
    v_status := 'scheduled'; v_publish_at := p_publish_at;
    if v_first is null or v_first > now() then v_first := v_publish_at; end if;
  elsif p_action = 'update_scheduled' then
    v_status := 'scheduled'; v_publish_at := v_old.publish_at;
  else
    -- Publish changes: a due scheduled excerpt is recorded as published; its original time is kept.
    v_status := 'published'; v_publish_at := v_old.publish_at;
    v_first := coalesce(v_first, v_old.publish_at);
  end if;

  update public.excerpts set
    slug=v_slug, title=v_title, body=v_body, author_id=v_author, book_id=v_book, edition_id=v_edition,
    chapter=v_chapter, page_reference=v_page, source_url=v_url, context=v_context, seo_title=v_seo_title, seo_description=v_seo_description,
    classification=v_class, source_title=v_source_title, source_date_label=v_source_date,
    status=v_status, publish_at=v_publish_at, first_published_at=v_first
  where id=p_id and revision=p_base_revision returning * into v_record;
  if not found then raise exception 'stale revision' using errcode='40001'; end if;

  delete from public.excerpt_topics where excerpt_id=p_id;
  insert into public.excerpt_topics(excerpt_id,topic_id) select p_id, selected.id from pg_catalog.unnest(v_topics) selected(id);
  delete from public.excerpt_working_drafts where excerpt_id=p_id;

  perform private.admin_record_source_revision(
    'excerpt',p_id,v_record.revision,
    jsonb_build_object('excerpt',to_jsonb(v_record),'topic_ids',to_jsonb(v_topics))
  );
  v_after := private.excerpt_effective_state(v_record.status, v_record.publish_at, v_record.deleted_at);
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.publication','excerpt',p_id,jsonb_build_object(
    'mutation_id',p_operation_id,'operation',p_action,'from',v_state,'to',v_after,'revision',v_record.revision,
    'publish_at',v_record.publish_at,'content',v_content
  ));
  return v_record;
end
$$;

-- State-only changes. Working changes are never applied, lost or published; they stay attached to the new revision.
-- p_action: unpublish (published) | return_to_draft (scheduled, unpublished) | reschedule (scheduled; never a published excerpt).
create or replace function public.admin_set_excerpt_state(
  p_id uuid,
  p_action text,
  p_operation_id uuid,
  p_expected_state text,
  p_base_revision bigint,
  p_publish_at timestamptz
) returns public.excerpts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old public.excerpts;
  v_record public.excerpts;
  v_state text;
  v_after text;
  v_content text;
  v_receipt jsonb;
  v_status public.publication_status;
  v_publish_at timestamptz;
  v_first timestamptz;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_operation_id is null or p_base_revision is null
    or p_action is null or p_action not in ('unpublish','return_to_draft','reschedule')
    or p_expected_state is null or p_expected_state not in ('draft','unpublished','scheduled','published') then
    raise exception 'invalid publication request' using errcode='22023';
  end if;
  if (p_action = 'reschedule') is distinct from (p_publish_at is not null) then
    raise exception 'a schedule needs a time, and other actions take none' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  v_content := pg_catalog.md5(jsonb_build_array(p_action,p_expected_state,p_base_revision,extract(epoch from p_publish_at)::text)::text);
  select metadata into v_receipt from public.admin_activity
  where action='excerpt.publication' and entity_id=p_id and metadata->>'mutation_id'=p_operation_id::text
  limit 1;
  if found then
    if v_receipt->>'content' is distinct from v_content then
      raise exception 'operation identifier reused' using errcode='22023';
    end if;
    select * into v_record from public.excerpts where id=p_id;
    if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
    return v_record;
  end if;

  select * into v_old from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  if v_old.deleted_at is not null then raise exception 'excerpt unavailable' using errcode='23503'; end if;

  v_state := private.excerpt_effective_state(v_old.status, v_old.publish_at, v_old.deleted_at);
  if v_state is distinct from p_expected_state then
    raise exception 'state changed' using errcode='40001';
  end if;
  if not (
    (p_action='unpublish' and v_state='published')
    or (p_action='return_to_draft' and v_state in ('scheduled','unpublished'))
    or (p_action='reschedule' and v_state='scheduled')
  ) then
    raise exception 'action not available' using errcode='55000';
  end if;
  if p_action='reschedule' and (p_publish_at <= now() or p_publish_at > now() + interval '10 years') then
    raise exception 'schedule time out of range' using errcode='22023';
  end if;
  if v_old.revision is distinct from p_base_revision then
    raise exception 'stale revision' using errcode='40001';
  end if;

  v_status := v_old.status; v_publish_at := v_old.publish_at; v_first := v_old.first_published_at;
  if p_action = 'unpublish' then
    v_status := 'unpublished';
  elsif p_action = 'reschedule' then
    v_publish_at := p_publish_at;
    if v_first is null or v_first > now() then v_first := p_publish_at; end if;
  else
    v_status := 'draft';
    -- A schedule that never went live leaves no publication history behind.
    if v_old.status = 'scheduled' and (v_first is null or v_first > now()) then v_publish_at := null; v_first := null; end if;
  end if;

  update public.excerpts set status=v_status, publish_at=v_publish_at, first_published_at=v_first
  where id=p_id and revision=p_base_revision returning * into v_record;
  if not found then raise exception 'stale revision' using errcode='40001'; end if;

  -- The working draft stays and follows the new committed revision.
  update public.excerpt_working_drafts set base_revision=v_record.revision where excerpt_id=p_id and base_revision=v_old.revision;

  perform private.admin_record_source_revision(
    'excerpt',p_id,v_record.revision,
    jsonb_build_object('excerpt',to_jsonb(v_record),'topic_ids',(select coalesce(jsonb_agg(topic_id order by topic_id),'[]'::jsonb) from public.excerpt_topics where excerpt_id=p_id))
  );
  v_after := private.excerpt_effective_state(v_record.status, v_record.publish_at, v_record.deleted_at);
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.publication','excerpt',p_id,jsonb_build_object(
    'mutation_id',p_operation_id,'operation',p_action,'from',v_state,'to',v_after,'revision',v_record.revision,
    'publish_at',v_record.publish_at,'content',v_content
  ));
  return v_record;
end
$$;

revoke all on function public.admin_publish_excerpt(uuid,text,uuid,text,bigint,bigint,timestamptz,text) from public, anon;
revoke all on function public.admin_set_excerpt_state(uuid,text,uuid,text,bigint,timestamptz) from public, anon;
grant execute on function public.admin_publish_excerpt(uuid,text,uuid,text,bigint,bigint,timestamptz,text) to authenticated;
grant execute on function public.admin_set_excerpt_state(uuid,text,uuid,text,bigint,timestamptz) to authenticated;

insert into private.schema_migrations(version,description)
values('20261202040610','excerpt publication and scheduling')
on conflict(version) do nothing;

commit;
