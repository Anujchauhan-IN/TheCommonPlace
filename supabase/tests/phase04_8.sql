-- Manual, transaction-scoped Phase 04.8 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261202040910_bulk_recycle_restore.sql.
-- Fixtures are uniquely marked, inserted inside the transaction, and the final ROLLBACK is mandatory. Both final counts must be 0.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('phase04_8.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_8.session_id',gen_random_uuid()::text,true);
select set_config('phase04_8.saved_id',gen_random_uuid()::text,true);
select set_config('phase04_8.new_id',gen_random_uuid()::text,true);
select set_config('phase04_8.live_id',gen_random_uuid()::text,true);
select set_config('phase04_8.placed_id',gen_random_uuid()::text,true);
select set_config('phase04_8.book_id',gen_random_uuid()::text,true);
select set_config('phase04_8.edition_id',gen_random_uuid()::text,true);
select set_config('phase04_8.topic_id',gen_random_uuid()::text,true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_8.admin_id')::uuid and enabled) then
    raise exception 'phase04_8.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261202040910') then
    raise exception 'Phase 04.8 migration tracking row is missing';
  end if;
end $$;

do $$
declare signature text;
begin
  foreach signature in array array['public.admin_bulk_recycle(jsonb,uuid)','public.admin_bulk_restore(jsonb,uuid)'] loop
    if has_function_privilege('anon',signature,'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on %',signature; end if;
    if not has_function_privilege('authenticated',signature,'EXECUTE') then raise exception 'authenticated is missing EXECUTE on %',signature; end if;
  end loop;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_8.admin_id')::uuid,current_setting('phase04_8.session_id')::uuid,now()+interval '30 minutes');

insert into public.excerpts(id,slug,body,status) values
  (current_setting('phase04_8.saved_id')::uuid,'phase048-saved','Phase048 saved draft','draft'),
  (current_setting('phase04_8.new_id')::uuid,'phase048-new','Phase048 new draft','draft'),
  (current_setting('phase04_8.placed_id')::uuid,'phase048-placed','Phase048 placed draft','draft');
insert into public.excerpts(id,slug,body,status,publish_at,first_published_at) values
  (current_setting('phase04_8.live_id')::uuid,'phase048-live','Phase048 live passage','published',now()-interval '1 day',now()-interval '1 day');
insert into public.content_revisions(entity_type,entity_id,revision,snapshot,actor_id)
values('excerpt',current_setting('phase04_8.saved_id')::uuid,1,'{"excerpt":{}}'::jsonb,current_setting('phase04_8.admin_id')::uuid);
insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision)
select id,'{"schema":1,"body":"Phase048 working text"}'::jsonb,revision,nextval('private.working_draft_revision_seq')
from public.excerpts where id in (current_setting('phase04_8.saved_id')::uuid,current_setting('phase04_8.new_id')::uuid);
insert into public.books(id,slug,title,deleted_at) values(current_setting('phase04_8.book_id')::uuid,'phase048-book','Phase048 Book',now());
insert into public.editions(id,book_id,title,deleted_at) values(current_setting('phase04_8.edition_id')::uuid,current_setting('phase04_8.book_id')::uuid,'Phase048 Edition',now());
insert into public.topics(id,slug,name,deleted_at) values(current_setting('phase04_8.topic_id')::uuid,'phase048-topic','Phase048 Topic',now());
do $$
declare v_section uuid;
begin
  select id into v_section from public.homepage_sections order by position limit 1;
  if v_section is not null then
    insert into public.homepage_selections(section_id,position,excerpt_id) values(v_section,9998,current_setting('phase04_8.placed_id')::uuid);
  end if;
end $$;

