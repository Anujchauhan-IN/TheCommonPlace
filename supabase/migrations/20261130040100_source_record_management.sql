begin;

create or replace function private.admin_record_source_revision(
  p_entity_type text,
  p_entity_id uuid,
  p_revision bigint,
  p_snapshot jsonb
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.content_revisions(entity_type, entity_id, revision, snapshot, actor_id)
  values (p_entity_type, p_entity_id, p_revision, p_snapshot, auth.uid());
  delete from public.content_revisions
  where id in (
    select id from public.content_revisions
    where entity_type = p_entity_type and entity_id = p_entity_id
    order by revision desc
    offset 50
  );
end
$$;

create or replace function private.admin_record_slug_redirect(p_old_path text, p_new_path text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_old_path = p_new_path then return; end if;
  if exists(select 1 from public.redirects where old_path = p_new_path) then
    raise exception 'redirect target already redirects' using errcode = '23505';
  end if;
  update public.redirects set new_path = p_new_path where new_path = p_old_path;
  insert into public.redirects(old_path, new_path) values (p_old_path, p_new_path)
  on conflict(old_path) do update set new_path = excluded.new_path;
end
$$;

create or replace function public.admin_save_author(
  p_id uuid,
  p_expected_revision bigint,
  p_name text,
  p_slug text,
  p_birth_year integer,
  p_death_year integer,
  p_lifespan_label text,
  p_biography text
) returns public.authors
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_previous public.authors;
  v_record public.authors;
  v_public boolean := false;
  v_action text;
begin
  if not private.is_admin_authorized() then raise exception 'not authorized' using errcode='42501'; end if;
  if p_id is null then
    insert into public.authors(name, slug, birth_year, death_year, lifespan_label, biography)
    values (btrim(p_name), btrim(p_slug), p_birth_year, p_death_year, nullif(btrim(p_lifespan_label),''), nullif(btrim(p_biography),''))
    returning * into v_record;
    v_action := 'author.created';
  else
    select * into v_previous from public.authors where id = p_id;
    if not found then raise exception 'author not found' using errcode='P0002'; end if;
    if v_previous.revision <> p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    v_public := exists(
      select 1 from public.excerpts e
      where private.excerpt_is_visible(e)
        and (e.author_id = p_id or exists(select 1 from public.book_authors ba where ba.book_id=e.book_id and ba.author_id=p_id))
    );
    update public.authors set
      name=btrim(p_name), slug=btrim(p_slug), birth_year=p_birth_year, death_year=p_death_year,
      lifespan_label=nullif(btrim(p_lifespan_label),''), biography=nullif(btrim(p_biography),'')
    where id=p_id and revision=p_expected_revision returning * into v_record;
    if not found then raise exception 'stale revision' using errcode='40001'; end if;
    if v_previous.slug <> v_record.slug and v_public then
      perform private.admin_record_slug_redirect('/authors/'||v_previous.slug::text, '/authors/'||v_record.slug::text);
    end if;
    v_action := 'author.updated';
  end if;
  perform private.admin_record_source_revision('author', v_record.id, v_record.revision, to_jsonb(v_record));
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),v_action,'author',v_record.id,jsonb_build_object('slug',v_record.slug::text,'previous_slug',case when p_id is null then null else v_previous.slug::text end,'public_impact',v_public));
  return v_record;
end
$$;

create or replace function public.admin_save_book(
  p_id uuid,
  p_expected_revision bigint,
  p_title text,
  p_slug text,
  p_original_title text,
  p_work_type public.work_type,
  p_publication_year integer,
  p_date_label text,
  p_description text,
  p_author_ids uuid[]
) returns public.books
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_previous public.books;
  v_record public.books;
  v_public boolean := false;
  v_action text;
  v_author_ids uuid[] := coalesce(p_author_ids, '{}'::uuid[]);
