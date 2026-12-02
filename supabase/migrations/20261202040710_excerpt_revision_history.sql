-- Phase 04.6 revision history.
-- Additive: one nullable column, one helper, one new function and updated versions of functions from 20261201040410, 20261201040510 and 20261202040610
-- (create or replace, same signatures and grants). Applied migrations are not edited. Requires 20261202040610.
-- Autosave still writes only excerpt_working_drafts. An explicit save or publication that changes nothing no longer creates a revision.
begin;

alter table public.content_revisions add column if not exists action text check (action is null or pg_catalog.char_length(action) <= 60);

create or replace function private.admin_label_revision(p_entity_type text, p_entity_id uuid, p_revision bigint, p_action text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  update public.content_revisions set action=p_action where entity_type=p_entity_type and entity_id=p_entity_id and revision=p_revision;
end
$$;
revoke all on function private.admin_label_revision(text,uuid,bigint,text) from public, anon;
grant execute on function private.admin_label_revision(text,uuid,bigint,text) to authenticated;

create or replace function public.admin_commit_working_draft(
  p_id uuid,
  p_base_revision bigint,
  p_draft_revision bigint,
  p_mutation_id uuid,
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
  p_seo_description text,
  p_classification public.excerpt_classification,
  p_source_title text,
  p_source_date_label text
) returns public.excerpts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_record public.excerpts;
  v_draft public.excerpt_working_drafts;
  v_base bigint := p_base_revision;
  v_receipt jsonb;
  v_content text;
  v_new boolean := false;
  v_first boolean := false;
  v_same boolean := false;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_mutation_id is null then
    raise exception 'invalid commit' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  -- Fingerprint of the submitted content, so a reused identifier cannot silently discard different text.
  v_content := pg_catalog.md5(jsonb_build_array(
    p_slug,p_title,p_body,p_author_id,p_book_id,p_edition_id,p_topic_ids,p_chapter,p_page_reference,p_source_url,
    p_context,p_seo_title,p_seo_description,p_classification,p_source_title,p_source_date_label
  )::text);
  select metadata into v_receipt from public.admin_activity
  where metadata ? 'mutation_id' and metadata->>'mutation_id'=p_mutation_id::text
    and action='excerpt.committed' and entity_id=p_id
  limit 1;
  if found then
    if v_receipt->>'content' is distinct from v_content then
      raise exception 'mutation identifier reused' using errcode='22023';
    end if;
    select * into v_record from public.excerpts where id=p_id;
    if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
    return v_record;
  end if;

  select * into v_record from public.excerpts where id=p_id for update;
  if not found then
    if p_base_revision is not null or p_draft_revision is not null then
      raise exception 'excerpt not found' using errcode='P0002';
    end if;
    insert into public.excerpts(id,slug,body,status) values(p_id,pg_catalog.btrim(p_slug),p_body,'draft') returning * into v_record;
    v_base := v_record.revision;
    v_new := true;
  else
    if v_record.revision is distinct from p_base_revision then
      raise exception 'stale revision' using errcode='40001';
    end if;
    select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id for update;
    if found then
      if v_draft.draft_revision is distinct from p_draft_revision or v_draft.base_revision <> v_record.revision then
        raise exception 'stale draft' using errcode='40001';
      end if;
    elsif p_draft_revision is not null then
      raise exception 'stale draft' using errcode='40001';
    end if;
  end if;

  -- An explicit save that changes nothing creates no revision. Published and scheduled excerpts still take the protected path below.
  v_first := not exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=p_id);
  if not v_new and not v_first and v_record.status in ('draft','unpublished') then
    v_same := v_record.slug::text = pg_catalog.btrim(p_slug)
      and v_record.title is not distinct from nullif(pg_catalog.btrim(p_title),'')
      and v_record.body = p_body
      and v_record.author_id is not distinct from p_author_id and v_record.book_id is not distinct from p_book_id and v_record.edition_id is not distinct from p_edition_id
      and v_record.chapter is not distinct from nullif(pg_catalog.btrim(p_chapter),'')
      and v_record.page_reference is not distinct from nullif(pg_catalog.btrim(p_page_reference),'')
      and v_record.source_url is not distinct from nullif(pg_catalog.btrim(p_source_url),'')
      and v_record.context is not distinct from nullif(pg_catalog.btrim(p_context),'')
      and v_record.seo_title is not distinct from nullif(pg_catalog.btrim(p_seo_title),'')
      and v_record.seo_description is not distinct from nullif(pg_catalog.btrim(p_seo_description),'')
      and v_record.classification is not distinct from p_classification
      and v_record.source_title is not distinct from nullif(pg_catalog.btrim(p_source_title),'')
      and v_record.source_date_label is not distinct from nullif(pg_catalog.btrim(p_source_date_label),'')
      and coalesce((select pg_catalog.array_agg(topic_id order by topic_id) from public.excerpt_topics where excerpt_id=p_id),'{}'::uuid[])
        = coalesce((select pg_catalog.array_agg(t.id order by t.id) from pg_catalog.unnest(coalesce(p_topic_ids,'{}'::uuid[])) as t(id)),'{}'::uuid[]);
  end if;
  if not v_same then
  -- Existing validation, published and scheduled protection, revision snapshot and audit all apply.
  select * into v_record from public.admin_save_excerpt_v2(
    p_id,v_base,p_slug,p_title,p_body,p_author_id,p_book_id,p_edition_id,p_topic_ids,p_chapter,p_page_reference,
    p_source_url,p_context,p_seo_title,p_seo_description,p_classification,p_source_title,p_source_date_label
  );
  perform private.admin_label_revision('excerpt',p_id,v_record.revision,case when v_first or v_new then 'created' else 'saved' end);
  end if;
  delete from public.excerpt_working_drafts where excerpt_id=p_id;
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.committed','excerpt',p_id,jsonb_build_object('mutation_id',p_mutation_id,'revision',v_record.revision,'content',v_content));
  return v_record;
