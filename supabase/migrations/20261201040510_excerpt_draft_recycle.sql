-- Moves a saved draft to the recycle bin from the editorial interface.
-- Additive only: one function. Requires 20261201040410. No existing row changes.
begin;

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
  insert into public.admin_activity(actor_id,action,entity_type,entity_id) values(auth.uid(),'excerpt.recycled','excerpt',p_id);
end
$$;

revoke all on function public.admin_recycle_excerpt_draft(uuid,bigint,bigint) from public,anon;
grant execute on function public.admin_recycle_excerpt_draft(uuid,bigint,bigint) to authenticated;

insert into private.schema_migrations(version,description)
values('20261201040510','excerpt draft recycling')
on conflict(version) do nothing;

commit;