begin
  if not private.is_admin_authorized() then raise exception 'not authorized' using errcode='42501'; end if;
  if cardinality(v_author_ids) <> (select count(distinct selected.id) from unnest(v_author_ids) as selected(id)) then
    raise exception 'duplicate book author' using errcode='23505';
  end if;
  -- Serialize ordered relationship writes with author recycling. Stable UUID order avoids lock-order deadlocks.
  perform 1 from public.authors where id = any(v_author_ids) order by id for key share;
  if exists(select 1 from unnest(v_author_ids) as selected(id) left join public.authors a on a.id=selected.id where a.id is null or a.deleted_at is not null) then
    raise exception 'book author unavailable' using errcode='23503';
  end if;
  if p_id is null then
    insert into public.books(title,slug,original_title,work_type,publication_year,date_label,description)
    values(btrim(p_title),btrim(p_slug),nullif(btrim(p_original_title),''),p_work_type,p_publication_year,nullif(btrim(p_date_label),''),nullif(btrim(p_description),''))
    returning * into v_record;
    v_action := 'book.created';
  else
    select * into v_previous from public.books where id=p_id;
    if not found then raise exception 'book not found' using errcode='P0002'; end if;
    if v_previous.revision <> p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    v_public := exists(select 1 from public.excerpts e where e.book_id=p_id and private.excerpt_is_visible(e));
    update public.books set title=btrim(p_title),slug=btrim(p_slug),original_title=nullif(btrim(p_original_title),''),
      work_type=p_work_type,publication_year=p_publication_year,date_label=nullif(btrim(p_date_label),''),description=nullif(btrim(p_description),'')
    where id=p_id and revision=p_expected_revision returning * into v_record;
    if not found then raise exception 'stale revision' using errcode='40001'; end if;
    if v_previous.slug <> v_record.slug and v_public then
      perform private.admin_record_slug_redirect('/books/'||v_previous.slug::text, '/books/'||v_record.slug::text);
    end if;
    v_action := 'book.updated';
  end if;
  delete from public.book_authors where book_id=v_record.id;
  insert into public.book_authors(book_id,author_id,position)
  select v_record.id,id,ordinality::integer-1 from unnest(v_author_ids) with ordinality as selected(id,ordinality);
  perform private.admin_record_source_revision('book',v_record.id,v_record.revision,jsonb_build_object('record',to_jsonb(v_record),'author_ids',to_jsonb(v_author_ids)));
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),v_action,'book',v_record.id,jsonb_build_object('slug',v_record.slug::text,'previous_slug',case when p_id is null then null else v_previous.slug::text end,'author_count',cardinality(v_author_ids),'public_impact',v_public));
  return v_record;
end
$$;

create or replace function public.admin_save_edition(
  p_id uuid,
  p_expected_revision bigint,
  p_book_id uuid,
  p_title text,
  p_translator text,
  p_publisher text,
  p_publication_year integer,
  p_date_label text,
  p_source_url text
) returns public.editions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_record public.editions;
  v_previous public.editions;
  v_public boolean := false;
  v_action text;
begin
  if not private.is_admin_authorized() then raise exception 'not authorized' using errcode='42501'; end if;
  -- Serialize edition writes with book recycling, then re-check active state after any wait.
  perform 1 from public.books where id=p_book_id for key share;
  if not exists(select 1 from public.books where id=p_book_id and deleted_at is null) then raise exception 'book unavailable' using errcode='23503'; end if;
  if p_id is null then
    insert into public.editions(book_id,title,translator,publisher,publication_year,date_label,source_url)
    values(p_book_id,nullif(btrim(p_title),''),nullif(btrim(p_translator),''),nullif(btrim(p_publisher),''),p_publication_year,nullif(btrim(p_date_label),''),nullif(btrim(p_source_url),''))
    returning * into v_record;
    v_action := 'edition.created';
  else
    select * into v_previous from public.editions where id=p_id;
    if not found then raise exception 'edition not found' using errcode='P0002'; end if;
    if v_previous.revision <> p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    v_public := exists(select 1 from public.excerpts e where e.edition_id=p_id and private.excerpt_is_visible(e));
    update public.editions set book_id=p_book_id,title=nullif(btrim(p_title),''),translator=nullif(btrim(p_translator),''),
      publisher=nullif(btrim(p_publisher),''),publication_year=p_publication_year,date_label=nullif(btrim(p_date_label),''),source_url=nullif(btrim(p_source_url),'')
    where id=p_id and revision=p_expected_revision returning * into v_record;
    if not found then raise exception 'stale revision' using errcode='40001'; end if;
    v_action := 'edition.updated';
  end if;
  perform private.admin_record_source_revision('edition',v_record.id,v_record.revision,to_jsonb(v_record));
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),v_action,'edition',v_record.id,jsonb_build_object('book_id',v_record.book_id,'public_impact',v_public));
  return v_record;
end
$$;

create or replace function public.admin_save_topic(
  p_id uuid,
  p_expected_revision bigint,
  p_name text,
  p_slug text,
  p_description text
) returns public.topics
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_previous public.topics;
  v_record public.topics;
  v_public boolean := false;
  v_action text;
