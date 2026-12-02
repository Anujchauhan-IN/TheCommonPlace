-- Manual, transaction-scoped Phase 04.7 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261202040810_recycle_bin.sql.
-- Every fixture is uniquely identified and the final ROLLBACK is mandatory. Fixtures are inserted by the connection owner inside the transaction.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('phase04_7.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_7.session_id',gen_random_uuid()::text,true);
select set_config('phase04_7.non_admin_id',gen_random_uuid()::text,true);
select set_config('phase04_7.live_id',gen_random_uuid()::text,true);
select set_config('phase04_7.draft_id',gen_random_uuid()::text,true);
select set_config('phase04_7.held_id',gen_random_uuid()::text,true);
select set_config('phase04_7.author_id',gen_random_uuid()::text,true);
select set_config('phase04_7.author2_id',gen_random_uuid()::text,true);
select set_config('phase04_7.book_id',gen_random_uuid()::text,true);
select set_config('phase04_7.edition_id',gen_random_uuid()::text,true);
select set_config('phase04_7.topic_id',gen_random_uuid()::text,true);
select set_config('phase04_7.active_id',gen_random_uuid()::text,true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_7.admin_id')::uuid and enabled) then
    raise exception 'phase04_7.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261202040810') then
    raise exception 'Phase 04.7 migration tracking row is missing';
  end if;
end $$;

do $$
declare signature text;
begin
  foreach signature in array array[
    'public.admin_recycle_excerpt(uuid,bigint,text,uuid)','public.admin_recycle_bin(text,text,integer,integer)','public.admin_restore_excerpt(uuid,bigint,uuid)','public.admin_purge_recycled(text,uuid,bigint,text,uuid)'
  ] loop
    if has_function_privilege('anon',signature,'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on %',signature; end if;
    if not has_function_privilege('authenticated',signature,'EXECUTE') then raise exception 'authenticated is missing EXECUTE on %',signature; end if;
  end loop;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_7.admin_id')::uuid,current_setting('phase04_7.session_id')::uuid,now()+interval '30 minutes');

-- Fixtures: a recycled published excerpt (with a revision and a working draft), a recycled draft, a recycled excerpt held by the homepage,
-- recycled sources (one referenced), an active excerpt, and unrelated active records that must survive.
insert into public.authors(id,slug,name,deleted_at) values
  (current_setting('phase04_7.author_id')::uuid,'phase047-author','Phase047 Author',now()),
  (current_setting('phase04_7.author2_id')::uuid,'phase047-author-held','Phase047 Held Author',now());
insert into public.books(id,slug,title,deleted_at) values(current_setting('phase04_7.book_id')::uuid,'phase047-book','Phase047 Book',now());
insert into public.editions(id,book_id,title,deleted_at) values(current_setting('phase04_7.edition_id')::uuid,current_setting('phase04_7.book_id')::uuid,'Phase047 Edition',now());
insert into public.topics(id,slug,name,deleted_at) values(current_setting('phase04_7.topic_id')::uuid,'phase047-topic','Phase047 Topic',now());
insert into public.book_authors(book_id,author_id,position) values(current_setting('phase04_7.book_id')::uuid,current_setting('phase04_7.author_id')::uuid,0);
insert into public.excerpts(id,slug,body,status,publish_at,first_published_at,deleted_at) values
  (current_setting('phase04_7.live_id')::uuid,'phase047-live','Phase047 live passage','published',now()-interval '2 days',now()-interval '2 days',now()-interval '1 hour'),
  (current_setting('phase04_7.draft_id')::uuid,'phase047-draft','Phase047 draft passage','draft',null,null,now()-interval '2 hours'),
  (current_setting('phase04_7.held_id')::uuid,'phase047-held','Phase047 held passage','draft',null,null,now()-interval '3 hours');
insert into public.excerpts(id,slug,body,status,author_id) values(current_setting('phase04_7.active_id')::uuid,'phase047-active','Phase047 active','draft',current_setting('phase04_7.author2_id')::uuid);
insert into public.excerpt_topics(excerpt_id,topic_id) values(current_setting('phase04_7.live_id')::uuid,current_setting('phase04_7.topic_id')::uuid);
insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision)
select id,'{"schema":1,"body":"Phase047 working text","title":"Phase047 Working"}'::jsonb,revision,nextval('private.working_draft_revision_seq') from public.excerpts where id=current_setting('phase04_7.live_id')::uuid;
insert into public.content_revisions(entity_type,entity_id,revision,snapshot,actor_id)
values('excerpt',current_setting('phase04_7.live_id')::uuid,1,'{"excerpt":{}}'::jsonb,current_setting('phase04_7.admin_id')::uuid);
do $$
declare v_section uuid;
begin
  select id into v_section from public.homepage_sections order by position limit 1;
  if v_section is not null then
    insert into public.homepage_selections(section_id,position,excerpt_id) values(v_section,9999,current_setting('phase04_7.held_id')::uuid);
  end if;