end
$$;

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
  v_same boolean := false;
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

  -- Applying working changes that equal the stored content, with no state change, is not a meaningful revision.
  if p_action in ('update_scheduled','publish_changes') then
    v_same := v_old.slug::text = v_slug and v_old.title is not distinct from v_title and v_old.body = v_body
      and v_old.author_id is not distinct from v_author and v_old.book_id is not distinct from v_book and v_old.edition_id is not distinct from v_edition
      and v_old.chapter is not distinct from v_chapter and v_old.page_reference is not distinct from v_page and v_old.source_url is not distinct from v_url
      and v_old.context is not distinct from v_context and v_old.seo_title is not distinct from v_seo_title and v_old.seo_description is not distinct from v_seo_description
      and v_old.classification is not distinct from v_class and v_old.source_title is not distinct from v_source_title and v_old.source_date_label is not distinct from v_source_date
      and v_old.status = v_status and v_old.publish_at is not distinct from v_publish_at and v_old.first_published_at is not distinct from v_first
      and coalesce((select pg_catalog.array_agg(topic_id order by topic_id) from public.excerpt_topics where excerpt_id=p_id),'{}'::uuid[])
        = coalesce((select pg_catalog.array_agg(t.id order by t.id) from pg_catalog.unnest(v_topics) as t(id)),'{}'::uuid[]);
  end if;
  if v_same then
    delete from public.excerpt_working_drafts where excerpt_id=p_id;
    insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
    values(auth.uid(),'excerpt.publication','excerpt',p_id,jsonb_build_object(
      'mutation_id',p_operation_id,'operation',p_action,'from',v_state,'to',v_state,'revision',v_old.revision,'publish_at',v_old.publish_at,'content',v_content,'unchanged',true
    ));
    return v_old;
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
  perform private.admin_label_revision('excerpt',p_id,v_record.revision,case p_action when 'publish_now' then 'published' when 'schedule' then 'scheduled' when 'update_scheduled' then 'scheduled content updated' else 'changes published' end);
  v_after := private.excerpt_effective_state(v_record.status, v_record.publish_at, v_record.deleted_at);
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.publication','excerpt',p_id,jsonb_build_object(
    'mutation_id',p_operation_id,'operation',p_action,'from',v_state,'to',v_after,'revision',v_record.revision,
    'publish_at',v_record.publish_at,'content',v_content
  ));
  return v_record;
