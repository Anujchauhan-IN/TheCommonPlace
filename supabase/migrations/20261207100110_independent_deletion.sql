-- Independent deletion: every content record can be recycled, restored and deleted permanently on its own.
-- Forward-only and additive in effect: one table, foreign-key actions, triggers and replaced functions. No row is changed,
-- removed or recycled by this migration. Requires 20261203060110 and 20261206100110. PREPARED, NOT APPLIED.
--
-- Rules implemented here (project decision, 7 December 2026):
--   * Deleting an author, book, edition or topic deletes only that record. Nothing that refers to it is ever deleted.
--   * A single-record reference (excerpt author, book or edition; an edition's book) becomes empty (NULL).
--   * A many-to-many link (book authors, excerpt topics) and a homepage placement lose only that link row.
--   * Moving a record to the recycle bin removes those links at once, so a recycled record never acts as an active dependency,
--     and remembers them in recycled_links so that restoring can put back what is still valid.
--   * Permanent deletion is never refused because of other records; foreign-key actions release whatever remains.
--   * Bulk actions handle each selected record on its own and report every outcome.
-- Not used: ON DELETE CASCADE on any content record. The only cascades are on link rows (junction rows and homepage placements).
begin;

-- 1. Remembered links ---------------------------------------------------------------------------------------------------------
-- No foreign keys on purpose: a remembered link must never block anything, and is checked again when it is used.
create table public.recycled_links (
  owner_type text not null check (owner_type in ('author','book','edition','topic')),
  owner_id uuid not null,
  link_kind text not null check (link_kind in ('excerpt_author','book_author','excerpt_book','edition_book','excerpt_edition','excerpt_topic')),
  related_id uuid not null,
  extra_id uuid,
  position integer check (position is null or position >= 0),
  created_at timestamptz not null default now(),
  primary key (owner_type, owner_id, link_kind, related_id)
);
create index recycled_links_related_idx on public.recycled_links(related_id);
alter table public.recycled_links enable row level security;
create policy recycled_links_admin_all on public.recycled_links for all to authenticated
  using (private.is_admin_authorized()) with check (private.is_admin_authorized());
revoke all on public.recycled_links from public, anon, authenticated;
grant select, insert, update, delete on public.recycled_links to authenticated;

-- 2. Foreign keys: a reference to a deleted record is emptied, a link row to it is removed ------------------------------------
-- Editions may exist without a book, as excerpts may exist without an author or book.
alter table public.editions alter column book_id drop not null;
alter table public.editions drop constraint editions_book_id_fkey;
alter table public.editions add constraint editions_book_id_fkey foreign key (book_id) references public.books(id) on delete set null;

alter table public.excerpts drop constraint excerpts_author_id_fkey;
alter table public.excerpts add constraint excerpts_author_id_fkey foreign key (author_id) references public.authors(id) on delete set null;
alter table public.excerpts drop constraint excerpts_book_id_fkey;
alter table public.excerpts add constraint excerpts_book_id_fkey foreign key (book_id) references public.books(id) on delete set null;
-- Deleting an edition empties only the excerpt's edition, never its book.
alter table public.excerpts drop constraint excerpts_edition_work_fk;
alter table public.excerpts add constraint excerpts_edition_work_fk foreign key (edition_id, book_id) references public.editions(id, book_id) on delete set null (edition_id);

alter table public.book_authors drop constraint book_authors_author_id_fkey;
alter table public.book_authors add constraint book_authors_author_id_fkey foreign key (author_id) references public.authors(id) on delete cascade;
alter table public.excerpt_topics drop constraint excerpt_topics_topic_id_fkey;
alter table public.excerpt_topics add constraint excerpt_topics_topic_id_fkey foreign key (topic_id) references public.topics(id) on delete cascade;

-- A homepage placement names exactly one record, so it cannot be emptied: it is removed.
alter table public.homepage_selections drop constraint homepage_selections_excerpt_id_fkey;
alter table public.homepage_selections add constraint homepage_selections_excerpt_id_fkey foreign key (excerpt_id) references public.excerpts(id) on delete cascade;
alter table public.homepage_selections drop constraint homepage_selections_author_id_fkey;
alter table public.homepage_selections add constraint homepage_selections_author_id_fkey foreign key (author_id) references public.authors(id) on delete cascade;
alter table public.homepage_selections drop constraint homepage_selections_book_id_fkey;
alter table public.homepage_selections add constraint homepage_selections_book_id_fkey foreign key (book_id) references public.books(id) on delete cascade;
alter table public.homepage_selections drop constraint homepage_selections_topic_id_fkey;
alter table public.homepage_selections add constraint homepage_selections_topic_id_fkey foreign key (topic_id) references public.topics(id) on delete cascade;

-- An excerpt that names an edition must name its book. Deleting a book therefore first empties the edition of its excerpts;
-- the foreign key then empties their book and the book's editions.
create or replace function private.books_before_delete()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  update public.excerpts set edition_id = null where book_id = old.id and edition_id is not null;
  return old;
end $$;
create trigger books_release_editions before delete on public.books for each row execute function private.books_before_delete();

-- 3. Recycling releases links; restoring puts back the ones that are still valid ----------------------------------------------
create or replace function private.empty_excerpt_link(p_column text, p_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_column not in ('author_id','book_id','edition_id') then raise exception 'unsupported column' using errcode='22023'; end if;
  -- A working draft follows the new revision, as it does for a restore, so this is not mistaken for another editor's change.
  execute pg_catalog.format($q$
    with t as (select id, revision as old_revision from public.excerpts where %1$I = $1 for update),
    u as (update public.excerpts e set %1$I = null from t where e.id = t.id returning e.id, e.revision as new_revision, t.old_revision)
    update public.excerpt_working_drafts w set base_revision = u.new_revision from u where w.excerpt_id = u.id and w.base_revision = u.old_revision
  $q$, p_column) using p_id;
end $$;

-- The saved position when no other author holds it in that book, otherwise the first free slot after the last one.
create or replace function private.free_author_position(p_book uuid, p_preferred integer)
returns integer language sql stable security invoker set search_path = '' as $$
  select case when p_preferred is not null and not exists(select 1 from public.book_authors b where b.book_id = p_book and b.position = p_preferred)
    then p_preferred else coalesce((select pg_catalog.max(b.position) + 1 from public.book_authors b where b.book_id = p_book), 0) end
$$;

create or replace function private.detach_recycled()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_type text;
begin
  v_type := case tg_table_name when 'authors' then 'author' when 'books' then 'book' when 'editions' then 'edition' when 'topics' then 'topic' else 'excerpt' end;
  if v_type = 'excerpt' then
    delete from public.homepage_selections where excerpt_id = new.id;
    return null;
  end if;
  delete from public.recycled_links where owner_type = v_type and owner_id = new.id;
  if v_type = 'author' then
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id) select 'author',new.id,'excerpt_author',id from public.excerpts where author_id = new.id;
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,position) select 'author',new.id,'book_author',book_id,position from public.book_authors where author_id = new.id;
    perform private.empty_excerpt_link('author_id', new.id);
    delete from public.book_authors where author_id = new.id;
    delete from public.homepage_selections where author_id = new.id;
  elsif v_type = 'book' then
    -- An excerpt's edition belongs to its book, so the two are emptied together and the edition is remembered.
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,extra_id) select 'book',new.id,'excerpt_edition',id,edition_id from public.excerpts where book_id = new.id and edition_id is not null;
    perform private.empty_excerpt_link('edition_id', e.edition_id) from (select distinct edition_id from public.excerpts where book_id = new.id and edition_id is not null) e;
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id) select 'book',new.id,'excerpt_book',id from public.excerpts where book_id = new.id;
    perform private.empty_excerpt_link('book_id', new.id);
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,position) select 'book',new.id,'book_author',author_id,position from public.book_authors where book_id = new.id;
    delete from public.book_authors where book_id = new.id;
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id) select 'book',new.id,'edition_book',id from public.editions where book_id = new.id;
    update public.editions set book_id = null where book_id = new.id;
    delete from public.homepage_selections where book_id = new.id;
  elsif v_type = 'edition' then
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,extra_id) select 'edition',new.id,'excerpt_edition',id,new.book_id from public.excerpts where edition_id = new.id;
    perform private.empty_excerpt_link('edition_id', new.id);
  else
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id) select 'topic',new.id,'excerpt_topic',excerpt_id from public.excerpt_topics where topic_id = new.id;
    delete from public.excerpt_topics where topic_id = new.id;
    delete from public.homepage_selections where topic_id = new.id;
  end if;
  return null;
