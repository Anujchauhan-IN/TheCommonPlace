-- Phase 04.8 bulk recycling (excerpts, authors, books, topics) and bulk restoration.
-- Additive only: two functions. Requires 20261202040810. No table, column, policy or row changes.
-- Each call is one transaction: any refused record rejects the whole selection. The refused identifier is returned as the error detail.
begin;

create or replace function public.admin_bulk_recycle(p_items jsonb, p_operation_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item record;
  v_record public.excerpts;
  v_draft_revision bigint;
  v_revision bigint;
  v_deleted timestamptz;
  v_receipt jsonb;
  v_content text;
  v_count integer;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_operation_id is null or p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid selection' using errcode='22023';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count < 1 or v_count > 100 then
    raise exception 'a bulk action takes 1 to 100 records' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint, state text)
      where i.id is null or i.revision is null or i.type is null or i.type not in ('excerpt','author','book','topic')
        or (i.type='excerpt' and (i.state is null or i.state not in ('draft','published','scheduled','unpublished'))))
    or (select pg_catalog.count(distinct i.id) from jsonb_to_recordset(p_items) as i(id uuid)) <> v_count then
    raise exception 'invalid selection' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bulk:'||p_operation_id::text, 0));
  v_content := pg_catalog.md5(p_items::text);
  select metadata into v_receipt from public.admin_activity
  where action='bulk.recycled' and entity_id=p_operation_id and metadata->>'mutation_id'=p_operation_id::text limit 1;
  if found then
    if v_receipt->>'content' is distinct from v_content then raise exception 'operation identifier reused' using errcode='22023'; end if;
    return v_count;
  end if;

  -- Identifier order, so overlapping selections cannot deadlock. Locks are the ones autosave, commit and publication take.
  for v_item in select * from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint, draft_revision bigint, state text) order by i.id loop
    if v_item.type='excerpt' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||v_item.id::text, 0));
      select * into v_record from public.excerpts where id=v_item.id for update;
      if not found or v_record.deleted_at is not null or v_record.revision is distinct from v_item.revision
        or private.excerpt_effective_state(v_record.status, v_record.publish_at, v_record.deleted_at) is distinct from v_item.state then
        raise exception 'stale selection' using errcode='40001', detail=v_item.id::text;
      end if;
      v_draft_revision := null;
      select draft_revision into v_draft_revision from public.excerpt_working_drafts where excerpt_id=v_item.id for update;
      if v_draft_revision is distinct from v_item.draft_revision then
        raise exception 'stale selection' using errcode='40001', detail=v_item.id::text;
      end if;
      if exists(select 1 from public.homepage_selections where excerpt_id=v_item.id) then
        raise exception 'selection has dependencies' using errcode='23503', detail=v_item.id::text;
      end if;
      -- The existing single-record functions move the row, keep the working draft and write history and audit.
      if v_item.state <> 'draft' then
        perform public.admin_recycle_excerpt(v_item.id, v_item.revision, v_item.state, p_operation_id);
      elsif exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=v_item.id) then
        perform public.admin_recycle_excerpt_draft(v_item.id, v_item.revision, v_item.draft_revision);
      else
        perform public.admin_delete_new_draft(v_item.id, v_item.draft_revision);
      end if;
    else
      v_revision := null; v_deleted := null;
      if v_item.type='author' then select revision, deleted_at into v_revision, v_deleted from public.authors where id=v_item.id for update;
      elsif v_item.type='book' then select revision, deleted_at into v_revision, v_deleted from public.books where id=v_item.id for update;
      else select revision, deleted_at into v_revision, v_deleted from public.topics where id=v_item.id for update;
      end if;
      if v_deleted is not null or v_revision is distinct from v_item.revision then
        raise exception 'stale selection' using errcode='40001', detail=v_item.id::text;
      end if;
      -- The existing function refuses a referenced source; the refusal is passed on with its identifier.
      begin
        perform public.admin_set_source_recycled(v_item.type, v_item.id, v_item.revision, true);
      exception when foreign_key_violation then
        raise exception 'selection has dependencies' using errcode='23503', detail=v_item.id::text;
      end;
    end if;
  end loop;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'bulk.recycled','bulk',p_operation_id,jsonb_build_object('mutation_id',p_operation_id,'content',v_content,'count',v_count,
    'ids',(select jsonb_agg(i.id order by i.id) from jsonb_to_recordset(p_items) as i(id uuid))));
  return v_count;
