-- Phase 04.7 centralized recycling bin.
-- Additive only: one listing function, recycling of non-draft excerpts, excerpt restoration and protected permanent deletion.
-- Source restoration already exists (admin_set_source_recycled). Requires 20261202040710. No table, column or policy changes.
begin;

-- One searchable listing of every recycled record, newest deletion first. `blockers` counts what would stop permanent deletion.
create or replace function public.admin_recycle_bin(p_query text, p_type text, p_limit integer, p_offset integer)
returns table(entity_type text, id uuid, label text, detail text, deleted_at timestamptz, revision bigint, blockers integer, total bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  with items as (
    select 'excerpt'::text as entity_type, e.id as id,
      coalesce(nullif(pg_catalog.btrim(w.snapshot->>'title'),''), nullif(pg_catalog.btrim(e.title),''),
        pg_catalog.left(pg_catalog.regexp_replace(coalesce(nullif(w.snapshot->>'body',''), e.body),'\s+',' ','g'),120)) as label,
      e.slug::text as detail, e.deleted_at as deleted_at, e.revision as revision,
      (select pg_catalog.count(*) from public.homepage_selections h where h.excerpt_id=e.id)::integer as blockers
    from public.excerpts e left join public.excerpt_working_drafts w on w.excerpt_id=e.id
    where e.deleted_at is not null
    union all
    select 'author', a.id, a.name, a.slug::text, a.deleted_at, a.revision,
      ((select pg_catalog.count(*) from public.excerpts x where x.author_id=a.id)
       + (select pg_catalog.count(*) from public.book_authors b where b.author_id=a.id)
       + (select pg_catalog.count(*) from public.homepage_selections h where h.author_id=a.id))::integer
    from public.authors a where a.deleted_at is not null
    union all
    select 'book', b.id, b.title, b.slug::text, b.deleted_at, b.revision,
      ((select pg_catalog.count(*) from public.excerpts x where x.book_id=b.id)
       + (select pg_catalog.count(*) from public.editions d where d.book_id=b.id)
       + (select pg_catalog.count(*) from public.homepage_selections h where h.book_id=b.id))::integer
    from public.books b where b.deleted_at is not null
    union all
    select 'edition', d.id, coalesce(nullif(pg_catalog.btrim(d.title),''), nullif(pg_catalog.btrim(d.publisher),''), 'Untitled edition'),
      coalesce((select bk.title from public.books bk where bk.id=d.book_id),''), d.deleted_at, d.revision,
      (select pg_catalog.count(*) from public.excerpts x where x.edition_id=d.id)::integer
    from public.editions d where d.deleted_at is not null
    union all
    select 'topic', t.id, t.name, t.slug::text, t.deleted_at, t.revision,
      ((select pg_catalog.count(*) from public.excerpt_topics et where et.topic_id=t.id)
       + (select pg_catalog.count(*) from public.homepage_selections h where h.topic_id=t.id))::integer
    from public.topics t where t.deleted_at is not null
  )
  select i.entity_type, i.id, i.label, i.detail, i.deleted_at, i.revision, i.blockers, pg_catalog.count(*) over() as total
  from items i
  where private.is_admin_authorized()
    and (coalesce(p_type,'') = '' or i.entity_type = p_type)
    and (coalesce(pg_catalog.btrim(p_query),'') = '' or pg_catalog.strpos(pg_catalog.lower(i.label), pg_catalog.lower(pg_catalog.btrim(p_query))) > 0
         or pg_catalog.strpos(pg_catalog.lower(i.detail), pg_catalog.lower(pg_catalog.btrim(p_query))) > 0)
  order by i.deleted_at desc, i.id
  limit greatest(1, least(coalesce(p_limit,20), 100))
  offset greatest(0, coalesce(p_offset,0))
$$;

-- Restores an excerpt. It never becomes public by itself: a draft stays a draft; anything that was published or scheduled becomes unpublished.
-- Working changes are kept and follow the new revision. Repeating the call with the same operation succeeds.
create or replace function public.admin_restore_excerpt(p_id uuid, p_expected_revision bigint, p_operation_id uuid)
returns public.excerpts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old public.excerpts;
  v_record public.excerpts;
  v_receipt jsonb;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_expected_revision is null or p_operation_id is null then
    raise exception 'invalid restore request' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  select metadata into v_receipt from public.admin_activity
  where action='excerpt.restored_from_bin' and entity_id=p_id and metadata->>'mutation_id'=p_operation_id::text limit 1;
  if found then
    select * into v_record from public.excerpts where id=p_id;
    if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
    return v_record;
  end if;

  select * into v_old from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  if v_old.deleted_at is null then raise exception 'invalid recycle state' using errcode='22023'; end if;
  if v_old.revision is distinct from p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;

  update public.excerpts
  set deleted_at=null, status=case when v_old.status='draft' then 'draft'::public.publication_status else 'unpublished'::public.publication_status end
  where id=p_id and revision=p_expected_revision returning * into v_record;
  if not found then raise exception 'stale revision' using errcode='40001'; end if;

  update public.excerpt_working_drafts set base_revision=v_record.revision where excerpt_id=p_id and base_revision=v_old.revision;
  perform private.admin_record_source_revision(
    'excerpt',p_id,v_record.revision,
    jsonb_build_object('excerpt',to_jsonb(v_record),'topic_ids',(select coalesce(jsonb_agg(topic_id order by topic_id),'[]'::jsonb) from public.excerpt_topics where excerpt_id=p_id))
  );
  perform private.admin_label_revision('excerpt',p_id,v_record.revision,'restored');
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.restored_from_bin','excerpt',p_id,jsonb_build_object('mutation_id',p_operation_id,'revision',v_record.revision,'from',v_old.status,'to',v_record.status));
  return v_record;
end
$$;

-- Permanently deletes one recycled record. Needs the typed word DELETE, the revision shown, and no remaining dependency:
-- a record that anything still references is refused and nothing is unlinked or removed silently.
-- The record's revisions and working draft go with it; a junction row goes only with its owning book or excerpt.
create or replace function public.admin_purge_recycled(p_entity_type text, p_id uuid, p_expected_revision bigint, p_confirmation text, p_operation_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_label text;
  v_revision bigint;
  v_deleted timestamptz;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_entity_type is null or p_entity_type not in ('excerpt','author','book','edition','topic') or p_id is null or p_expected_revision is null or p_operation_id is null then
    raise exception 'invalid deletion request' using errcode='22023';
  end if;
  if p_confirmation is distinct from 'DELETE' then
    raise exception 'confirmation required' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  if exists(select 1 from public.admin_activity where action='recycle.purged' and entity_id=p_id and metadata->>'mutation_id'=p_operation_id::text) then
    return jsonb_build_object('entity_type',p_entity_type,'id',p_id,'deleted',true,'repeated',true);
  end if;

  if p_entity_type = 'excerpt' then
    select slug::text, revision, deleted_at into v_label, v_revision, v_deleted from public.excerpts where id=p_id for update;
  elsif p_entity_type = 'author' then
    select name, revision, deleted_at into v_label, v_revision, v_deleted from public.authors where id=p_id for update;
  elsif p_entity_type = 'book' then
    select title, revision, deleted_at into v_label, v_revision, v_deleted from public.books where id=p_id for update;
  elsif p_entity_type = 'edition' then
    select coalesce(title,publisher,''), revision, deleted_at into v_label, v_revision, v_deleted from public.editions where id=p_id for update;
  else
    select name, revision, deleted_at into v_label, v_revision, v_deleted from public.topics where id=p_id for update;
  end if;
  if not found then raise exception 'record not found' using errcode='P0002'; end if;
  if v_deleted is null then raise exception 'only a recycled record can be deleted' using errcode='55000'; end if;
  if v_revision is distinct from p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;

  if p_entity_type = 'excerpt' then
    if exists(select 1 from public.homepage_selections where excerpt_id=p_id) then raise exception 'excerpt has dependencies' using errcode='23503'; end if;
  elsif p_entity_type = 'author' then
    if exists(select 1 from public.excerpts where author_id=p_id) or exists(select 1 from public.book_authors where author_id=p_id) or exists(select 1 from public.homepage_selections where author_id=p_id) then
      raise exception 'author has dependencies' using errcode='23503';
    end if;
  elsif p_entity_type = 'book' then
    if exists(select 1 from public.excerpts where book_id=p_id) or exists(select 1 from public.editions where book_id=p_id) or exists(select 1 from public.homepage_selections where book_id=p_id) then
      raise exception 'book has dependencies' using errcode='23503';
    end if;
  elsif p_entity_type = 'edition' then
    if exists(select 1 from public.excerpts where edition_id=p_id) then raise exception 'edition has dependencies' using errcode='23503'; end if;
  else
    if exists(select 1 from public.excerpt_topics where topic_id=p_id) or exists(select 1 from public.homepage_selections where topic_id=p_id) then
      raise exception 'topic has dependencies' using errcode='23503';
    end if;
  end if;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'recycle.purged',p_entity_type,p_id,jsonb_build_object('mutation_id',p_operation_id,'label',pg_catalog.left(coalesce(v_label,''),200),'revision',v_revision));
  delete from public.content_revisions where entity_type=p_entity_type and entity_id=p_id;
  if p_entity_type = 'excerpt' then delete from public.excerpts where id=p_id;
  elsif p_entity_type = 'author' then delete from public.authors where id=p_id;
  elsif p_entity_type = 'book' then delete from public.books where id=p_id;
  elsif p_entity_type = 'edition' then delete from public.editions where id=p_id;
  else delete from public.topics where id=p_id;
  end if;
  return jsonb_build_object('entity_type',p_entity_type,'id',p_id,'deleted',true,'repeated',false);
end
$$;

-- Moves a published, scheduled or unpublished excerpt to the bin in one step. Public visibility ends and any schedule is cancelled:
-- the row is left unpublished, so neither restoration nor the passing of time can publish it. Working changes and history are kept.
-- Drafts use admin_recycle_excerpt_draft or admin_delete_new_draft.
create or replace function public.admin_recycle_excerpt(p_id uuid, p_expected_revision bigint, p_expected_state text, p_operation_id uuid)
returns public.excerpts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old public.excerpts;
  v_record public.excerpts;
  v_state text;
  v_publish_at timestamptz;
  v_first timestamptz;
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_id is null or p_expected_revision is null or p_operation_id is null
    or p_expected_state is null or p_expected_state not in ('published','scheduled','unpublished') then
    raise exception 'invalid recycle request' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||p_id::text, 0));

  if exists(select 1 from public.admin_activity where action='excerpt.recycled' and entity_id=p_id and metadata->>'mutation_id'=p_operation_id::text) then
    select * into v_record from public.excerpts where id=p_id;
    if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
    return v_record;
  end if;

  select * into v_old from public.excerpts where id=p_id for update;
  if not found then raise exception 'excerpt not found' using errcode='P0002'; end if;
  if v_old.deleted_at is not null then raise exception 'invalid recycle state' using errcode='22023'; end if;
  v_state := private.excerpt_effective_state(v_old.status, v_old.publish_at, v_old.deleted_at);
  if v_state is distinct from p_expected_state then raise exception 'state changed' using errcode='40001'; end if;
  if v_old.revision is distinct from p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;

  v_publish_at := v_old.publish_at; v_first := v_old.first_published_at;
  if v_state = 'scheduled' then
    -- The pending time is discarded. A schedule that never went live leaves no publication time behind.
    if v_first is null or v_first > now() then v_first := null; end if;
    v_publish_at := v_first;
  end if;

  update public.excerpts set deleted_at=now(), status='unpublished', publish_at=v_publish_at, first_published_at=v_first
  where id=p_id and revision=p_expected_revision returning * into v_record;
  if not found then raise exception 'stale revision' using errcode='40001'; end if;

  update public.excerpt_working_drafts set base_revision=v_record.revision where excerpt_id=p_id and base_revision=v_old.revision;
  perform private.admin_record_source_revision(
    'excerpt',p_id,v_record.revision,
    jsonb_build_object('excerpt',to_jsonb(v_record),'topic_ids',(select coalesce(jsonb_agg(topic_id order by topic_id),'[]'::jsonb) from public.excerpt_topics where excerpt_id=p_id))
  );
  perform private.admin_label_revision('excerpt',p_id,v_record.revision,'recycled');
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'excerpt.recycled','excerpt',p_id,jsonb_build_object('mutation_id',p_operation_id,'revision',v_record.revision,'from',v_state,'cancelled_publish_at',case when v_state='scheduled' then v_old.publish_at end));
  return v_record;
end
$$;

revoke all on function public.admin_recycle_excerpt(uuid,bigint,text,uuid) from public, anon;
grant execute on function public.admin_recycle_excerpt(uuid,bigint,text,uuid) to authenticated;

revoke all on function public.admin_recycle_bin(text,text,integer,integer) from public, anon;
revoke all on function public.admin_restore_excerpt(uuid,bigint,uuid) from public, anon;
revoke all on function public.admin_purge_recycled(text,uuid,bigint,text,uuid) from public, anon;
grant execute on function public.admin_recycle_bin(text,text,integer,integer) to authenticated;
grant execute on function public.admin_restore_excerpt(uuid,bigint,uuid) to authenticated;
grant execute on function public.admin_purge_recycled(text,uuid,bigint,text,uuid) to authenticated;

insert into private.schema_migrations(version,description)
values('20261202040810','centralized recycling bin')
on conflict(version) do nothing;

commit;