end
$$;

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
  perform private.admin_label_revision('excerpt',p_id,v_record.revision,case p_action when 'unpublish' then 'unpublished' when 'return_to_draft' then 'returned to draft' else 'rescheduled' end);
  v_after := private.excerpt_effective_state(v_record.status, v_record.publish_at, v_record.deleted_at);
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.publication','excerpt',p_id,jsonb_build_object(
    'mutation_id',p_operation_id,'operation',p_action,'from',v_state,'to',v_after,'revision',v_record.revision,
    'publish_at',v_record.publish_at,'content',v_content
  ));
  return v_record;
end
$$;

create or replace function public.admin_recycle_excerpt_draft(p_id uuid, p_revision bigint, p_draft_revision bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_record public.excerpts;
  v_draft public.excerpt_working_drafts;
  v_has_draft boolean;
  v_previous bigint;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));
  select * into v_record from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  -- Repeating the request (lost response) succeeds without another revision.
  if v_record.deleted_at is not null then return; end if;
  if v_record.status<>'draft' then
    raise exception 'only a draft can be recycled here' using errcode='55000';
  end if;
  -- Never-saved drafts keep using admin_delete_new_draft, so they are not mistaken for saved ones later.
  if not exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=p_id) then
    raise exception 'a new draft is deleted separately' using errcode='55000';
  end if;
  if v_record.revision is distinct from p_revision then
    raise exception 'stale revision' using errcode='40001';
  end if;
  select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id for update;
  v_has_draft := found;
  if (v_has_draft and v_draft.draft_revision is distinct from p_draft_revision) or (not v_has_draft and p_draft_revision is not null) then
    raise exception 'stale draft' using errcode='40001';
  end if;
  v_previous := v_record.revision;
  update public.excerpts set deleted_at=now() where id=p_id returning * into v_record;
  -- Working text is preserved. A draft that was current stays current for a later restoration.
  update public.excerpt_working_drafts set base_revision=v_record.revision where excerpt_id=p_id and base_revision=v_previous;
  perform private.admin_record_source_revision(
    'excerpt',p_id,v_record.revision,
    jsonb_build_object('excerpt',to_jsonb(v_record),'topic_ids',(select coalesce(jsonb_agg(topic_id order by topic_id),'[]'::jsonb) from public.excerpt_topics where excerpt_id=p_id))
  );
  perform private.admin_label_revision('excerpt',p_id,v_record.revision,'recycled');
  insert into public.admin_activity(actor_id,action,entity_type,entity_id) values(auth.uid(),'excerpt.recycled','excerpt',p_id);
end
$$;