-- Anonymous, non-administrator, AAL1 and inactive-session callers are denied.
set local role anon;
do $$
begin
  begin perform public.admin_bulk_recycle('[]',gen_random_uuid()); raise exception 'anonymous bulk recycle unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin perform public.admin_bulk_restore('[]',gen_random_uuid()); raise exception 'anonymous bulk restore unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('phase04_8.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_8.session_id')),
    jsonb_build_object('sub',current_setting('phase04_8.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    begin perform public.admin_bulk_recycle('[]',gen_random_uuid()); raise exception 'unauthorized bulk recycle unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    begin perform public.admin_bulk_restore('[]',gen_random_uuid()); raise exception 'unauthorized bulk restore unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_8.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_8.session_id')
)::text,true);
set local role authenticated;

-- Bulk recycling: limits, atomic rejection, working text kept, audited once, safe to repeat.
do $$
declare
  v_saved uuid := current_setting('phase04_8.saved_id')::uuid; v_new uuid := current_setting('phase04_8.new_id')::uuid;
  v_live uuid := current_setting('phase04_8.live_id')::uuid; v_placed uuid := current_setting('phase04_8.placed_id')::uuid;
  good jsonb; bad jsonb; many jsonb; v_op uuid := gen_random_uuid(); n integer;
begin
  select jsonb_agg(jsonb_build_object('type','excerpt','id',e.id,'revision',e.revision,'draft_revision',w.draft_revision,'state','draft') order by e.slug) into good
  from public.excerpts e join public.excerpt_working_drafts w on w.excerpt_id=e.id where e.id in (v_saved,v_new);

  select jsonb_agg(jsonb_build_object('type','author','id',gen_random_uuid(),'revision',1)) into many from generate_series(1,101);
  begin perform public.admin_bulk_recycle(many,gen_random_uuid()); raise exception '101 records unexpectedly accepted';
  exception when invalid_parameter_value then null; end;
  begin perform public.admin_bulk_recycle('[]',gen_random_uuid()); raise exception 'an empty selection unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;
  begin perform public.admin_bulk_recycle(good || jsonb_build_array(good->0),gen_random_uuid()); raise exception 'a duplicate unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;

  -- One stale working draft, one published record and one placed record each reject the whole selection.
  bad := jsonb_set(good,'{1,draft_revision}',to_jsonb((good->1->>'draft_revision')::bigint+1000));
  begin perform public.admin_bulk_recycle(bad,gen_random_uuid()); raise exception 'a stale working draft unexpectedly succeeded';
  exception when serialization_failure then null; end;
  bad := jsonb_set(good,'{0,revision}',to_jsonb((good->0->>'revision')::bigint+1));
  begin perform public.admin_bulk_recycle(bad,gen_random_uuid()); raise exception 'a stale revision unexpectedly succeeded';
  exception when serialization_failure then null; end;
  bad := good || jsonb_build_array((select jsonb_build_object('type','excerpt','id',id,'revision',revision,'state','draft') from public.excerpts where id=v_live));
  begin perform public.admin_bulk_recycle(bad,gen_random_uuid()); raise exception 'a changed publication state unexpectedly succeeded';
  exception when serialization_failure then null; end;
  if exists(select 1 from public.homepage_selections where excerpt_id=v_placed) then
    bad := good || jsonb_build_array((select jsonb_build_object('type','excerpt','id',id,'revision',revision,'state','draft') from public.excerpts where id=v_placed));
    begin perform public.admin_bulk_recycle(bad,gen_random_uuid()); raise exception 'a placed draft unexpectedly succeeded';
    exception when foreign_key_violation then null; end;
  end if;
  if exists(select 1 from public.excerpts where slug::text like 'phase048-%' and deleted_at is not null) then raise exception 'a rejected selection changed a record'; end if;

  n := public.admin_bulk_recycle(good,v_op);
  if n <> 2 or (select count(*) from public.excerpts where id in (v_saved,v_new) and deleted_at is not null and status='draft') <> 2 then raise exception 'bulk recycle result is wrong'; end if;
  if (select count(*) from public.excerpt_working_drafts w join public.excerpts e on e.id=w.excerpt_id
      where e.id in (v_saved,v_new) and w.base_revision=e.revision and w.snapshot->>'body'='Phase048 working text') <> 2 then raise exception 'working text was lost or detached'; end if;
  if public.admin_bulk_recycle(good,v_op) <> 2 then raise exception 'a retried request failed'; end if;
  begin perform public.admin_bulk_recycle(jsonb_build_array(good->0),v_op); raise exception 'a reused identifier unexpectedly succeeded';
  exception when invalid_parameter_value then null; end;
  begin perform public.admin_bulk_recycle(good,gen_random_uuid()); raise exception 'recycling recycled records unexpectedly succeeded';
  exception when serialization_failure then null; end;
  if (select count(*) from public.admin_activity where action='bulk.recycled' and entity_id=v_op and metadata->>'count'='2') <> 1 then raise exception 'bulk audit is wrong'; end if;
  if (select count(*) from public.admin_activity where action='excerpt.recycled' and entity_id in (v_saved,v_new)) <> 2 then raise exception 'per-record audit is wrong'; end if;
