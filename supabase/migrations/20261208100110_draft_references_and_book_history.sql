-- Private working drafts follow the independent-deletion rules, and a recycled book's history keeps its authors.
-- Forward-only: one check constraint widened, functions and triggers added, three functions replaced with small changes.
-- Requires 20261207100110. One data change: section 4 removes already recycled or deleted sources from stored drafts.
--
-- Rules (project decision, 8 December 2026):
--   * A stored draft never names a source that is recycled or permanently deleted, so it can be saved and published.
--   * Restoring a source puts it back into a draft whose place for it is still empty. Nothing is published by this.
--   * Only a source known to be recycled, or recorded as permanently deleted, is left out. Any other unknown reference is
--     refused exactly as before.
begin;

alter table public.recycled_links drop constraint recycled_links_link_kind_check;
alter table public.recycled_links add constraint recycled_links_link_kind_check check (link_kind in
  ('excerpt_author','book_author','excerpt_book','edition_book','excerpt_edition','excerpt_topic','draft_author','draft_book','draft_edition','draft_topic'));

-- 1. What a draft may still name ---------------------------------------------------------------------------------------------
create or replace function private.source_removed(p_type text, p_id text)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare v_id uuid; v_found boolean; v_deleted timestamptz;
begin
  if p_id is null or p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  v_id := p_id::uuid;
  if p_type = 'author' then select deleted_at into v_deleted from public.authors where id = v_id;
  elsif p_type = 'book' then select deleted_at into v_deleted from public.books where id = v_id;
  elsif p_type = 'edition' then select deleted_at into v_deleted from public.editions where id = v_id;
  else select deleted_at into v_deleted from public.topics where id = v_id;
  end if;
  v_found := found;
  if v_found then return v_deleted is not null; end if;
  return exists(select 1 from public.admin_activity where action = 'recycle.purged' and entity_type = p_type and entity_id = v_id);
end $$;