end
$$;

-- Restores recycled records of any type. Excerpts follow admin_restore_excerpt, so nothing is published or scheduled.
create or replace function public.admin_bulk_restore(p_items jsonb, p_operation_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item record;
  v_revision bigint;
  v_deleted timestamptz;
  v_receipt jsonb;
  v_content text;
  v_count integer;
  v_broken uuid;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_operation_id is null or p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid selection' using errcode='22023';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count < 1 or v_count > 100 then
    raise exception 'a bulk action takes 1 to 100 records' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint)
      where i.id is null or i.revision is null or i.type is null or i.type not in ('excerpt','author','book','edition','topic'))
    or (select pg_catalog.count(distinct i.id) from jsonb_to_recordset(p_items) as i(id uuid)) <> v_count then
    raise exception 'invalid selection' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bulk:'||p_operation_id::text, 0));
  v_content := pg_catalog.md5(p_items::text);
  select metadata into v_receipt from public.admin_activity
  where action='bulk.restored' and entity_id=p_operation_id and metadata->>'mutation_id'=p_operation_id::text limit 1;
  if found then
    if v_receipt->>'content' is distinct from v_content then raise exception 'operation identifier reused' using errcode='22023'; end if;
    return v_count;
  end if;

  for v_item in select * from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint) order by i.id loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||v_item.id::text, 0));
    v_revision := null; v_deleted := null;
    if v_item.type='excerpt' then select revision, deleted_at into v_revision, v_deleted from public.excerpts where id=v_item.id for update;
    elsif v_item.type='author' then select revision, deleted_at into v_revision, v_deleted from public.authors where id=v_item.id for update;
    elsif v_item.type='book' then select revision, deleted_at into v_revision, v_deleted from public.books where id=v_item.id for update;
    elsif v_item.type='edition' then select revision, deleted_at into v_revision, v_deleted from public.editions where id=v_item.id for update;
    else select revision, deleted_at into v_revision, v_deleted from public.topics where id=v_item.id for update;
    end if;
    if v_deleted is null or v_revision is distinct from v_item.revision then
      raise exception 'stale selection' using errcode='40001', detail=v_item.id::text;
    end if;
    if v_item.type='excerpt' then perform public.admin_restore_excerpt(v_item.id, v_item.revision, p_operation_id);
    else perform public.admin_set_source_recycled(v_item.type, v_item.id, v_item.revision, false);
    end if;
  end loop;

  -- Checked after every restore, so a record and what it depends on may be restored together.
  select i.id into v_broken from jsonb_to_recordset(p_items) as i(type text, id uuid)
  where (i.type='excerpt' and exists(
      select 1 from public.excerpts e where e.id=i.id and (
        exists(select 1 from public.authors a where a.id=e.author_id and a.deleted_at is not null)
        or exists(select 1 from public.books b where b.id=e.book_id and b.deleted_at is not null)
        or exists(select 1 from public.editions d where d.id=e.edition_id and d.deleted_at is not null)
        or exists(select 1 from public.excerpt_topics et join public.topics t on t.id=et.topic_id where et.excerpt_id=e.id and t.deleted_at is not null))))
    or (i.type='book' and exists(select 1 from public.book_authors ba join public.authors a on a.id=ba.author_id where ba.book_id=i.id and a.deleted_at is not null))
    or (i.type='edition' and exists(select 1 from public.editions d join public.books b on b.id=d.book_id where d.id=i.id and b.deleted_at is not null))
  limit 1;
  if v_broken is not null then
    raise exception 'selection has dependencies' using errcode='23503', detail=v_broken::text;
  end if;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'bulk.restored','bulk',p_operation_id,jsonb_build_object('mutation_id',p_operation_id,'content',v_content,'count',v_count,
    'ids',(select jsonb_agg(i.id order by i.id) from jsonb_to_recordset(p_items) as i(id uuid))));
  return v_count;
end
$$;

revoke all on function public.admin_bulk_recycle(jsonb,uuid) from public, anon;
revoke all on function public.admin_bulk_restore(jsonb,uuid) from public, anon;
grant execute on function public.admin_bulk_recycle(jsonb,uuid) to authenticated;
grant execute on function public.admin_bulk_restore(jsonb,uuid) to authenticated;

insert into private.schema_migrations(version,description)
values('20261202040910','bulk recycling and restoration')
on conflict(version) do nothing;

commit;
