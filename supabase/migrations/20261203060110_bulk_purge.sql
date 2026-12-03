-- Bulk permanent deletion from the recycle bin.
-- Additive only: one function. Requires 20261202040810 (admin_purge_recycled). No table, column, policy or grant changes
-- to existing objects. Every deletion goes through admin_purge_recycled, so its authorization, revision, dependency,
-- history and audit behaviour is unchanged; this adds one transaction, a fixed order and a bound retry receipt.
begin;

create or replace function public.admin_bulk_purge(p_items jsonb, p_confirmation text, p_operation_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item record;
  v_receipt record;
  v_revision bigint;
  v_deleted timestamptz;
  v_content text;
  v_count integer;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_operation_id is null or p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid selection' using errcode='22023';
  end if;
  if p_confirmation is distinct from 'DELETE' then
    raise exception 'confirmation required' using errcode='22023';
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

  -- A concurrent retry waits here and then finds the receipt of the first request.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bulk:'||p_operation_id::text, 0));
  -- The identifier belongs to one administrator and one exact selection, whatever order it is listed in.
  select pg_catalog.md5(pg_catalog.string_agg(i.type||':'||i.id::text||':'||i.revision::text, ',' order by i.id)) into v_content
  from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint);
  select a.actor_id, a.action, a.metadata->>'content' as content into v_receipt
  from public.admin_activity a where a.entity_type='bulk' and a.entity_id=p_operation_id limit 1;
  if found then
    if v_receipt.action='bulk.purged' and v_receipt.actor_id=auth.uid() and v_receipt.content=v_content then
      return v_count;
    end if;
    raise exception 'operation identifier reused' using errcode='22023';
  end if;
  if exists(select 1 from public.admin_activity a where a.action='recycle.purged' and a.metadata->>'mutation_id'=p_operation_id::text) then
    raise exception 'operation identifier reused' using errcode='22023';
  end if;

  -- Lock everything first, in identifier order as bulk restoration does, so overlapping actions wait instead of deadlocking.
  -- A record restored, deleted or edited meanwhile no longer matches and refuses the whole selection.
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
  end loop;

  -- Referencing records go first, so related records can be deleted together. Anything outside the selection that
  -- still uses one of them refuses the whole transaction.
  for v_item in select * from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint)
    order by pg_catalog.array_position(array['excerpt','edition','book','author','topic'], i.type), i.id loop
    begin
      perform public.admin_purge_recycled(v_item.type, v_item.id, v_item.revision, p_confirmation, p_operation_id);
    exception when foreign_key_violation or restrict_violation then
      raise exception 'selection has dependencies' using errcode='23503', detail=v_item.id::text;
    end;
  end loop;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'bulk.purged','bulk',p_operation_id,jsonb_build_object('mutation_id',p_operation_id,'content',v_content,'count',v_count,
    'ids',(select jsonb_agg(i.id order by i.id) from jsonb_to_recordset(p_items) as i(id uuid))));
  return v_count;
end
$$;

revoke all on function public.admin_bulk_purge(jsonb,text,uuid) from public, anon;
grant execute on function public.admin_bulk_purge(jsonb,text,uuid) to authenticated;

insert into private.schema_migrations(version,description)
values('20261203060110','bulk permanent deletion')
on conflict(version) do nothing;

commit;
