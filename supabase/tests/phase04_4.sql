-- Manual, transaction-scoped Phase 04.4 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261201040410_excerpt_working_drafts.sql.
-- Every fixture is uniquely identified and the final ROLLBACK is mandatory.
-- Sequence values consumed by this script are not returned by ROLLBACK; gaps are harmless.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('phase04_4.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_4.session_id',gen_random_uuid()::text,true);
select set_config('phase04_4.non_admin_id',gen_random_uuid()::text,true);
select set_config('phase04_4.new_id',gen_random_uuid()::text,true);
select set_config('phase04_4.direct_id',gen_random_uuid()::text,true);
select set_config('phase04_4.deleted_id',gen_random_uuid()::text,true);
select set_config('phase04_4.live_id',gen_random_uuid()::text,true);
select set_config('phase04_4.due_id',gen_random_uuid()::text,true);
select set_config('phase04_4.atomic_id',gen_random_uuid()::text,true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_4.admin_id')::uuid and enabled) then
    raise exception 'phase04_4.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261201040410') then
    raise exception 'Phase 04.4 migration tracking row is missing';
  end if;
end $$;

do $$
declare signature text;
begin
  foreach signature in array array[
    'public.admin_save_working_draft(uuid,bigint,bigint,jsonb,uuid)',
    'public.admin_commit_working_draft(uuid,bigint,bigint,uuid,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text,public.excerpt_classification,text,text)',
    'public.admin_discard_working_draft(uuid,bigint)',
    'public.admin_delete_new_draft(uuid,bigint)'
  ] loop
    if has_function_privilege('anon',signature,'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on %',signature; end if;
    if not has_function_privilege('authenticated',signature,'EXECUTE') then raise exception 'authenticated is missing EXECUTE on %',signature; end if;
  end loop;
  if has_sequence_privilege('anon','private.working_draft_revision_seq','USAGE') then raise exception 'anon unexpectedly has sequence usage'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_4.admin_id')::uuid,current_setting('phase04_4.session_id')::uuid,now()+interval '30 minutes');

-- Anonymous, non-administrator, AAL1 and inactive-session callers are denied.
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  begin
    perform public.admin_save_working_draft(gen_random_uuid(),null,null,'{"schema":1,"body":"Denied"}',gen_random_uuid());
    raise exception 'anonymous draft save unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.excerpt_working_drafts;
    raise exception 'anonymous working-draft read unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',current_setting('phase04_4.non_admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('phase04_4.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_4.session_id')),
    jsonb_build_object('sub',current_setting('phase04_4.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    begin
      perform public.admin_save_working_draft(gen_random_uuid(),null,null,'{"schema":1,"body":"Denied"}',gen_random_uuid());
      raise exception 'unauthorized draft save unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.admin_discard_working_draft(gen_random_uuid(),null);
      raise exception 'unauthorized discard unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.admin_delete_new_draft(gen_random_uuid(),null);
      raise exception 'unauthorized delete unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.admin_commit_working_draft(gen_random_uuid(),null,null,gen_random_uuid(),'phase044-denied-'||gen_random_uuid(),null,'Denied',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
      raise exception 'unauthorized commit unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_4.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_4.session_id')
)::text,true);
set local role authenticated;

-- Creation, retries, ordering, commit and discard.
do $$
declare
  v_id uuid := current_setting('phase04_4.new_id')::uuid;
  v_create uuid := gen_random_uuid();
  v_save uuid := gen_random_uuid();
  v_commit uuid := gen_random_uuid();
  v_first jsonb := '{"schema":1,"body":"First — Καλημέρα","title":""}';
  v_second jsonb := '{"schema":1,"body":"Second\n\nParagraph","title":"Draft title"}';
  v_third jsonb := '{"schema":1,"body":"Third","title":""}';
  a public.excerpt_working_drafts;
  b public.excerpt_working_drafts;
  c public.excerpt_working_drafts;
  r public.excerpts;
  n bigint;
begin
  a := public.admin_save_working_draft(v_id,null,null,v_first,v_create);
  b := public.admin_save_working_draft(v_id,null,null,v_first,v_create);
  if a.draft_revision <> b.draft_revision then raise exception 'retried creation changed the draft'; end if;
  select * into r from public.excerpts where id=v_id;
  if r.status <> 'draft' or r.revision <> 1 or r.slug <> 'excerpt-'||replace(v_id::text,'-','') then raise exception 'provisional row is wrong'; end if;
  if (select count(*) from public.excerpts where id=v_id) <> 1 then raise exception 'duplicate excerpt created'; end if;

  begin
    perform public.admin_save_working_draft(v_id,null,null,v_second,v_create);
    raise exception 'reused mutation with other content unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  b := public.admin_save_working_draft(v_id,1,a.draft_revision,v_second,v_save);
  c := public.admin_save_working_draft(v_id,1,a.draft_revision,v_second,v_save);
  if b.draft_revision <= a.draft_revision or c.draft_revision <> b.draft_revision then raise exception 'save retry or ordering failed'; end if;
  begin
    perform public.admin_save_working_draft(v_id,1,a.draft_revision,v_third,gen_random_uuid());
    raise exception 'stale draft save unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_save_working_draft(v_id,null,null,v_third,gen_random_uuid());
    raise exception 'second creation unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  if (select snapshot from public.excerpt_working_drafts where excerpt_id=v_id) <> v_second then raise exception 'a rejected save changed the draft'; end if;
  if (select body from public.excerpts where id=v_id) <> v_first->>'body' then raise exception 'autosave changed the excerpt row'; end if;
  if exists(select 1 from public.content_revisions where entity_id=v_id) then raise exception 'autosave created a revision'; end if;

  begin
    perform public.admin_discard_working_draft(v_id,b.draft_revision);
    raise exception 'discarding a never-saved draft unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.admin_commit_working_draft(v_id,1,a.draft_revision,gen_random_uuid(),'phase044-stale-'||v_id,null,'Stale',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'stale commit unexpectedly succeeded';
  exception when serialization_failure then null;
  end;

  r := public.admin_commit_working_draft(v_id,1,b.draft_revision,v_commit,'phase044-new-'||v_id,'Draft title',v_second->>'body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  n := r.revision;
  r := public.admin_commit_working_draft(v_id,1,b.draft_revision,v_commit,'phase044-new-'||v_id,'Draft title',v_second->>'body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  if r.revision <> n or (select count(*) from public.content_revisions where entity_id=v_id) <> 1 then raise exception 'commit retry duplicated a revision'; end if;
  if exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) then raise exception 'commit left a working draft'; end if;
  begin
    perform public.admin_commit_working_draft(v_id,1,b.draft_revision,v_commit,'phase044-new-'||v_id,'Draft title','Different text',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'reused commit identifier with other content unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.admin_save_working_draft(v_id,1,b.draft_revision,v_third,gen_random_uuid());
    raise exception 'save against a superseded revision unexpectedly succeeded';
  exception when serialization_failure then null;
  end;

  c := public.admin_save_working_draft(v_id,n,null,v_third,gen_random_uuid());
  if c.draft_revision <= b.draft_revision then raise exception 'draft revision was reused'; end if;
  begin
    perform public.admin_discard_working_draft(v_id,b.draft_revision);
    raise exception 'stale discard unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  perform public.admin_discard_working_draft(v_id,c.draft_revision);
  perform public.admin_discard_working_draft(v_id,c.draft_revision);
  if exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) or (select body from public.excerpts where id=v_id) <> v_second->>'body' then raise exception 'discard failed'; end if;
  begin
    perform public.admin_delete_new_draft(v_id,null);
    raise exception 'deleting a saved excerpt as new unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;

  -- Explicit save without a prior autosave, retried.
  v_commit := gen_random_uuid();
  r := public.admin_commit_working_draft(current_setting('phase04_4.direct_id')::uuid,null,null,v_commit,'phase044-direct-'||v_id,null,'Direct body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  perform public.admin_commit_working_draft(current_setting('phase04_4.direct_id')::uuid,null,null,v_commit,'phase044-direct-'||v_id,null,'Direct body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  if (select count(*) from public.content_revisions where entity_id=r.id) <> 1 then raise exception 'direct commit retry duplicated a revision'; end if;

  -- Deleting a new draft recycles it, keeps its content and can be repeated.
  v_id := current_setting('phase04_4.deleted_id')::uuid;
  a := public.admin_save_working_draft(v_id,null,null,v_first,gen_random_uuid());
  perform public.admin_delete_new_draft(v_id,a.draft_revision);
  perform public.admin_delete_new_draft(v_id,a.draft_revision);
  if (select deleted_at from public.excerpts where id=v_id) is null or (select snapshot from public.excerpt_working_drafts where excerpt_id=v_id) <> v_first then raise exception 'new draft deletion failed'; end if;
  begin
    perform public.admin_save_working_draft(v_id,2,a.draft_revision,v_third,gen_random_uuid());
    raise exception 'saving a recycled excerpt unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
end $$;

-- Failed operations are atomic: no partial row, revision, receipt or lost working draft.
do $$
declare
  v_id uuid := current_setting('phase04_4.atomic_id')::uuid;
  v_mutation uuid := gen_random_uuid();
  v_slug text := 'phase044-atomic-'||current_setting('phase04_4.atomic_id');
  v_draft public.excerpt_working_drafts;
  v_row public.excerpts;
begin
  begin
    perform public.admin_save_working_draft(v_id,null,null,'{"schema":1,"body":""}',gen_random_uuid());
    raise exception 'empty new draft unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.admin_commit_working_draft(v_id,null,null,v_mutation,v_slug,null,'Body',null,null,null,array[gen_random_uuid()],null,null,null,null,null,null,null,null,null);
    raise exception 'commit with an unavailable topic unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  if exists(select 1 from public.excerpts where id=v_id) then raise exception 'failed direct commit left a row'; end if;

  v_draft := public.admin_save_working_draft(v_id,null,null,'{"schema":1,"body":"Kept"}',gen_random_uuid());
  select * into v_row from public.excerpts where id=v_id;
  -- Force a late failure inside the commit, after the row update, with a colliding revision.
  insert into public.content_revisions(entity_type,entity_id,revision,snapshot,actor_id)
  values('excerpt',v_id,v_row.revision+1,'{}',current_setting('phase04_4.admin_id')::uuid);
  begin
    perform public.admin_commit_working_draft(v_id,v_row.revision,v_draft.draft_revision,v_mutation,v_slug,null,'Changed',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
    raise exception 'forced revision collision unexpectedly succeeded';
  exception when unique_violation then null;
  end;
  if (select to_jsonb(e) from public.excerpts e where e.id=v_id) <> to_jsonb(v_row)
    or (select draft_revision from public.excerpt_working_drafts where excerpt_id=v_id) is distinct from v_draft.draft_revision
    or exists(select 1 from public.admin_activity where entity_id=v_id and action in ('excerpt.committed','excerpt.updated'))
    or (select count(*) from public.content_revisions where entity_id=v_id) <> 1 then
    raise exception 'failed commit left partial changes';
  end if;

  -- The colliding revision makes this fixture a saved excerpt; once recycled, its working text must survive discard.
  update public.excerpts set deleted_at=now() where id=v_id;
  begin
    perform public.admin_discard_working_draft(v_id,v_draft.draft_revision);
    raise exception 'discarding a recycled working draft unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  if not exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) then raise exception 'recycled working draft was lost'; end if;
end $$;

-- Published and scheduled content stays committed-only while working drafts exist.
insert into public.excerpts(id,slug,body,status,publish_at) values
  (current_setting('phase04_4.live_id')::uuid,'phase044-live-'||current_setting('phase04_4.live_id'),'Committed live','published',now()-interval '1 day'),
  (current_setting('phase04_4.due_id')::uuid,'phase044-due-'||current_setting('phase04_4.due_id'),'Committed scheduled','scheduled',now()-interval '1 minute');

do $$
declare v_id uuid; v_row public.excerpts; v_draft public.excerpt_working_drafts;
begin
  foreach v_id in array array[current_setting('phase04_4.live_id')::uuid,current_setting('phase04_4.due_id')::uuid] loop
    select * into v_row from public.excerpts where id=v_id;
    v_draft := public.admin_save_working_draft(v_id,v_row.revision,null,'{"schema":1,"body":"PRIVATE WORKING TEXT"}',gen_random_uuid());
    if (select to_jsonb(e) from public.excerpts e where e.id=v_id) <> to_jsonb(v_row) then raise exception 'working draft changed a live or scheduled row'; end if;
    begin
      perform public.admin_commit_working_draft(v_id,v_row.revision,v_draft.draft_revision,gen_random_uuid(),v_row.slug::text,null,'PRIVATE WORKING TEXT',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
      raise exception 'committing a live or scheduled excerpt unexpectedly succeeded';
    exception when object_not_in_prerequisite_state then null;
    end;
    if (select body from public.excerpts where id=v_id) <> v_row.body or not exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) then
      raise exception 'rejected commit changed content or lost the working draft';
    end if;
  end loop;
end $$;
reset role;

select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  if (select body from public.excerpts where id=current_setting('phase04_4.live_id')::uuid) is distinct from 'Committed live' then raise exception 'public published content is wrong'; end if;
  if (select body from public.excerpts where id=current_setting('phase04_4.due_id')::uuid) is distinct from 'Committed scheduled' then raise exception 'due scheduled publication used uncommitted content'; end if;
  if exists(select 1 from public.excerpts where id in (current_setting('phase04_4.new_id')::uuid,current_setting('phase04_4.deleted_id')::uuid)) then raise exception 'private drafts are publicly visible'; end if;
end $$;
reset role;

rollback;

-- After the rollback every count must be zero.
select
  (select count(*) from public.excerpts where slug::text like 'phase044-%') as leftover_excerpts,
  (select count(*) from public.excerpt_working_drafts where snapshot->>'body' in ('PRIVATE WORKING TEXT','Kept')) as leftover_drafts;
