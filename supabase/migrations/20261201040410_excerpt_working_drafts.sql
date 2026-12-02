-- Phase 04.4 autosave and private working drafts.
-- Additive only: one sequence, one nullable column, one index and four functions. No existing row changes.
begin;

-- Draft versions are server-issued and never reused, so a discarded and recreated draft cannot be mistaken for an old one.
create sequence if not exists private.working_draft_revision_seq;
revoke all on sequence private.working_draft_revision_seq from public, anon;
grant usage on sequence private.working_draft_revision_seq to authenticated;

alter table public.excerpt_working_drafts add column if not exists last_mutation_id uuid;
create index if not exists admin_activity_mutation_idx on public.admin_activity ((metadata->>'mutation_id')) where metadata ? 'mutation_id';

-- Saves a private working draft. Never changes an existing excerpt row and never records a content revision.
create or replace function public.admin_save_working_draft(
  p_id uuid,
  p_base_revision bigint,
  p_draft_revision bigint,
  p_snapshot jsonb,
  p_mutation_id uuid
) returns public.excerpt_working_drafts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_excerpt public.excerpts;
  v_draft public.excerpt_working_drafts;
  v_has_draft boolean;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_mutation_id is null or p_snapshot is null
    or jsonb_typeof(p_snapshot) is distinct from 'object'
    or p_snapshot->>'schema' is distinct from '1'
    or jsonb_typeof(p_snapshot->'body') is distinct from 'string'
    or pg_catalog.octet_length(p_snapshot::text) > 1048576 then
    raise exception 'invalid draft' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));
  select * into v_excerpt from public.excerpts where id=p_id for update;

  if not found then
    if p_base_revision is not null or p_draft_revision is not null then
      raise exception 'excerpt not found' using errcode='P0002';
    end if;
    if p_snapshot->>'body' = '' then
      raise exception 'a new excerpt needs a passage' using errcode='22023';
    end if;
    -- Provisional row: a private draft with an identifier-based slug until the first explicit save.
    insert into public.excerpts(id,slug,title,body,status)
    values(
      p_id,'excerpt-'||pg_catalog.replace(p_id::text,'-',''),
      case when pg_catalog.char_length(p_snapshot->>'title') <= 200 then nullif(pg_catalog.btrim(p_snapshot->>'title'),'') end,
      p_snapshot->>'body','draft'
    ) returning * into v_excerpt;
    insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision,updated_at,last_mutation_id)
    values(p_id,p_snapshot,v_excerpt.revision,nextval('private.working_draft_revision_seq'),now(),p_mutation_id)
    returning * into v_draft;
    insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
    values(auth.uid(),'excerpt.draft_created','excerpt',p_id,jsonb_build_object('mutation_id',p_mutation_id));
    return v_draft;
  end if;

  select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id for update;
  v_has_draft := found;

  -- Retry of the request that produced the stored draft (lost response).
  if v_has_draft and v_draft.last_mutation_id = p_mutation_id then
    if v_draft.snapshot <> p_snapshot then
      raise exception 'mutation identifier reused' using errcode='22023';
    end if;
    return v_draft;
  end if;
  if v_excerpt.deleted_at is not null then
    raise exception 'excerpt unavailable' using errcode='23503';
  end if;
  -- Identical content on the same committed revision loses nothing.
  if v_has_draft and v_draft.snapshot = p_snapshot and v_draft.base_revision = v_excerpt.revision
    and (p_base_revision is null or p_base_revision = v_excerpt.revision) then
    return v_draft;
  end if;
  if p_base_revision is distinct from v_excerpt.revision then
    raise exception 'stale revision' using errcode='40001';
  end if;

  if not v_has_draft then
    if p_draft_revision is not null then
      raise exception 'stale draft' using errcode='40001';
    end if;
    insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision,updated_at,last_mutation_id)
    values(p_id,p_snapshot,v_excerpt.revision,nextval('private.working_draft_revision_seq'),now(),p_mutation_id)
    returning * into v_draft;
  else
    if v_draft.draft_revision is distinct from p_draft_revision or v_draft.base_revision <> p_base_revision then
      raise exception 'stale draft' using errcode='40001';
    end if;
    update public.excerpt_working_drafts
    set snapshot=p_snapshot,draft_revision=nextval('private.working_draft_revision_seq'),updated_at=now(),last_mutation_id=p_mutation_id
    where excerpt_id=p_id returning * into v_draft;
  end if;
  return v_draft;