end $$;

-- Published excerpts and sources: referenced sources reject the whole selection; nothing stays public.
do $$
declare
  v_pub uuid := gen_random_uuid(); v_author uuid := gen_random_uuid(); v_used uuid := gen_random_uuid(); v_topic uuid := gen_random_uuid(); v_book uuid := gen_random_uuid();
  good jsonb; r public.excerpts; v_detail text;
begin
  reset role;
  insert into public.authors(id,slug,name) values(v_author,'phase048-free-author','Phase048 Free'),(v_used,'phase048-used-author','Phase048 Used');
  insert into public.topics(id,slug,name) values(v_topic,'phase048-free-topic','Phase048 Free Topic');
  insert into public.books(id,slug,title) values(v_book,'phase048-free-book','Phase048 Free Book');
  insert into public.excerpts(id,slug,body,status,publish_at,first_published_at,author_id) values(v_pub,'phase048-pub','Phase048 public','published',now()-interval '1 day',now()-interval '1 day',v_used);
  set local role authenticated;
  select jsonb_agg(item) into good from (
    select jsonb_build_object('type','excerpt','id',id,'revision',revision,'state','published') as item from public.excerpts where id=v_pub
    union all select jsonb_build_object('type','author','id',id,'revision',revision) from public.authors where id=v_author
    union all select jsonb_build_object('type','book','id',id,'revision',revision) from public.books where id=v_book
    union all select jsonb_build_object('type','topic','id',id,'revision',revision) from public.topics where id=v_topic
  ) s;
  begin
    perform public.admin_bulk_recycle(good || (select jsonb_build_array(jsonb_build_object('type','author','id',id,'revision',revision)) from public.authors where id=v_used),gen_random_uuid());
    raise exception 'a referenced author unexpectedly recycled';
  exception when foreign_key_violation then
    get stacked diagnostics v_detail = pg_exception_detail;
    if v_detail is distinct from v_used::text then raise exception 'the refused record was not identified'; end if;
  end;
  if exists(select 1 from public.excerpts where id=v_pub and deleted_at is not null) or exists(select 1 from public.topics where id=v_topic and deleted_at is not null) then raise exception 'a rejected selection changed a record'; end if;
  if public.admin_bulk_recycle(good,gen_random_uuid()) <> 4 then raise exception 'mixed recycle count is wrong'; end if;
  select * into r from public.excerpts where id=v_pub;
  if r.deleted_at is null or r.status <> 'unpublished' or private.excerpt_is_visible(r) then raise exception 'a recycled published excerpt is wrong'; end if;
  if (select count(*) from public.authors where id=v_author and deleted_at is not null) + (select count(*) from public.books where id=v_book and deleted_at is not null)
    + (select count(*) from public.topics where id=v_topic and deleted_at is not null) <> 3 then raise exception 'sources were not recycled'; end if;