end $$;

-- Restores only what is still valid: the other record must still exist and its slot must still be empty, so a choice made
-- meanwhile is never overwritten and no broken reference can be created. Nothing is published or scheduled.
create or replace function private.reattach_recycled()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_type text; v_link record;
begin
  v_type := case tg_table_name when 'authors' then 'author' when 'books' then 'book' when 'editions' then 'edition' else 'topic' end;
  if v_type = 'author' then
    with t as (select e.id, e.revision as old_revision from public.excerpts e join public.recycled_links l on l.owner_type='author' and l.owner_id=new.id and l.link_kind='excerpt_author' and l.related_id=e.id where e.author_id is null for update of e),
    u as (update public.excerpts e set author_id = new.id from t where e.id = t.id returning e.id, e.revision as new_revision, t.old_revision)
    update public.excerpt_working_drafts w set base_revision = u.new_revision from u where w.excerpt_id = u.id and w.base_revision = u.old_revision;
    -- In saved order (position, then book id), each author takes the saved position or, if another author holds it, the next free one.
    -- A book that is still recycled is not reconnected: the link moves to that book's own memory and returns with it.
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,position)
    select 'book', l.related_id, 'book_author', new.id, l.position from public.recycled_links l
    where l.owner_type='author' and l.owner_id=new.id and l.link_kind='book_author'
      and exists(select 1 from public.books k where k.id = l.related_id and k.deleted_at is not null)
    on conflict do nothing;
    for v_link in select l.related_id, l.position from public.recycled_links l
      where l.owner_type='author' and l.owner_id=new.id and l.link_kind='book_author' and exists(select 1 from public.books k where k.id = l.related_id and k.deleted_at is null)
      order by l.position, l.related_id loop
      insert into public.book_authors(book_id,author_id,position) values (v_link.related_id, new.id, private.free_author_position(v_link.related_id, v_link.position))
      on conflict do nothing;
    end loop;
  elsif v_type = 'book' then
    -- Only authors that still exist and are not recycled; a link made while the book was recycled is kept as it is.
    for v_link in select l.related_id, l.position from public.recycled_links l
      where l.owner_type='book' and l.owner_id=new.id and l.link_kind='book_author'
        and exists(select 1 from public.authors a where a.id = l.related_id and a.deleted_at is null)
        and not exists(select 1 from public.book_authors b where b.book_id = new.id and b.author_id = l.related_id)
      order by l.position, l.related_id loop
      insert into public.book_authors(book_id,author_id,position) values (new.id, v_link.related_id, private.free_author_position(new.id, v_link.position))
      on conflict do nothing;
    end loop;
    -- An author that is recycled meanwhile keeps the link in its own memory, so restoring that author puts it back.
    insert into public.recycled_links(owner_type,owner_id,link_kind,related_id,position)
    select 'author', l.related_id, 'book_author', new.id, l.position from public.recycled_links l
    where l.owner_type='book' and l.owner_id=new.id and l.link_kind='book_author'
      and exists(select 1 from public.authors a where a.id = l.related_id and a.deleted_at is not null)
    on conflict do nothing;
    update public.editions d set book_id = new.id from public.recycled_links l
    where l.owner_type='book' and l.owner_id=new.id and l.link_kind='edition_book' and l.related_id=d.id and d.book_id is null;
    with t as (select e.id, e.revision as old_revision from public.excerpts e join public.recycled_links l on l.owner_type='book' and l.owner_id=new.id and l.link_kind='excerpt_book' and l.related_id=e.id where e.book_id is null for update of e),
    u as (update public.excerpts e set book_id = new.id from t where e.id = t.id returning e.id, e.revision as new_revision, t.old_revision)
    update public.excerpt_working_drafts w set base_revision = u.new_revision from u where w.excerpt_id = u.id and w.base_revision = u.old_revision;
    with t as (select e.id, e.revision as old_revision, l.extra_id from public.excerpts e join public.recycled_links l on l.owner_type='book' and l.owner_id=new.id and l.link_kind='excerpt_edition' and l.related_id=e.id
        where e.book_id = new.id and e.edition_id is null and exists(select 1 from public.editions d where d.id = l.extra_id and d.book_id = new.id) for update of e),
    u as (update public.excerpts e set edition_id = t.extra_id from t where e.id = t.id returning e.id, e.revision as new_revision, t.old_revision)
    update public.excerpt_working_drafts w set base_revision = u.new_revision from u where w.excerpt_id = u.id and w.base_revision = u.old_revision;
  elsif v_type = 'edition' then
    with t as (select e.id, e.revision as old_revision from public.excerpts e join public.recycled_links l on l.owner_type='edition' and l.owner_id=new.id and l.link_kind='excerpt_edition' and l.related_id=e.id
        where e.edition_id is null and new.book_id is not null and e.book_id = new.book_id for update of e),
    u as (update public.excerpts e set edition_id = new.id from t where e.id = t.id returning e.id, e.revision as new_revision, t.old_revision)
    update public.excerpt_working_drafts w set base_revision = u.new_revision from u where w.excerpt_id = u.id and w.base_revision = u.old_revision;
  else
    insert into public.excerpt_topics(excerpt_id,topic_id)
    select l.related_id, new.id from public.recycled_links l where l.owner_type='topic' and l.owner_id=new.id and l.link_kind='excerpt_topic' and exists(select 1 from public.excerpts e where e.id = l.related_id)
    on conflict do nothing;
  end if;
  delete from public.recycled_links where owner_type = v_type and owner_id = new.id;
  return null;