end
$$;

-- Explicit save of a draft or unpublished excerpt: one revision, idempotent per mutation identifier.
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
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_mutation_id is null then
    raise exception 'invalid commit' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  -- Fingerprint of the submitted content, so a reused identifier cannot silently drop different text.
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

  -- Existing validation, published and scheduled protection, revision snapshot and audit all apply.
  select * into v_record from public.admin_save_excerpt_v2(
    p_id,v_base,p_slug,p_title,p_body,p_author_id,p_book_id,p_edition_id,p_topic_ids,p_chapter,p_page_reference,
    p_source_url,p_context,p_seo_title,p_seo_description,p_classification,p_source_title,p_source_date_label
  );
  delete from public.excerpt_working_drafts where excerpt_id=p_id;
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.committed','excerpt',p_id,jsonb_build_object('mutation_id',p_mutation_id,'revision',v_record.revision,'content',v_content));
  return v_record;
end
$$;

-- Removes working changes of an excerpt that has committed content. Repeating it succeeds.
create or replace function public.admin_discard_working_draft(p_id uuid, p_draft_revision bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_record public.excerpts;
  v_draft public.excerpt_working_drafts;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));
  select * into v_record from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id for update;
  if not found then return; end if;
  -- A recycled excerpt keeps its working content until it is restored or permanently deleted.
  if v_record.deleted_at is not null then
    raise exception 'excerpt unavailable' using errcode='23503';
  end if;
  if v_record.status='draft' and not exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=p_id) then
    raise exception 'a new draft has no committed version' using errcode='55000';
  end if;
  if v_draft.draft_revision is distinct from p_draft_revision then
    raise exception 'stale draft' using errcode='40001';
  end if;
  delete from public.excerpt_working_drafts where excerpt_id=p_id;
  insert into public.admin_activity(actor_id,action,entity_type,entity_id) values(auth.uid(),'excerpt.draft_discarded','excerpt',p_id);
end
$$;

-- Moves a never-saved draft to the recycle bin, keeping its working content. Repeating it succeeds.
create or replace function public.admin_delete_new_draft(p_id uuid, p_draft_revision bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_record public.excerpts;
  v_draft public.excerpt_working_drafts;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));
  select * into v_record from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  if v_record.deleted_at is not null then return; end if;
  if v_record.status<>'draft' or exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=p_id) then
    raise exception 'only a new draft can be deleted here' using errcode='55000';
  end if;
  select * into v_draft from public.excerpt_working_drafts where excerpt_id=p_id for update;
  if found and v_draft.draft_revision is distinct from p_draft_revision then
    raise exception 'stale draft' using errcode='40001';
  end if;
  update public.excerpts set deleted_at=now() where id=p_id returning * into v_record;
  update public.excerpt_working_drafts set base_revision=v_record.revision where excerpt_id=p_id;
  insert into public.admin_activity(actor_id,action,entity_type,entity_id) values(auth.uid(),'excerpt.recycled','excerpt',p_id);
end
$$;

revoke all on function public.admin_save_working_draft(uuid,bigint,bigint,jsonb,uuid) from public,anon;
revoke all on function public.admin_commit_working_draft(uuid,bigint,bigint,uuid,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text,public.excerpt_classification,text,text) from public,anon;
revoke all on function public.admin_discard_working_draft(uuid,bigint) from public,anon;
revoke all on function public.admin_delete_new_draft(uuid,bigint) from public,anon;
grant execute on function public.admin_save_working_draft(uuid,bigint,bigint,jsonb,uuid) to authenticated;
grant execute on function public.admin_commit_working_draft(uuid,bigint,bigint,uuid,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text,public.excerpt_classification,text,text) to authenticated;
grant execute on function public.admin_discard_working_draft(uuid,bigint) to authenticated;
grant execute on function public.admin_delete_new_draft(uuid,bigint) to authenticated;

insert into private.schema_migrations(version,description)
values('20261201040410','excerpt autosave working drafts')
on conflict(version) do nothing;

commit;