end $$;

-- Bulk restoration: atomic, revision-checked, dependency-checked, never publishes, audited, safe to repeat.
do $$
declare
  v_saved uuid := current_setting('phase04_8.saved_id')::uuid; v_new uuid := current_setting('phase04_8.new_id')::uuid; v_live uuid := current_setting('phase04_8.live_id')::uuid;
  v_book uuid := current_setting('phase04_8.book_id')::uuid; v_edition uuid := current_setting('phase04_8.edition_id')::uuid; v_topic uuid := current_setting('phase04_8.topic_id')::uuid;
  good jsonb; edition_only jsonb; v_op uuid := gen_random_uuid(); r public.excerpts;
begin
  r := public.admin_recycle_excerpt(v_live,(select revision from public.excerpts where id=v_live),'published',gen_random_uuid());
  select jsonb_agg(item) into good from (
    select jsonb_build_object('type','excerpt','id',id,'revision',revision) as item from public.excerpts where id in (v_saved,v_new,v_live)
    union all select jsonb_build_object('type','book','id',id,'revision',revision) from public.books where id=v_book
    union all select jsonb_build_object('type','edition','id',id,'revision',revision) from public.editions where id=v_edition
    union all select jsonb_build_object('type','topic','id',id,'revision',revision) from public.topics where id=v_topic
  ) s;
  select jsonb_build_array(jsonb_build_object('type','edition','id',id,'revision',revision)) into edition_only from public.editions where id=v_edition;

  begin perform public.admin_bulk_restore(edition_only,gen_random_uuid()); raise exception 'an edition without its book unexpectedly restored';
  exception when foreign_key_violation then null; end;
  begin perform public.admin_bulk_restore(good || jsonb_build_array(jsonb_build_object('type','author','id',gen_random_uuid(),'revision',1)),gen_random_uuid()); raise exception 'a missing record unexpectedly succeeded';
  exception when serialization_failure then null; end;
  begin perform public.admin_bulk_restore(jsonb_set(good,'{0,revision}',to_jsonb((good->0->>'revision')::bigint+1)),gen_random_uuid()); raise exception 'a stale revision unexpectedly succeeded';
  exception when serialization_failure then null; end;
  if (select count(*) from public.excerpts where id in (v_saved,v_new,v_live) and deleted_at is null) <> 0
    or exists(select 1 from public.editions where id=v_edition and deleted_at is null) then raise exception 'a rejected restore changed a record'; end if;

  if public.admin_bulk_restore(good,v_op) <> 6 then raise exception 'bulk restore count is wrong'; end if;
  if (select count(*) from public.excerpts where id in (v_saved,v_new) and deleted_at is null and status='draft' and publish_at is null) <> 2 then raise exception 'restored drafts are wrong'; end if;
  select * into r from public.excerpts where id=v_live;
  if r.deleted_at is not null or r.status <> 'unpublished' or private.excerpt_is_visible(r) then raise exception 'bulk restore published a record'; end if;
  if exists(select 1 from public.books where id=v_book and deleted_at is not null) or exists(select 1 from public.editions where id=v_edition and deleted_at is not null)
    or exists(select 1 from public.topics where id=v_topic and deleted_at is not null) then raise exception 'sources were not restored'; end if;
  if public.admin_bulk_restore(good,v_op) <> 6 then raise exception 'a retried restore failed'; end if;
  if (select count(*) from public.admin_activity where action='bulk.restored' and entity_id=v_op) <> 1 then raise exception 'bulk audit is wrong'; end if;
end $$;
reset role;