end $$;

create trigger excerpts_recycled after update of deleted_at on public.excerpts for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.detach_recycled();
create trigger authors_recycled after update of deleted_at on public.authors for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.detach_recycled();
create trigger books_recycled after update of deleted_at on public.books for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.detach_recycled();
create trigger editions_recycled after update of deleted_at on public.editions for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.detach_recycled();
create trigger topics_recycled after update of deleted_at on public.topics for each row when (old.deleted_at is null and new.deleted_at is not null) execute function private.detach_recycled();
create trigger authors_restored after update of deleted_at on public.authors for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.reattach_recycled();
create trigger books_restored after update of deleted_at on public.books for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.reattach_recycled();
create trigger editions_restored after update of deleted_at on public.editions for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.reattach_recycled();
create trigger topics_restored after update of deleted_at on public.topics for each row when (old.deleted_at is not null and new.deleted_at is null) execute function private.reattach_recycled();

-- 4. One record, any relationships: recycling and restoring no longer refuse a referenced record ---------------------------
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
    update public.books set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_book;
    v_snapshot:=jsonb_build_object('record',to_jsonb(v_book),'author_ids',(select coalesce(jsonb_agg(author_id order by position),'[]'::jsonb) from public.book_authors where book_id=p_id)); v_revision:=v_book.revision;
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