-- Restores a previous version into the private working draft only. The excerpt row, topics, slug and publication state never change.
-- The caller names the committed revision and the working-draft revision it replaces; it must have kept the replaced text recoverable first.
create or replace function public.admin_restore_excerpt_revision(
  p_id uuid,
  p_revision bigint,
  p_base_revision bigint,
  p_draft_revision bigint,
  p_operation_id uuid
) returns public.excerpt_working_drafts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.excerpts;
  v_rev public.content_revisions;
  v_draft public.excerpt_working_drafts;
  v_src jsonb;
  v_snap jsonb;
  v_content text;
  v_receipt jsonb;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_revision is null or p_base_revision is null or p_operation_id is null then
    raise exception 'invalid restore request' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  v_content := pg_catalog.md5(jsonb_build_array(p_revision,p_base_revision,p_draft_revision)::text);
  select metadata into v_receipt from public.admin_activity
  where action='excerpt.restored' and entity_id=p_id and metadata->>'mutation_id'=p_operation_id::text
  limit 1;
  if found then
    if v_receipt->>'content' is distinct from v_content then
      raise exception 'operation identifier reused' using errcode='22023';
    end if;
    select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id;
    if not found then raise exception 'restored copy no longer exists' using errcode='P0002'; end if;
    return v_draft;
  end if;

  select * into v_row from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  if v_row.deleted_at is not null then raise exception 'excerpt unavailable' using errcode='23503'; end if;
  if v_row.revision is distinct from p_base_revision then raise exception 'stale revision' using errcode='40001'; end if;

  select * into v_rev from public.content_revisions where entity_type='excerpt' and entity_id=p_id and revision=p_revision;
  if not found then raise exception 'revision not found' using errcode='P0002'; end if;
  v_src := v_rev.snapshot->'excerpt';
  if v_src is null or jsonb_typeof(v_src) is distinct from 'object' or coalesce(v_src->>'body','') = '' then
    raise exception 'revision cannot be restored' using errcode='22023';
  end if;

  select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id for update;
  if found then
    if v_draft.draft_revision is distinct from p_draft_revision or v_draft.base_revision <> v_row.revision then
      raise exception 'stale draft' using errcode='40001';
    end if;
  elsif p_draft_revision is not null then
    raise exception 'stale draft' using errcode='40001';
  end if;

  -- The address stays the current one: restoring text never moves a public URL.
  v_snap := jsonb_build_object(
    'schema',1,'body',v_src->>'body','title',coalesce(v_src->>'title',''),'slug',v_row.slug::text,
    'author_id',coalesce(v_src->>'author_id',''),'book_id',coalesce(v_src->>'book_id',''),'edition_id',coalesce(v_src->>'edition_id',''),
    'topic_ids',coalesce((select pg_catalog.jsonb_agg(e.value order by e.value) from pg_catalog.jsonb_array_elements_text(coalesce(v_rev.snapshot->'topic_ids','[]'::jsonb)) e),'[]'::jsonb),
    'chapter',coalesce(v_src->>'chapter',''),'page_reference',coalesce(v_src->>'page_reference',''),'source_url',coalesce(v_src->>'source_url',''),
    'context',coalesce(v_src->>'context',''),'seo_title',coalesce(v_src->>'seo_title',''),'seo_description',coalesce(v_src->>'seo_description',''),
    'classification',coalesce(v_src->>'classification',''),'source_title',coalesce(v_src->>'source_title',''),'source_date_label',coalesce(v_src->>'source_date_label','')
  );
  if pg_catalog.octet_length(v_snap::text) > 1048576 then raise exception 'revision too large' using errcode='22023'; end if;

  if v_draft.excerpt_id is null then
    insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision,updated_at,last_mutation_id)
    values(p_id,v_snap,v_row.revision,nextval('private.working_draft_revision_seq'),now(),p_operation_id)
    returning * into v_draft;
  else
    update public.excerpt_working_drafts
    set snapshot=v_snap,base_revision=v_row.revision,draft_revision=nextval('private.working_draft_revision_seq'),updated_at=now(),last_mutation_id=p_operation_id
    where excerpt_id=p_id returning * into v_draft;
  end if;
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.restored','excerpt',p_id,jsonb_build_object('mutation_id',p_operation_id,'restored_revision',p_revision,'content',v_content));
  return v_draft;
end
$$;

revoke all on function public.admin_restore_excerpt_revision(uuid,bigint,bigint,bigint,uuid) from public, anon;
grant execute on function public.admin_restore_excerpt_revision(uuid,bigint,bigint,bigint,uuid) to authenticated;

insert into private.schema_migrations(version,description)
values('20261202040710','excerpt revision history')
on conflict(version) do nothing;

commit;