create or replace function private.live_draft_snapshot(p_snapshot jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare v jsonb := p_snapshot;
begin
  if private.source_removed('author', v->>'author_id') then v := pg_catalog.jsonb_set(v, '{author_id}', '""'::jsonb); end if;
  -- An edition belongs to its book, so it goes with it.
  if private.source_removed('book', v->>'book_id') then
    v := pg_catalog.jsonb_set(v, '{book_id}', '""'::jsonb);
    if v ? 'edition_id' then v := pg_catalog.jsonb_set(v, '{edition_id}', '""'::jsonb); end if;
  elsif private.source_removed('edition', v->>'edition_id') then v := pg_catalog.jsonb_set(v, '{edition_id}', '""'::jsonb);
  end if;
  if pg_catalog.jsonb_typeof(v->'topic_ids') = 'array' then
    v := pg_catalog.jsonb_set(v, '{topic_ids}', coalesce((select pg_catalog.jsonb_agg(t.value order by t.ordinality)
      from pg_catalog.jsonb_array_elements(v->'topic_ids') with ordinality as t(value, ordinality)
      where not private.source_removed('topic', t.value #>> '{}')), '[]'::jsonb));
  end if;
  return v;
end $$;

-- 2. Every write of a draft leaves removed sources out, and remembers the recycled ones --------------------------------------
create or replace function private.clean_draft_references()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare v jsonb; v_old jsonb := new.snapshot;
begin
  v := private.live_draft_snapshot(v_old);
  if v = v_old then return new; end if;
  -- Only a recycled record (still present) is remembered; a permanently deleted one can never come back.
  insert into public.recycled_links(owner_type,owner_id,link_kind,related_id)
    select 'author', a.id, 'draft_author', new.excerpt_id from public.authors a where a.deleted_at is not null and a.id::text = v_old->>'author_id'
    on conflict do nothing;
  insert into public.recycled_links(owner_type,owner_id,link_kind,related_id)
    select 'book', b.id, 'draft_book', new.excerpt_id from public.books b where b.deleted_at is not null and b.id::text = v_old->>'book_id'
    on conflict do nothing;
  insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,extra_id)
    select 'book', b.id, 'draft_edition', new.excerpt_id, d.id from public.books b join public.editions d on d.id::text = v_old->>'edition_id'
    where b.deleted_at is not null and b.id::text = v_old->>'book_id'
    on conflict do nothing;
  insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,extra_id)
    select 'edition', d.id, 'draft_edition', new.excerpt_id, (select b.id from public.books b where b.id::text = v_old->>'book_id')
    from public.editions d where d.deleted_at is not null and d.id::text = v_old->>'edition_id'
    on conflict do nothing;
  insert into public.recycled_links(owner_type,owner_id,link_kind,related_id)
    select 'topic', t.id, 'draft_topic', new.excerpt_id from public.topics t where t.deleted_at is not null
      and pg_catalog.jsonb_typeof(v_old->'topic_ids') = 'array' and (v_old->'topic_ids') ? t.id::text
    on conflict do nothing;
  new.snapshot := v;
  return new;
end $$;
create trigger working_drafts_clean_references before insert or update of snapshot on public.excerpt_working_drafts
  for each row execute function private.clean_draft_references();

-- What was remembered about a draft goes with the draft (saved, published, discarded or deleted with its excerpt).
create or replace function private.forget_draft_references()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.recycled_links where related_id = old.excerpt_id and link_kind in ('draft_author','draft_book','draft_edition','draft_topic');
  return null;
end $$;
create trigger working_drafts_forget_references after delete on public.excerpt_working_drafts
  for each row execute function private.forget_draft_references();

-- 3. Recycling a source rewrites the drafts that name it; restoring puts it back where the place is still empty --------------
-- The draft keeps its own version number, so this is not mistaken for another editor's change.
create or replace function private.release_draft_references()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  update public.excerpt_working_drafts set snapshot = snapshot where
       (tg_table_name = 'authors' and snapshot->>'author_id' = new.id::text)
    or (tg_table_name = 'books' and snapshot->>'book_id' = new.id::text)
    or (tg_table_name = 'editions' and snapshot->>'edition_id' = new.id::text)
    or (tg_table_name = 'topics' and (snapshot->'topic_ids') ? new.id::text);
  return null;
end $$;

create or replace function private.restore_draft_references()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_table_name = 'authors' then
    update public.excerpt_working_drafts w set snapshot = pg_catalog.jsonb_set(w.snapshot, '{author_id}', pg_catalog.to_jsonb(new.id::text))
    from public.recycled_links l where l.owner_type='author' and l.owner_id=new.id and l.link_kind='draft_author' and l.related_id=w.excerpt_id
      and coalesce(w.snapshot->>'author_id','') = '';
  elsif tg_table_name = 'books' then
    update public.excerpt_working_drafts w set snapshot = pg_catalog.jsonb_set(w.snapshot, '{book_id}', pg_catalog.to_jsonb(new.id::text))
    from public.recycled_links l where l.owner_type='book' and l.owner_id=new.id and l.link_kind='draft_book' and l.related_id=w.excerpt_id
      and coalesce(w.snapshot->>'book_id','') = '';
    update public.excerpt_working_drafts w set snapshot = pg_catalog.jsonb_set(w.snapshot, '{edition_id}', pg_catalog.to_jsonb(l.extra_id::text))
    from public.recycled_links l where l.owner_type='book' and l.owner_id=new.id and l.link_kind='draft_edition' and l.related_id=w.excerpt_id
      and w.snapshot->>'book_id' = new.id::text and coalesce(w.snapshot->>'edition_id','') = '';
  elsif tg_table_name = 'editions' then
    update public.excerpt_working_drafts w set snapshot = pg_catalog.jsonb_set(w.snapshot, '{edition_id}', pg_catalog.to_jsonb(new.id::text))
    from public.recycled_links l where l.owner_type='edition' and l.owner_id=new.id and l.link_kind='draft_edition' and l.related_id=w.excerpt_id
      and w.snapshot->>'book_id' = l.extra_id::text and coalesce(w.snapshot->>'edition_id','') = '';
  else
    update public.excerpt_working_drafts w set snapshot = pg_catalog.jsonb_set(w.snapshot, '{topic_ids}',
        (case when pg_catalog.jsonb_typeof(w.snapshot->'topic_ids') = 'array' then w.snapshot->'topic_ids' else '[]'::jsonb end) || pg_catalog.to_jsonb(new.id::text))
    from public.recycled_links l where l.owner_type='topic' and l.owner_id=new.id and l.link_kind='draft_topic' and l.related_id=w.excerpt_id
      and not coalesce((w.snapshot->'topic_ids') ? new.id::text, false);
  end if;
  return null;
end $$;
create trigger authors_recycled_drafts after update of deleted_at on public.authors for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.release_draft_references();
create trigger authors_drafts_restored after update of deleted_at on public.authors for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.restore_draft_references();
create trigger books_recycled_drafts after update of deleted_at on public.books for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.release_draft_references();
create trigger books_drafts_restored after update of deleted_at on public.books for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.restore_draft_references();
create trigger editions_recycled_drafts after update of deleted_at on public.editions for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.release_draft_references();
create trigger editions_drafts_restored after update of deleted_at on public.editions for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.restore_draft_references();
create trigger topics_recycled_drafts after update of deleted_at on public.topics for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.release_draft_references();
create trigger topics_drafts_restored after update of deleted_at on public.topics for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.restore_draft_references();

-- 4. Drafts already naming a removed source are corrected once. No other draft and no excerpt is changed.
update public.excerpt_working_drafts set snapshot = snapshot where snapshot is distinct from private.live_draft_snapshot(snapshot);

-- 5. Replaced functions. Differences from their previous definitions are marked by comments or use private.live_draft_snapshot.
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
    if v_draft.snapshot <> private.live_draft_snapshot(p_snapshot) then
      raise exception 'mutation identifier reused' using errcode='22023';
    end if;
    return v_draft;
  end if;
  if v_excerpt.deleted_at is not null then
    raise exception 'excerpt unavailable' using errcode='23503';
  end if;
  -- Identical content on the same committed revision loses nothing.
  if v_has_draft and v_draft.snapshot = private.live_draft_snapshot(p_snapshot) and v_draft.base_revision = v_excerpt.revision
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
  v_refs jsonb;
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

  -- A source recycled or permanently deleted since the form was loaded is left out, as it is from a stored draft. The
  -- fingerprint above is of what was submitted, so a retry still matches. Anything else unknown is still refused below.
  v_refs := private.live_draft_snapshot(pg_catalog.jsonb_build_object('author_id',p_author_id,'book_id',p_book_id,'edition_id',p_edition_id,'topic_ids',coalesce(pg_catalog.to_jsonb(p_topic_ids),'[]'::jsonb)));
  p_author_id := nullif(v_refs->>'author_id','')::uuid;
  p_book_id := nullif(v_refs->>'book_id','')::uuid;
  p_edition_id := nullif(v_refs->>'edition_id','')::uuid;
  if p_topic_ids is not null then
    p_topic_ids := coalesce((select pg_catalog.array_agg(t.value::uuid order by t.ordinality) from pg_catalog.jsonb_array_elements_text(v_refs->'topic_ids') with ordinality as t(value,ordinality)),'{}'::uuid[]);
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

create or replace function public.admin_set_source_recycled(
  p_entity_type text,
  p_id uuid,
  p_expected_revision bigint,
  p_recycled boolean
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_author public.authors;
  v_book public.books;
  v_edition public.editions;
  v_topic public.topics;
  v_snapshot jsonb;
  v_revision bigint;
  v_author_ids jsonb;
begin
  if not private.is_admin_authorized() then raise exception 'not authorized' using errcode='42501'; end if;
  if p_entity_type = 'author' then
    select * into v_author from public.authors where id=p_id for update;
    if not found then raise exception 'author not found' using errcode='P0002'; end if;
    if v_author.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if (v_author.deleted_at is not null)=p_recycled then raise exception 'invalid recycle state' using errcode='22023'; end if;
    update public.authors set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_author;
    v_snapshot:=to_jsonb(v_author); v_revision:=v_author.revision;
  elsif p_entity_type = 'book' then
    select * into v_book from public.books where id=p_id for update;
    if not found then raise exception 'book not found' using errcode='P0002'; end if;
    if v_book.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if (v_book.deleted_at is not null)=p_recycled then raise exception 'invalid recycle state' using errcode='22023'; end if;
    -- Recycling releases the author links at once, so the history entry takes them first. A restore takes them afterwards,
    -- when the links that are still valid are back.
    if p_recycled then select coalesce(pg_catalog.jsonb_agg(author_id order by position),'[]'::jsonb) into v_author_ids from public.book_authors where book_id=p_id; end if;
    update public.books set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_book;
    if not p_recycled then select coalesce(pg_catalog.jsonb_agg(author_id order by position),'[]'::jsonb) into v_author_ids from public.book_authors where book_id=p_id; end if;
    v_snapshot:=jsonb_build_object('record',to_jsonb(v_book),'author_ids',v_author_ids); v_revision:=v_book.revision;
  elsif p_entity_type = 'edition' then
    select * into v_edition from public.editions where id=p_id for update;
    if not found then raise exception 'edition not found' using errcode='P0002'; end if;
    if v_edition.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if (v_edition.deleted_at is not null)=p_recycled then raise exception 'invalid recycle state' using errcode='22023'; end if;
    update public.editions set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_edition;
    v_snapshot:=to_jsonb(v_edition); v_revision:=v_edition.revision;
  elsif p_entity_type = 'topic' then
    select * into v_topic from public.topics where id=p_id for update;
    if not found then raise exception 'topic not found' using errcode='P0002'; end if;
    if v_topic.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if (v_topic.deleted_at is not null)=p_recycled then raise exception 'invalid recycle state' using errcode='22023'; end if;
    update public.topics set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_topic;
    v_snapshot:=to_jsonb(v_topic); v_revision:=v_topic.revision;
  else
    raise exception 'unsupported source entity' using errcode='22023';
  end if;
  perform private.admin_record_source_revision(p_entity_type,p_id,v_revision,v_snapshot);
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),case when p_recycled then p_entity_type||'.recycled' else p_entity_type||'.restored' end,p_entity_type,p_id,'{}'::jsonb);
  return v_snapshot;
end
$$;

-- 6. Grants
revoke all on function private.source_removed(text,text), private.live_draft_snapshot(jsonb) from public, anon;
grant execute on function private.source_removed(text,text), private.live_draft_snapshot(jsonb) to authenticated;
revoke all on function private.clean_draft_references(), private.forget_draft_references(), private.release_draft_references(), private.restore_draft_references() from public, anon, authenticated;

insert into private.schema_migrations(version,description)
values('20261208100110','draft references and book history')
on conflict(version) do nothing;

commit;