-- 5. The recycle bin listing: nothing blocks deletion any more, so no blockers are counted --------------------------------------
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
      e.slug::text as detail, e.deleted_at as deleted_at, e.revision as revision
    from public.excerpts e left join public.excerpt_working_drafts w on w.excerpt_id=e.id
    where e.deleted_at is not null
    union all
    select 'author', a.id, a.name, a.slug::text, a.deleted_at, a.revision from public.authors a where a.deleted_at is not null
    union all
    select 'book', b.id, b.title, b.slug::text, b.deleted_at, b.revision from public.books b where b.deleted_at is not null
    union all
    select 'edition', d.id, coalesce(nullif(pg_catalog.btrim(d.title),''), nullif(pg_catalog.btrim(d.publisher),''), 'Untitled edition'),
      coalesce((select bk.title from public.books bk where bk.id=d.book_id),''), d.deleted_at, d.revision
    from public.editions d where d.deleted_at is not null
    union all
    select 'topic', t.id, t.name, t.slug::text, t.deleted_at, t.revision from public.topics t where t.deleted_at is not null
  )
  select i.entity_type, i.id, i.label, i.detail, i.deleted_at, i.revision, 0::integer as blockers, pg_catalog.count(*) over() as total
  from items i
  where private.is_admin_authorized()
    and (coalesce(p_type,'') = '' or i.entity_type = p_type)
    and (coalesce(pg_catalog.btrim(p_query),'') = '' or pg_catalog.strpos(pg_catalog.lower(i.label), pg_catalog.lower(pg_catalog.btrim(p_query))) > 0
         or pg_catalog.strpos(pg_catalog.lower(i.detail), pg_catalog.lower(pg_catalog.btrim(p_query))) > 0)
  order by i.deleted_at desc, i.id
  limit greatest(1, least(coalesce(p_limit,20), 100))
  offset greatest(0, coalesce(p_offset,0))
$$;