end $$;

-- Anonymous, non-administrator, AAL1 and inactive-session callers are denied.
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  begin perform * from public.admin_recycle_bin('',null,20,0); raise exception 'anonymous listing unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_recycle_excerpt(gen_random_uuid(),1,'published',gen_random_uuid()); raise exception 'anonymous recycle unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_restore_excerpt(gen_random_uuid(),1,gen_random_uuid()); raise exception 'anonymous restore unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_purge_recycled('topic',gen_random_uuid(),1,'DELETE',gen_random_uuid()); raise exception 'anonymous purge unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

do $$
declare claims jsonb; n integer;
begin
  foreach claims in array array[
    jsonb_build_object('sub',current_setting('phase04_7.non_admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('phase04_7.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_7.session_id')),
    jsonb_build_object('sub',current_setting('phase04_7.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    select count(*) into n from public.admin_recycle_bin('',null,100,0);
    if n <> 0 then raise exception 'an unauthorized caller listed the recycle bin'; end if;
    begin perform public.admin_recycle_excerpt(gen_random_uuid(),1,'published',gen_random_uuid()); raise exception 'unauthorized recycle unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    begin perform public.admin_restore_excerpt(gen_random_uuid(),1,gen_random_uuid()); raise exception 'unauthorized restore unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    begin perform public.admin_purge_recycled('topic',gen_random_uuid(),1,'DELETE',gen_random_uuid()); raise exception 'unauthorized purge unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_7.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_7.session_id')
)::text,true);
set local role authenticated;

-- Listing: all five types, search, type filter, working text as label, blockers, no active records.
do $$
declare r record; n integer;
begin
  select count(*) into n from public.admin_recycle_bin('Phase047',null,100,0);
  if n <> 8 then raise exception 'expected 8 recycled fixtures, found %',n; end if;
  if exists(select 1 from public.admin_recycle_bin('Phase047',null,100,0) where entity_type='excerpt' and detail='phase047-active') then raise exception 'an active record is listed'; end if;
  select count(distinct entity_type) into n from public.admin_recycle_bin('Phase047',null,100,0);
  if n <> 5 then raise exception 'not every record type is listed'; end if;
  select * into r from public.admin_recycle_bin('phase047-live','excerpt',20,0);
  if r.label <> 'Phase047 Working' or r.total <> 1 then raise exception 'excerpt label or total is wrong (%)',r.label; end if;
  select * into r from public.admin_recycle_bin('Phase047 Author',null,20,0) where id=current_setting('phase04_7.author_id')::uuid;
  if r.blockers <> 1 then raise exception 'author blockers should be 1 (book link), found %',r.blockers; end if;
  select count(*) into n from public.admin_recycle_bin('PHASE047 edition','edition',20,0);
  if n <> 1 then raise exception 'case-insensitive search or type filter failed'; end if;
  select count(*) into n from public.admin_recycle_bin('100%_',null,20,0);
  if n <> 0 then raise exception 'wildcards must match literally'; end if;
  if (select count(*) from public.admin_recycle_bin('Phase047',null,3,0)) <> 3 or (select total from public.admin_recycle_bin('Phase047',null,3,0) limit 1) <> 8 then raise exception 'paging is wrong'; end if;
  if (select deleted_at from public.admin_recycle_bin('Phase047',null,1,0)) < (select deleted_at from public.admin_recycle_bin('Phase047',null,100,0) order by deleted_at limit 1) then raise exception 'order is wrong'; end if;
end $$;

-- Restoring an excerpt: stays non-public, keeps working text, revisioned, audited, idempotent, guarded.
do $$
declare
  v_live uuid := current_setting('phase04_7.live_id')::uuid; v_draft uuid := current_setting('phase04_7.draft_id')::uuid;
  r public.excerpts; r2 public.excerpts; v_op uuid := gen_random_uuid(); old_rev bigint; d public.excerpt_working_drafts;
begin
  select revision into old_rev from public.excerpts where id=v_live;
  begin perform public.admin_restore_excerpt(v_live,old_rev+1,gen_random_uuid()); raise exception 'stale restore unexpectedly succeeded';
  exception when serialization_failure then null; end;
  begin perform public.admin_restore_excerpt(current_setting('phase04_7.active_id')::uuid,1,gen_random_uuid()); raise exception 'restoring an active excerpt unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;
  r := public.admin_restore_excerpt(v_live,old_rev,v_op);
  if r.deleted_at is not null or r.status <> 'unpublished' or r.revision <= old_rev then raise exception 'restored excerpt is wrong (%)',r.status; end if;
  if private.excerpt_is_visible(r) then raise exception 'a restored excerpt is public'; end if;
  if r.first_published_at is null then raise exception 'publication history was lost'; end if;
  select * into d from public.excerpt_working_drafts where excerpt_id=v_live;
  if d.snapshot->>'body' <> 'Phase047 working text' or d.base_revision <> r.revision then raise exception 'working draft was lost or detached'; end if;
  if (select action from public.content_revisions where entity_type='excerpt' and entity_id=v_live and revision=r.revision) <> 'restored' then raise exception 'restore revision is not labelled'; end if;
  r2 := public.admin_restore_excerpt(v_live,old_rev,v_op);
  if r2.revision <> r.revision then raise exception 'a retried restore changed the revision'; end if;
  if (select count(*) from public.admin_activity where action='excerpt.restored_from_bin' and entity_id=v_live) <> 1 then raise exception 'audit receipt count is wrong'; end if;
  r := public.admin_restore_excerpt(v_draft,(select revision from public.excerpts where id=v_draft),gen_random_uuid());
  if r.status <> 'draft' or r.deleted_at is not null then raise exception 'a restored draft must stay a draft'; end if;
end $$;

-- Permanent deletion: typed confirmation, recycled only, revision check, dependency protection, atomic and idempotent.
do $$
declare
  v_held uuid := current_setting('phase04_7.held_id')::uuid; v_author uuid := current_setting('phase04_7.author_id')::uuid; v_author2 uuid := current_setting('phase04_7.author2_id')::uuid;
  v_book uuid := current_setting('phase04_7.book_id')::uuid; v_edition uuid := current_setting('phase04_7.edition_id')::uuid; v_topic uuid := current_setting('phase04_7.topic_id')::uuid;
  v_live uuid := current_setting('phase04_7.live_id')::uuid; v_active uuid := current_setting('phase04_7.active_id')::uuid;
  rev bigint; v_op uuid := gen_random_uuid(); result jsonb; others_before bigint; others_after bigint;
begin
  select count(*) into others_before from public.excerpts where slug::text not like 'phase047-%';
  select revision into rev from public.authors where id=v_author;
  begin perform public.admin_purge_recycled('author',v_author,rev,'delete',gen_random_uuid()); raise exception 'a wrong confirmation unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;
  begin perform public.admin_purge_recycled('author',v_author,rev,null,gen_random_uuid()); raise exception 'a missing confirmation unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;
  begin perform public.admin_purge_recycled('author',v_author,rev+1,'DELETE',gen_random_uuid()); raise exception 'a stale revision unexpectedly succeeded';
  exception when serialization_failure then null; end;
  begin perform public.admin_purge_recycled('widget',v_author,rev,'DELETE',gen_random_uuid()); raise exception 'an unknown type unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;
  begin perform public.admin_purge_recycled('excerpt',v_active,1,'DELETE',gen_random_uuid()); raise exception 'deleting an active record unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null; end;
  -- Dependencies protect: an author used by a book, an author used by an active excerpt, a book holding an edition, an excerpt placed on the homepage.
  begin perform public.admin_purge_recycled('author',v_author,rev,'DELETE',gen_random_uuid()); raise exception 'deleting an author used by a book unexpectedly succeeded';
  exception when foreign_key_violation then null; end;
  update public.excerpts set author_id=null where id=v_active;
  begin perform public.admin_purge_recycled('book',v_book,(select revision from public.books where id=v_book),'DELETE',gen_random_uuid()); raise exception 'deleting a book with an edition unexpectedly succeeded';
  exception when foreign_key_violation then null; end;
  if exists(select 1 from public.homepage_selections where excerpt_id=v_held) then
    begin perform public.admin_purge_recycled('excerpt',v_held,(select revision from public.excerpts where id=v_held),'DELETE',gen_random_uuid()); raise exception 'deleting a placed excerpt unexpectedly succeeded';
    exception when foreign_key_violation then null; end;
    if not exists(select 1 from public.excerpts where id=v_held) then raise exception 'a refused deletion removed the excerpt'; end if;
  end if;
  update public.excerpts set author_id=v_author where id=v_active;
  -- A refused deletion changes nothing.
  if not exists(select 1 from public.authors where id=v_author) or not exists(select 1 from public.books where id=v_book) then raise exception 'a refused deletion removed a record'; end if;
  update public.excerpts set author_id=null where id=v_active;

  -- Edition, then book (junction goes with it), then author and topic.
  result := public.admin_purge_recycled('edition',v_edition,(select revision from public.editions where id=v_edition),'DELETE',gen_random_uuid());
  if exists(select 1 from public.editions where id=v_edition) or (result->>'deleted')<>'true' then raise exception 'edition was not deleted'; end if;
  result := public.admin_purge_recycled('book',v_book,(select revision from public.books where id=v_book),'DELETE',v_op);
  if exists(select 1 from public.books where id=v_book) or exists(select 1 from public.book_authors where book_id=v_book) then raise exception 'book or its junction survived'; end if;
  result := public.admin_purge_recycled('book',v_book,1,'DELETE',v_op);
  if (result->>'repeated')<>'true' then raise exception 'a repeated deletion was not recognised'; end if;
  result := public.admin_purge_recycled('author',v_author,(select revision from public.authors where id=v_author),'DELETE',gen_random_uuid());
  if exists(select 1 from public.authors where id=v_author) then raise exception 'author was not deleted'; end if;
  begin perform public.admin_purge_recycled('topic',v_topic,(select revision from public.topics where id=v_topic),'DELETE',gen_random_uuid()); raise exception 'deleting a topic used by an excerpt unexpectedly succeeded';
  exception when foreign_key_violation then null; end;
  -- An excerpt takes its revisions, working draft and topic links with it (it was restored above, so recycle it again first).
  update public.excerpts set deleted_at=now() where id=v_live;
  result := public.admin_purge_recycled('excerpt',v_live,(select revision from public.excerpts where id=v_live),'DELETE',gen_random_uuid());
  if exists(select 1 from public.excerpts where id=v_live) or exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_live)
     or exists(select 1 from public.content_revisions where entity_id=v_live) or exists(select 1 from public.excerpt_topics where excerpt_id=v_live) then raise exception 'an excerpt left related rows behind'; end if;
  result := public.admin_purge_recycled('topic',v_topic,(select revision from public.topics where id=v_topic),'DELETE',gen_random_uuid());
  if exists(select 1 from public.topics where id=v_topic) then raise exception 'topic was not deleted'; end if;
  if (select count(*) from public.admin_activity where action='recycle.purged' and entity_id in (v_edition,v_book,v_author,v_live,v_topic)) <> 5 then raise exception 'deletions were not audited once each'; end if;
  select count(*) into others_after from public.excerpts where slug::text not like 'phase047-%';
  if others_after <> others_before then raise exception 'existing editorial content changed'; end if;
  if not exists(select 1 from public.authors where id=v_author2) then raise exception 'an unrelated record was deleted'; end if;
end $$;
reset role;

-- Recycling published, due, scheduled and unpublished excerpts: leaves the public site, cancels schedules, keeps work and history.
insert into public.excerpts(id,slug,body,status,publish_at,first_published_at)
select gen_random_uuid(), v.slug, 'Phase047 recyclable', v.status::public.publication_status, v.at, v.first
from (values
  ('phase047-r-published','published',now()-interval '1 day',now()-interval '1 day'),
  ('phase047-r-due','scheduled',now()-interval '1 minute',now()-interval '1 minute'),
  ('phase047-r-scheduled','scheduled',now()+interval '3 days',now()+interval '3 days'),
  ('phase047-r-rescheduled','scheduled',now()+interval '3 days',now()-interval '9 days'),
  ('phase047-r-unpublished','unpublished',now()-interval '5 days',now()-interval '5 days')
) v(slug,status,at,first);
insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision)
select id,'{"schema":1,"body":"Phase047 pending change"}'::jsonb,revision,nextval('private.working_draft_revision_seq') from public.excerpts where slug::text like 'phase047-r-%';

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_7.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_7.session_id')
)::text,true);
set local role authenticated;
do $$
declare
  e public.excerpts; r public.excerpts; r2 public.excerpts; back public.excerpts; v_state text; v_op uuid; d public.excerpt_working_drafts; n integer;