-- Bulk recycling scheduled excerpts cancels the pending publication; bulk restoration never reschedules.
insert into public.excerpts(id,slug,body,status,publish_at,first_published_at)
select gen_random_uuid(), v.slug, 'Phase048 scheduled passage', 'scheduled', now()+interval '3 days', v.first
from (values
  ('phase048-s-new', now()+interval '3 days'),
  ('phase048-s-before', now()-interval '9 days')
) v(slug,first);
insert into public.excerpt_working_drafts(excerpt_id,snapshot,base_revision,draft_revision)
select id,'{"schema":1,"body":"Phase048 pending change"}'::jsonb,revision,nextval('private.working_draft_revision_seq') from public.excerpts where slug::text like 'phase048-s-%';
set local role authenticated;
do $$
declare
  good jsonb; back jsonb; r public.excerpts; v_first timestamptz := now()-interval '9 days';
begin
  select jsonb_agg(jsonb_build_object('type','excerpt','id',e.id,'revision',e.revision,'draft_revision',w.draft_revision,'state','scheduled')) into good
  from public.excerpts e join public.excerpt_working_drafts w on w.excerpt_id=e.id where e.slug::text like 'phase048-s-%';
  if jsonb_array_length(good) <> 2 then raise exception 'scheduled fixtures are missing'; end if;
  begin perform public.admin_bulk_recycle(jsonb_set(good,'{1,state}','"published"'),gen_random_uuid()); raise exception 'a wrong scheduled state unexpectedly succeeded';
  exception when serialization_failure then null; end;
  if exists(select 1 from public.excerpts where slug::text like 'phase048-s-%' and (deleted_at is not null or status <> 'scheduled' or publish_at is null)) then raise exception 'a rejected selection changed a schedule'; end if;

  if public.admin_bulk_recycle(good,gen_random_uuid()) <> 2 then raise exception 'scheduled bulk recycle count is wrong'; end if;
  for r in select * from public.excerpts where slug::text like 'phase048-s-%' loop
    if r.deleted_at is null or r.status <> 'unpublished' or private.excerpt_is_visible(r) or r.body <> 'Phase048 scheduled passage' then raise exception 'scheduled recycle result is wrong for %',r.slug; end if;
    if r.slug::text='phase048-s-new' and (r.publish_at is not null or r.first_published_at is not null) then raise exception 'a never-live schedule was not cancelled'; end if;
    if r.slug::text='phase048-s-before' and (r.publish_at is distinct from v_first or r.first_published_at is distinct from v_first) then raise exception 'a pending schedule was kept or history lost'; end if;
    if not exists(select 1 from public.excerpt_working_drafts where excerpt_id=r.id and base_revision=r.revision and snapshot->>'body'='Phase048 pending change') then raise exception 'working draft lost or detached for %',r.slug; end if;
  end loop;

  select jsonb_agg(jsonb_build_object('type','excerpt','id',id,'revision',revision)) into back from public.excerpts where slug::text like 'phase048-s-%';
  if public.admin_bulk_restore(back,gen_random_uuid()) <> 2 then raise exception 'scheduled bulk restore count is wrong'; end if;
  for r in select * from public.excerpts where slug::text like 'phase048-s-%' loop
    if r.deleted_at is not null or r.status <> 'unpublished' or private.excerpt_is_visible(r)
      or private.excerpt_effective_state(r.status,r.publish_at,r.deleted_at) <> 'unpublished' or r.publish_at > now() then raise exception 'restore published or rescheduled %',r.slug; end if;
    if r.slug::text='phase048-s-new' and r.publish_at is not null then raise exception 'restore brought back a cancelled schedule'; end if;
    if not exists(select 1 from public.excerpt_working_drafts where excerpt_id=r.id and base_revision=r.revision) then raise exception 'restore detached the working draft for %',r.slug; end if;
  end loop;
end $$;
reset role;

rollback;

select
  (select count(*) from public.excerpts where slug::text like 'phase048-%') as leftover_excerpts,
  (select count(*) from public.books where slug::text like 'phase048-%') + (select count(*) from public.authors where slug::text like 'phase048-%') + (select count(*) from public.topics where slug::text like 'phase048-%')
    + (select count(*) from public.editions where title like 'Phase048%') as leftover_sources;