-- 6. Permanent deletion: only the typed word, the revision shown and "is recycled" are checked ---------------------------------
-- What still refers to the record is released by the foreign keys above. Its saved versions and remembered links go with it.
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

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'recycle.purged',p_entity_type,p_id,jsonb_build_object('mutation_id',p_operation_id,'label',pg_catalog.left(coalesce(v_label,''),200),'revision',v_revision));
  delete from public.content_revisions where entity_type=p_entity_type and entity_id=p_id;
  -- Remembered links of this record, and references to it held by other records' links, each by its own entity type:
  -- the same identifier in another table must keep its links.
  delete from public.recycled_links where
       (owner_type = p_entity_type and owner_id = p_id)
    or (p_entity_type = 'excerpt' and link_kind in ('excerpt_author','excerpt_book','excerpt_edition','excerpt_topic') and related_id = p_id)
    or (p_entity_type = 'book' and owner_type = 'author' and link_kind = 'book_author' and related_id = p_id)
    or (p_entity_type = 'book' and owner_type = 'edition' and link_kind = 'excerpt_edition' and extra_id = p_id)
    or (p_entity_type = 'author' and owner_type = 'book' and link_kind = 'book_author' and related_id = p_id)
    or (p_entity_type = 'edition' and owner_type = 'book' and link_kind = 'edition_book' and related_id = p_id)
    or (p_entity_type = 'edition' and owner_type = 'book' and link_kind = 'excerpt_edition' and extra_id = p_id);
  if p_entity_type = 'excerpt' then delete from public.excerpts where id=p_id;
  elsif p_entity_type = 'author' then delete from public.authors where id=p_id;
  elsif p_entity_type = 'book' then delete from public.books where id=p_id;
  elsif p_entity_type = 'edition' then delete from public.editions where id=p_id;
  else delete from public.topics where id=p_id;
  end if;
  return jsonb_build_object('entity_type',p_entity_type,'id',p_id,'deleted',true,'repeated',false);
end
$$;

-- 7. Bulk actions: every selected record is handled on its own and every outcome is reported ---------------------------------
-- The result is {processed:[{type,id,label}], skipped:[{type,id,label,code,reason}], repeated}. A refused record never stops the
-- others. Each record runs in its own sub-transaction, so a failure undoes only that record. Authorization is checked first and
-- aborts the whole call. Repeating the same operation identifier returns the stored result and changes nothing.
drop function if exists public.admin_bulk_recycle(jsonb, uuid);
drop function if exists public.admin_bulk_restore(jsonb, uuid);
drop function if exists public.admin_bulk_purge(jsonb, text, uuid);