begin
  select * into e from public.excerpts where slug::text='phase047-r-published';
  begin perform public.admin_recycle_excerpt(e.id,e.revision+1,'published',gen_random_uuid()); raise exception 'a stale recycle unexpectedly succeeded';
  exception when serialization_failure then null; end;
  begin perform public.admin_recycle_excerpt(e.id,e.revision,'scheduled',gen_random_uuid()); raise exception 'a recycle confirmed for another state unexpectedly succeeded';
  exception when serialization_failure then null; end;
  begin perform public.admin_recycle_excerpt(e.id,e.revision,'draft',gen_random_uuid()); raise exception 'recycling as a draft unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;
  if (select deleted_at from public.excerpts where id=e.id) is not null then raise exception 'a refused recycle changed the excerpt'; end if;

  for e in select * from public.excerpts where slug::text like 'phase047-r-%' loop
    v_state := private.excerpt_effective_state(e.status,e.publish_at,e.deleted_at);
    v_op := gen_random_uuid();
    r := public.admin_recycle_excerpt(e.id,e.revision,v_state,v_op);
    if r.deleted_at is null or r.status <> 'unpublished' or private.excerpt_is_visible(r) or r.revision <> e.revision+1 then raise exception 'recycle result is wrong for %',e.slug; end if;
    if r.body <> e.body then raise exception 'recycling applied working changes for %',e.slug; end if;
    if e.slug::text='phase047-r-scheduled' and (r.publish_at is not null or r.first_published_at is not null) then raise exception 'a never-live schedule was not cancelled'; end if;
    if e.slug::text='phase047-r-rescheduled' and (r.publish_at <> e.first_published_at or r.first_published_at <> e.first_published_at) then raise exception 'a pending schedule was kept or history lost'; end if;
    if e.slug::text in ('phase047-r-published','phase047-r-due') and (r.publish_at <> e.publish_at or r.first_published_at <> e.first_published_at) then raise exception 'publication times were lost for %',e.slug; end if;
    select * into d from public.excerpt_working_drafts where excerpt_id=e.id;
    if d.snapshot->>'body' <> 'Phase047 pending change' or d.base_revision <> r.revision then raise exception 'working draft lost or detached for %',e.slug; end if;
    if (select action from public.content_revisions where entity_type='excerpt' and entity_id=e.id and revision=r.revision) <> 'recycled' then raise exception 'history entry missing for %',e.slug; end if;
    r2 := public.admin_recycle_excerpt(e.id,e.revision,v_state,v_op);
    if r2.revision <> r.revision then raise exception 'a retried recycle changed the excerpt'; end if;
    if (select count(*) from public.admin_activity where action='excerpt.recycled' and entity_id=e.id) <> 1 then raise exception 'audit count is wrong for %',e.slug; end if;
    back := public.admin_restore_excerpt(e.id,r.revision,gen_random_uuid());
    if back.status <> 'unpublished' or private.excerpt_is_visible(back) or private.excerpt_effective_state(back.status,back.publish_at,back.deleted_at) <> 'unpublished' then raise exception 'restore published or rescheduled %',e.slug; end if;
    select count(*) into n from public.content_revisions where entity_type='excerpt' and entity_id=e.id;
    if n <> 2 then raise exception 'history was not preserved for %',e.slug; end if;
  end loop;
end $$;
reset role;

rollback;

select
  (select count(*) from public.excerpts where slug::text like 'phase047-%') as leftover_excerpts,
  (select count(*) from public.authors where slug::text like 'phase047-%') + (select count(*) from public.books where slug::text like 'phase047-%')
    + (select count(*) from public.topics where slug::text like 'phase047-%') + (select count(*) from public.editions where title like 'Phase047%') as leftover_sources;