begin
  if not private.is_admin_authorized() then raise exception 'not authorized' using errcode='42501'; end if;
  if p_id is null then
    insert into public.topics(name,slug,description) values(btrim(p_name),btrim(p_slug),nullif(btrim(p_description),'')) returning * into v_record;
    v_action := 'topic.created';
  else
    select * into v_previous from public.topics where id=p_id;
    if not found then raise exception 'topic not found' using errcode='P0002'; end if;
    if v_previous.revision <> p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    v_public := exists(select 1 from public.excerpt_topics et join public.excerpts e on e.id=et.excerpt_id where et.topic_id=p_id and private.excerpt_is_visible(e));
    update public.topics set name=btrim(p_name),slug=btrim(p_slug),description=nullif(btrim(p_description),'')
    where id=p_id and revision=p_expected_revision returning * into v_record;
    if not found then raise exception 'stale revision' using errcode='40001'; end if;
    if v_previous.slug <> v_record.slug and v_public then
      perform private.admin_record_slug_redirect('/topics/'||v_previous.slug::text, '/topics/'||v_record.slug::text);
    end if;
    v_action := 'topic.updated';
  end if;
  perform private.admin_record_source_revision('topic',v_record.id,v_record.revision,to_jsonb(v_record));
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  values(auth.uid(),v_action,'topic',v_record.id,jsonb_build_object('slug',v_record.slug::text,'previous_slug',case when p_id is null then null else v_previous.slug::text end,'public_impact',v_public));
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
begin
  if not private.is_admin_authorized() then raise exception 'not authorized' using errcode='42501'; end if;
  if p_entity_type = 'author' then
    select * into v_author from public.authors where id=p_id for update;
    if not found then raise exception 'author not found' using errcode='P0002'; end if;
    if v_author.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if p_recycled and (
      exists(select 1 from public.excerpts where author_id=p_id)
      or exists(select 1 from public.book_authors where author_id=p_id)
      or exists(select 1 from public.homepage_selections where author_id=p_id)
    ) then raise exception 'author has dependencies' using errcode='23503'; end if;
    if (v_author.deleted_at is not null)=p_recycled then raise exception 'invalid recycle state' using errcode='22023'; end if;
    update public.authors set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_author;
    v_snapshot:=to_jsonb(v_author); v_revision:=v_author.revision;
  elsif p_entity_type = 'book' then
    select * into v_book from public.books where id=p_id for update;
    if not found then raise exception 'book not found' using errcode='P0002'; end if;
    if v_book.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if p_recycled and (
      exists(select 1 from public.excerpts where book_id=p_id)
      or exists(select 1 from public.editions where book_id=p_id)
      or exists(select 1 from public.homepage_selections where book_id=p_id)
    ) then raise exception 'book has dependencies' using errcode='23503'; end if;
    if (v_book.deleted_at is not null)=p_recycled then raise exception 'invalid recycle state' using errcode='22023'; end if;
    update public.books set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_book;
    v_snapshot:=jsonb_build_object('record',to_jsonb(v_book),'author_ids',(select coalesce(jsonb_agg(author_id order by position),'[]'::jsonb) from public.book_authors where book_id=p_id)); v_revision:=v_book.revision;
  elsif p_entity_type = 'edition' then
    select * into v_edition from public.editions where id=p_id for update;
    if not found then raise exception 'edition not found' using errcode='P0002'; end if;
    if v_edition.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if p_recycled and exists(select 1 from public.excerpts where edition_id=p_id) then raise exception 'edition has dependencies' using errcode='23503'; end if;
    if (v_edition.deleted_at is not null)=p_recycled then raise exception 'invalid recycle state' using errcode='22023'; end if;
    update public.editions set deleted_at=case when p_recycled then now() else null end where id=p_id and revision=p_expected_revision returning * into v_edition;
    v_snapshot:=to_jsonb(v_edition); v_revision:=v_edition.revision;
  elsif p_entity_type = 'topic' then
    select * into v_topic from public.topics where id=p_id for update;
    if not found then raise exception 'topic not found' using errcode='P0002'; end if;
    if v_topic.revision<>p_expected_revision then raise exception 'stale revision' using errcode='40001'; end if;
    if p_recycled and (
      exists(select 1 from public.excerpt_topics where topic_id=p_id)
      or exists(select 1 from public.homepage_selections where topic_id=p_id)
    ) then raise exception 'topic has dependencies' using errcode='23503'; end if;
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

revoke all on function private.admin_record_source_revision(text,uuid,bigint,jsonb) from public,anon;
revoke all on function private.admin_record_slug_redirect(text,text) from public,anon;
grant execute on function private.admin_record_source_revision(text,uuid,bigint,jsonb) to authenticated;
grant execute on function private.admin_record_slug_redirect(text,text) to authenticated;

revoke all on function public.admin_save_author(uuid,bigint,text,text,integer,integer,text,text) from public,anon;
revoke all on function public.admin_save_book(uuid,bigint,text,text,text,public.work_type,integer,text,text,uuid[]) from public,anon;
revoke all on function public.admin_save_edition(uuid,bigint,uuid,text,text,text,integer,text,text) from public,anon;
revoke all on function public.admin_save_topic(uuid,bigint,text,text,text) from public,anon;
revoke all on function public.admin_set_source_recycled(text,uuid,bigint,boolean) from public,anon;
grant execute on function public.admin_save_author(uuid,bigint,text,text,integer,integer,text,text) to authenticated;
grant execute on function public.admin_save_book(uuid,bigint,text,text,text,public.work_type,integer,text,text,uuid[]) to authenticated;
grant execute on function public.admin_save_edition(uuid,bigint,uuid,text,text,text,integer,text,text) to authenticated;
grant execute on function public.admin_save_topic(uuid,bigint,text,text,text) to authenticated;
grant execute on function public.admin_set_source_recycled(text,uuid,bigint,boolean) to authenticated;

insert into private.schema_migrations(version,description)
values('20261130040100','source record management transactions')
on conflict(version) do nothing;

commit;