create or replace function private.record_label(p_type text, p_id uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select case p_type
    when 'excerpt' then (select coalesce(nullif(pg_catalog.btrim(e.title),''), pg_catalog.left(pg_catalog.regexp_replace(e.body,'\s+',' ','g'),80)) from public.excerpts e where e.id=p_id)
    when 'author' then (select a.name from public.authors a where a.id=p_id)
    when 'book' then (select b.title from public.books b where b.id=p_id)
    when 'edition' then (select coalesce(nullif(pg_catalog.btrim(d.title),''), nullif(pg_catalog.btrim(d.publisher),''), 'Untitled edition') from public.editions d where d.id=p_id)
    when 'topic' then (select t.name from public.topics t where t.id=p_id)
  end
$$;

create or replace function private.skip_reason(p_state text)
returns text language sql immutable set search_path = '' as $$
  select case p_state
    when '40001' then 'It changed, or was already handled, since the page loaded.'
    when 'P0002' then 'It no longer exists.'
    when '22023' then 'It is not in the state this action needs.'
    when '55000' then 'It is not in the recycle bin.'
    else 'It could not be processed.'
  end
$$;

create or replace function public.admin_bulk_recycle(p_items jsonb, p_operation_id uuid)
returns jsonb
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
  v_label text;
  v_state text;
  v_processed jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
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
      where i.id is null or i.revision is null or i.type is null or i.type not in ('excerpt','author','book','edition','topic')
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
    return jsonb_build_object('processed',coalesce(v_receipt->'processed','[]'::jsonb),'skipped',coalesce(v_receipt->'skipped','[]'::jsonb),'repeated',true);
  end if;
  if exists(select 1 from public.admin_activity where entity_id=p_operation_id and action like 'bulk.%') then
    raise exception 'operation identifier reused' using errcode='22023';
  end if;

  -- Dependents first (excerpts, editions, topics, books, authors), then identifier order, so overlapping selections cannot deadlock.
  -- Recycling or restoring a book or author changes the revision of the excerpts and editions that refer to it, so a record
  -- selected together with them must be handled before them or it would look changed. Locks are the ones autosave, commit and publication take.
  for v_item in select * from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint, draft_revision bigint, state text) order by pg_catalog.array_position(array['excerpt','edition','topic','book','author'], i.type), i.id loop
    v_label := private.record_label(v_item.type, v_item.id);
    begin
      if v_item.type='excerpt' then
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||v_item.id::text, 0));
        select * into v_record from public.excerpts where id=v_item.id for update;
        if not found then raise exception 'not found' using errcode='P0002'; end if;
        if v_record.deleted_at is not null or v_record.revision is distinct from v_item.revision
          or private.excerpt_effective_state(v_record.status, v_record.publish_at, v_record.deleted_at) is distinct from v_item.state then
          raise exception 'stale selection' using errcode='40001';
        end if;
        v_draft_revision := null;
        select draft_revision into v_draft_revision from public.excerpt_working_drafts where excerpt_id=v_item.id for update;
        if v_draft_revision is distinct from v_item.draft_revision then raise exception 'stale selection' using errcode='40001'; end if;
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
        elsif v_item.type='edition' then select revision, deleted_at into v_revision, v_deleted from public.editions where id=v_item.id for update;
        else select revision, deleted_at into v_revision, v_deleted from public.topics where id=v_item.id for update;
        end if;
        if not found then raise exception 'not found' using errcode='P0002'; end if;
        if v_deleted is not null or v_revision is distinct from v_item.revision then raise exception 'stale selection' using errcode='40001'; end if;
        perform public.admin_set_source_recycled(v_item.type, v_item.id, v_item.revision, true);
      end if;
      v_processed := v_processed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type',v_item.type,'id',v_item.id,'label',coalesce(v_label,'')));
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate;
      if v_state = '42501' then raise; end if;
      v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type',v_item.type,'id',v_item.id,'label',coalesce(v_label,''),'code',v_state,'reason',private.skip_reason(v_state)));
    end;
  end loop;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'bulk.recycled','bulk',p_operation_id,jsonb_build_object('mutation_id',p_operation_id,'content',v_content,'count',v_count,
    'ids',(select jsonb_agg(i.id order by i.id) from jsonb_to_recordset(p_items) as i(id uuid)),'processed',v_processed,'skipped',v_skipped));
  return jsonb_build_object('processed',v_processed,'skipped',v_skipped,'repeated',false);
end
$$;

create or replace function public.admin_bulk_restore(p_items jsonb, p_operation_id uuid)
returns jsonb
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
  v_label text;
  v_state text;
  v_processed jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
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
    return jsonb_build_object('processed',coalesce(v_receipt->'processed','[]'::jsonb),'skipped',coalesce(v_receipt->'skipped','[]'::jsonb),'repeated',true);
  end if;
  if exists(select 1 from public.admin_activity where entity_id=p_operation_id and action like 'bulk.%') then
    raise exception 'operation identifier reused' using errcode='22023';
  end if;

  for v_item in select * from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint) order by pg_catalog.array_position(array['excerpt','edition','topic','book','author'], i.type), i.id loop
    v_label := private.record_label(v_item.type, v_item.id);
    begin
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('excerpt-draft:'||v_item.id::text, 0));
      v_revision := null; v_deleted := null;
      if v_item.type='excerpt' then select revision, deleted_at into v_revision, v_deleted from public.excerpts where id=v_item.id for update;
      elsif v_item.type='author' then select revision, deleted_at into v_revision, v_deleted from public.authors where id=v_item.id for update;
      elsif v_item.type='book' then select revision, deleted_at into v_revision, v_deleted from public.books where id=v_item.id for update;
      elsif v_item.type='edition' then select revision, deleted_at into v_revision, v_deleted from public.editions where id=v_item.id for update;
      else select revision, deleted_at into v_revision, v_deleted from public.topics where id=v_item.id for update;
      end if;
      if not found then raise exception 'not found' using errcode='P0002'; end if;
      if v_deleted is null or v_revision is distinct from v_item.revision then raise exception 'stale selection' using errcode='40001'; end if;
      if v_item.type='excerpt' then perform public.admin_restore_excerpt(v_item.id, v_item.revision, p_operation_id);
      else perform public.admin_set_source_recycled(v_item.type, v_item.id, v_item.revision, false);
      end if;
      v_processed := v_processed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type',v_item.type,'id',v_item.id,'label',coalesce(v_label,'')));
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate;
      if v_state = '42501' then raise; end if;
      v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type',v_item.type,'id',v_item.id,'label',coalesce(v_label,''),'code',v_state,'reason',private.skip_reason(v_state)));
    end;
  end loop;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'bulk.restored','bulk',p_operation_id,jsonb_build_object('mutation_id',p_operation_id,'content',v_content,'count',v_count,
    'ids',(select jsonb_agg(i.id order by i.id) from jsonb_to_recordset(p_items) as i(id uuid)),'processed',v_processed,'skipped',v_skipped));
  return jsonb_build_object('processed',v_processed,'skipped',v_skipped,'repeated',false);
end
$$;

create or replace function public.admin_bulk_purge(p_items jsonb, p_confirmation text, p_operation_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item record;
  v_receipt record;
  v_content text;
  v_count integer;
  v_label text;
  v_state text;
  v_processed jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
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
  select a.actor_id, a.action, a.metadata as metadata into v_receipt
  from public.admin_activity a where a.entity_type='bulk' and a.entity_id=p_operation_id limit 1;
  if found then
    if v_receipt.action='bulk.purged' and v_receipt.actor_id=auth.uid() and v_receipt.metadata->>'content'=v_content then
      return jsonb_build_object('processed',coalesce(v_receipt.metadata->'processed','[]'::jsonb),'skipped',coalesce(v_receipt.metadata->'skipped','[]'::jsonb),'repeated',true);
    end if;
    raise exception 'operation identifier reused' using errcode='22023';
  end if;
  if exists(select 1 from public.admin_activity a where a.action='recycle.purged' and a.metadata->>'mutation_id'=p_operation_id::text) then
    raise exception 'operation identifier reused' using errcode='22023';
  end if;

  for v_item in select * from jsonb_to_recordset(p_items) as i(type text, id uuid, revision bigint) order by pg_catalog.array_position(array['excerpt','edition','topic','book','author'], i.type), i.id loop
    v_label := private.record_label(v_item.type, v_item.id);
    begin
      perform public.admin_purge_recycled(v_item.type, v_item.id, v_item.revision, p_confirmation, p_operation_id);
      v_processed := v_processed || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type',v_item.type,'id',v_item.id,'label',coalesce(v_label,'')));
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate;
      if v_state = '42501' then raise; end if;
      v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type',v_item.type,'id',v_item.id,'label',coalesce(v_label,''),'code',v_state,'reason',private.skip_reason(v_state)));
    end;
  end loop;

  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),'bulk.purged','bulk',p_operation_id,jsonb_build_object('mutation_id',p_operation_id,'content',v_content,'count',v_count,
    'ids',(select jsonb_agg(i.id order by i.id) from jsonb_to_recordset(p_items) as i(id uuid)),'processed',v_processed,'skipped',v_skipped));
  return jsonb_build_object('processed',v_processed,'skipped',v_skipped,'repeated',false);
end
$$;

-- 8. Grants -------------------------------------------------------------------------------------------------------------------
revoke all on function private.books_before_delete() from public, anon, authenticated;
revoke all on function private.empty_excerpt_link(text,uuid) from public, anon, authenticated;
revoke all on function private.detach_recycled() from public, anon, authenticated;
revoke all on function private.reattach_recycled() from public, anon, authenticated;
revoke all on function private.record_label(text,uuid) from public, anon;
revoke all on function private.skip_reason(text) from public, anon;
grant execute on function private.empty_excerpt_link(text,uuid), private.record_label(text,uuid), private.skip_reason(text) to authenticated;
revoke all on function public.admin_bulk_recycle(jsonb,uuid) from public, anon;
revoke all on function public.admin_bulk_restore(jsonb,uuid) from public, anon;
revoke all on function public.admin_bulk_purge(jsonb,text,uuid) from public, anon;
grant execute on function public.admin_bulk_recycle(jsonb,uuid) to authenticated;
grant execute on function public.admin_bulk_restore(jsonb,uuid) to authenticated;
grant execute on function public.admin_bulk_purge(jsonb,text,uuid) to authenticated;

insert into private.schema_migrations(version,description)
values('20261207100110','independent deletion and recycle bin')
on conflict(version) do nothing;

commit;
