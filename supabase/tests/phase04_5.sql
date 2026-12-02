-- Manual, transaction-scoped Phase 04.5 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261202040610_excerpt_publication.sql.
-- Every fixture is uniquely identified and the final ROLLBACK is mandatory.
-- Fixtures that need a past schedule are inserted directly by the connection owner inside this transaction, then rolled back.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('phase04_5.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_5.session_id',gen_random_uuid()::text,true);
select set_config('phase04_5.non_admin_id',gen_random_uuid()::text,true);
select set_config('phase04_5.new_id',gen_random_uuid()::text,true);
select set_config('phase04_5.sched_id',gen_random_uuid()::text,true);
select set_config('phase04_5.due_id',gen_random_uuid()::text,true);
select set_config('phase04_5.bad_id',gen_random_uuid()::text,true);
select set_config('phase04_5.recycled_id',gen_random_uuid()::text,true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_5.admin_id')::uuid and enabled) then
    raise exception 'phase04_5.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261202040610') then
    raise exception 'Phase 04.5 migration tracking row is missing';
  end if;
end $$;

-- Privileges: no anonymous access; the helper is reachable only by authenticated callers.
do $$
declare signature text;
begin
  foreach signature in array array[
    'public.admin_publish_excerpt(uuid,text,uuid,text,bigint,bigint,timestamptz,text)',
    'public.admin_set_excerpt_state(uuid,text,uuid,text,bigint,timestamptz)',
    'private.excerpt_effective_state(public.publication_status,timestamptz,timestamptz)'
  ] loop
    if has_function_privilege('anon',signature,'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on %',signature; end if;
    if not has_function_privilege('authenticated',signature,'EXECUTE') then raise exception 'authenticated is missing EXECUTE on %',signature; end if;
  end loop;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_5.admin_id')::uuid,current_setting('phase04_5.session_id')::uuid,now()+interval '30 minutes');

-- Anonymous, non-administrator, AAL1 and inactive-session callers are denied.
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  begin
    perform public.admin_publish_excerpt(gen_random_uuid(),'publish_now',gen_random_uuid(),'draft',1,null,null,'phase045-denied');
    raise exception 'anonymous publication unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_set_excerpt_state(gen_random_uuid(),'unpublish',gen_random_uuid(),'published',1,null);
    raise exception 'anonymous state change unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',current_setting('phase04_5.non_admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('phase04_5.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_5.session_id')),
    jsonb_build_object('sub',current_setting('phase04_5.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    begin
      perform public.admin_publish_excerpt(gen_random_uuid(),'publish_now',gen_random_uuid(),'draft',1,null,null,'phase045-denied');
      raise exception 'unauthorized publication unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.admin_set_excerpt_state(gen_random_uuid(),'unpublish',gen_random_uuid(),'published',1,null);
      raise exception 'unauthorized state change unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

-- Fixtures inserted by the owner: a future schedule, a schedule that has come due, a recycled draft and a draft naming a missing author.
insert into public.excerpts(id,slug,body,status,publish_at,first_published_at)
values
  (current_setting('phase04_5.sched_id')::uuid,'phase045-scheduled','Committed scheduled','scheduled',now()+interval '3 days',now()+interval '3 days'),
  (current_setting('phase04_5.due_id')::uuid,'phase045-due','Committed due','scheduled',now()-interval '1 hour',now()-interval '1 hour');
insert into public.excerpts(id,slug,body,status,deleted_at)
values(current_setting('phase04_5.recycled_id')::uuid,'phase045-recycled','Recycled','draft',now());

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_5.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_5.session_id')
)::text,true);
set local role authenticated;

-- Effective state is one definition, and it agrees with public visibility.
do $$
declare r public.excerpts; e text;
begin
  for r in select * from public.excerpts where slug::text like 'phase045-%' loop
    e := private.excerpt_effective_state(r.status,r.publish_at,r.deleted_at);
    if (e='published') is distinct from private.excerpt_is_visible(r) then raise exception 'effective state and visibility disagree for %',r.slug; end if;
  end loop;
  if private.excerpt_effective_state('scheduled',now()-interval '1 second',null) <> 'published' then raise exception 'due scheduled is not published'; end if;
  if private.excerpt_effective_state('scheduled',now()+interval '1 hour',null) <> 'scheduled' then raise exception 'future scheduled is not scheduled'; end if;
  if private.excerpt_effective_state('published',now()-interval '1 hour',now()) <> 'recycled' then raise exception 'recycled is not recycled'; end if;
end $$;

-- A brand-new draft that exists only as an autosaved working draft publishes without Save draft.
do $$
declare
  v_id uuid := current_setting('phase04_5.new_id')::uuid;
  d public.excerpt_working_drafts;
  r public.excerpts;
  r2 public.excerpts;
  v_op uuid := gen_random_uuid();
  v_provisional text := 'excerpt-'||replace(v_id::text,'-','');
  v_revisions bigint;
begin
  d := public.admin_save_working_draft(v_id,null,null,'{"schema":1,"body":"Unsaved passage","title":"","topic_ids":[]}',gen_random_uuid());
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',d.base_revision,d.draft_revision,null,v_provisional);
    raise exception 'provisional slug unexpectedly published';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'scheduled',d.base_revision,d.draft_revision,null,'phase045-new');
    raise exception 'wrong expected state unexpectedly published';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',d.base_revision,d.draft_revision+1000,null,'phase045-new');
    raise exception 'wrong draft revision unexpectedly published';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',d.base_revision+1,d.draft_revision,null,'phase045-new');
    raise exception 'stale revision unexpectedly published';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_changes',gen_random_uuid(),'draft',d.base_revision,d.draft_revision,null,'phase045-new');
    raise exception 'publish changes on a draft unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  if (select status from public.excerpts where id=v_id) <> 'draft' or not exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) then
    raise exception 'a rejected publication changed the excerpt or lost the working draft';
  end if;

  r := public.admin_publish_excerpt(v_id,'publish_now',v_op,'draft',d.base_revision,d.draft_revision,null,'phase045-new');
  if r.status <> 'published' or r.body <> 'Unsaved passage' or r.slug <> 'phase045-new' or r.revision <> d.base_revision+1 then raise exception 'publish now result is wrong'; end if;
  if r.title is not null or r.author_id is not null or r.book_id is not null or r.classification is not null then raise exception 'optional metadata did not stay optional'; end if;
  if r.first_published_at <> r.publish_at or r.publish_at > now() then raise exception 'publication timestamps are wrong'; end if;
  if exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) then raise exception 'working draft survived publication'; end if;
  select count(*) into v_revisions from public.content_revisions where entity_type='excerpt' and entity_id=v_id;
  if v_revisions <> 1 then raise exception 'expected one revision snapshot, found %',v_revisions; end if;

  -- A lost response is retried with the same operation: no second revision, no error.
  r2 := public.admin_publish_excerpt(v_id,'publish_now',v_op,'draft',d.base_revision,d.draft_revision,null,'phase045-new');
  if r2.revision <> r.revision then raise exception 'retry created another revision'; end if;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',v_op,'draft',d.base_revision,d.draft_revision,null,'phase045-other');
    raise exception 'reused operation with other parameters unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  if (select count(*) from public.admin_activity where action='excerpt.publication' and entity_id=v_id) <> 1 then raise exception 'audit receipt count is wrong'; end if;
end $$;

-- Autosave never publishes, and a published excerpt's working changes stay private.
do $$
declare
  v_id uuid := current_setting('phase04_5.new_id')::uuid;
  r public.excerpts;
  d public.excerpt_working_drafts;
begin
  select * into r from public.excerpts where id=v_id;
  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Edited after publishing","title":"","topic_ids":[]}',gen_random_uuid());
  select * into r from public.excerpts where id=v_id;
  if r.body <> 'Unsaved passage' or r.status <> 'published' then raise exception 'autosave changed live content'; end if;
  -- No direct rescheduling of an effectively published excerpt.
  begin
    perform public.admin_set_excerpt_state(v_id,'reschedule',gen_random_uuid(),'published',r.revision,now()+interval '1 day');
    raise exception 'rescheduling a published excerpt unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'schedule',gen_random_uuid(),'published',r.revision,d.draft_revision,now()+interval '1 day','phase045-new');
    raise exception 'scheduling a published excerpt unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'published',r.revision,d.draft_revision,null,'phase045-new');
    raise exception 'publish now on a published excerpt unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  -- A live address does not change.
  begin
    perform public.admin_publish_excerpt(v_id,'publish_changes',gen_random_uuid(),'published',r.revision,d.draft_revision,null,'phase045-renamed');
    raise exception 'slug change while published unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  -- Publish changes applies the working snapshot and keeps the original times.
  declare r2 public.excerpts;
  begin
    r2 := public.admin_publish_excerpt(v_id,'publish_changes',gen_random_uuid(),'published',r.revision,d.draft_revision,null,'phase045-new');
    if r2.body <> 'Edited after publishing' or r2.publish_at <> r.publish_at or r2.first_published_at <> r.first_published_at or r2.status <> 'published' or r2.revision <> r.revision+1 then
      raise exception 'publish changes result is wrong';
    end if;
    -- Nothing left to publish.
    begin
      perform public.admin_publish_excerpt(v_id,'publish_changes',gen_random_uuid(),'published',r2.revision,null,null,'phase045-new');
      raise exception 'publish changes without working changes unexpectedly succeeded';
    exception when object_not_in_prerequisite_state then null;
    end;
  end;
end $$;

-- Unpublish keeps working changes and times; republishing resets only the live time.
do $$
declare
  v_id uuid := current_setting('phase04_5.new_id')::uuid;
  r public.excerpts; u public.excerpts; p public.excerpts; d public.excerpt_working_drafts; v_draft_revision bigint;
begin
  select * into r from public.excerpts where id=v_id;
  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Pending after unpublish","title":"","topic_ids":[]}',gen_random_uuid());
  u := public.admin_set_excerpt_state(v_id,'unpublish',gen_random_uuid(),'published',r.revision,null);
  if u.status <> 'unpublished' or u.publish_at <> r.publish_at or u.first_published_at <> r.first_published_at or u.body <> r.body then raise exception 'unpublish result is wrong'; end if;
  select * into d from public.excerpt_working_drafts where excerpt_id=v_id;
  if d.snapshot->>'body' <> 'Pending after unpublish' or d.base_revision <> u.revision then raise exception 'unpublish lost or detached the working draft'; end if;
  v_draft_revision := d.draft_revision;
  if private.excerpt_is_visible(u) then raise exception 'unpublished excerpt is still visible'; end if;
  -- Republish applies the pending change; the first publication time survives.
  p := public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'unpublished',u.revision,v_draft_revision,null,'phase045-new');
  if p.status <> 'published' or p.body <> 'Pending after unpublish' or p.first_published_at <> r.first_published_at then raise exception 'republish result is wrong'; end if;
  -- Back to draft from unpublished keeps timestamps and working changes.
  u := public.admin_set_excerpt_state(v_id,'unpublish',gen_random_uuid(),'published',p.revision,null);
  u := public.admin_set_excerpt_state(v_id,'return_to_draft',gen_random_uuid(),'unpublished',u.revision,null);
  if u.status <> 'draft' or u.first_published_at is null then raise exception 'return to draft from unpublished is wrong'; end if;
  -- Draft: schedule, with a past or distant time refused.
  begin
    perform public.admin_publish_excerpt(v_id,'schedule',gen_random_uuid(),'draft',u.revision,null,now()-interval '1 minute','phase045-new');
    raise exception 'a past schedule unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'schedule',gen_random_uuid(),'draft',u.revision,null,null,'phase045-new');
    raise exception 'a schedule without a time unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',u.revision,null,now()+interval '1 day','phase045-new');
    raise exception 'publish now with a time unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- A future schedule: reschedule and return to draft keep working changes; update applies them without moving the time.
do $$
declare
  v_id uuid := current_setting('phase04_5.sched_id')::uuid;
  r public.excerpts; s public.excerpts; d public.excerpt_working_drafts; v_time timestamptz := now()+interval '9 days';
begin
  select * into r from public.excerpts where id=v_id;
  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Scheduled edit","title":"","topic_ids":[]}',gen_random_uuid());
  if private.excerpt_is_visible(r) then raise exception 'future scheduled excerpt is visible'; end if;
  begin
    perform public.admin_publish_excerpt(v_id,'schedule',gen_random_uuid(),'scheduled',r.revision,d.draft_revision,now()+interval '1 day','phase045-scheduled');
    raise exception 'schedule on a scheduled excerpt unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  s := public.admin_set_excerpt_state(v_id,'reschedule',gen_random_uuid(),'scheduled',r.revision,v_time);
  if s.publish_at <> v_time or s.first_published_at <> v_time or s.status <> 'scheduled' or s.body <> 'Committed scheduled' then raise exception 'reschedule result is wrong'; end if;
  select * into d from public.excerpt_working_drafts where excerpt_id=v_id;
  if d.snapshot->>'body' <> 'Scheduled edit' or d.base_revision <> s.revision then raise exception 'reschedule lost or detached the working draft'; end if;
  s := public.admin_publish_excerpt(v_id,'update_scheduled',gen_random_uuid(),'scheduled',s.revision,d.draft_revision,null,'phase045-scheduled');
  if s.body <> 'Scheduled edit' or s.publish_at <> v_time or s.status <> 'scheduled' then raise exception 'update scheduled content is wrong'; end if;
  begin
    perform public.admin_publish_excerpt(v_id,'update_scheduled',gen_random_uuid(),'scheduled',s.revision,null,null,'phase045-scheduled');
    raise exception 'update scheduled without changes unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  s := public.admin_set_excerpt_state(v_id,'return_to_draft',gen_random_uuid(),'scheduled',s.revision,null);
  if s.status <> 'draft' or s.publish_at is not null or s.first_published_at is not null then raise exception 'return to draft left schedule data behind'; end if;
  s := public.admin_publish_excerpt(v_id,'schedule',gen_random_uuid(),'draft',s.revision,null,v_time,'phase045-scheduled');
  s := public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'scheduled',s.revision,null,null,'phase045-scheduled');
  if s.status <> 'published' or s.publish_at > now() or s.first_published_at <> s.publish_at then raise exception 'publish now from a schedule is wrong'; end if;
end $$;

-- A schedule that has come due is published everywhere without a job, and cannot be rescheduled.
do $$
declare
  v_id uuid := current_setting('phase04_5.due_id')::uuid;
  r public.excerpts; d public.excerpt_working_drafts; p public.excerpts;
begin
  select * into r from public.excerpts where id=v_id;
  if private.excerpt_effective_state(r.status,r.publish_at,r.deleted_at) <> 'published' or not private.excerpt_is_visible(r) then raise exception 'due schedule is not effectively published'; end if;
  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Pending on due","title":"","topic_ids":[]}',gen_random_uuid());
  -- The page showed it as scheduled; the time has since passed.
  begin
    perform public.admin_set_excerpt_state(v_id,'reschedule',gen_random_uuid(),'scheduled',r.revision,now()+interval '2 days');
    raise exception 'rescheduling a due schedule (stale view) unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_set_excerpt_state(v_id,'reschedule',gen_random_uuid(),'published',r.revision,now()+interval '2 days');
    raise exception 'rescheduling a due schedule unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.admin_set_excerpt_state(v_id,'return_to_draft',gen_random_uuid(),'published',r.revision,null);
    raise exception 'return to draft of a published excerpt unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  -- Uncommitted text is not public.
  if (select body from public.excerpts where id=v_id) <> 'Committed due' then raise exception 'working text leaked into the row'; end if;
  p := public.admin_publish_excerpt(v_id,'publish_changes',gen_random_uuid(),'published',r.revision,d.draft_revision,null,'phase045-due');
  if p.status <> 'published' or p.publish_at <> r.publish_at or p.first_published_at <> r.first_published_at or p.body <> 'Pending on due' then raise exception 'publish changes on a due schedule is wrong'; end if;
end $$;

-- Failure is atomic: an unavailable source leaves the excerpt and its working draft untouched.
do $$
declare
  v_id uuid := current_setting('phase04_5.bad_id')::uuid;
  d public.excerpt_working_drafts; r public.excerpts;
begin
  d := public.admin_save_working_draft(v_id,null,null,jsonb_build_object('schema',1,'body','Needs an author','title','','topic_ids','[]'::jsonb,'author_id',gen_random_uuid()::text),gen_random_uuid());
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',d.base_revision,d.draft_revision,null,'phase045-bad');
    raise exception 'publication with an unavailable author unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  select * into r from public.excerpts where id=v_id;
  if r.status <> 'draft' or r.revision <> d.base_revision or not exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id and draft_revision=d.draft_revision) then
    raise exception 'a failed publication was not atomic';
  end if;
  if exists(select 1 from public.admin_activity where action='excerpt.publication' and entity_id=v_id) then raise exception 'a failed publication left an audit receipt'; end if;
end $$;

-- Recycled excerpts cannot be published or changed.
do $$
declare v_id uuid := current_setting('phase04_5.recycled_id')::uuid; r public.excerpts;
begin
  select * into r from public.excerpts where id=v_id;
  begin
    perform public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',r.revision,null,null,'phase045-recycled');
    raise exception 'publishing a recycled excerpt unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.admin_set_excerpt_state(v_id,'return_to_draft',gen_random_uuid(),'draft',r.revision,null);
    raise exception 'changing a recycled excerpt unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
end $$;
reset role;

-- Anonymous readers see exactly the live fixtures.
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  if not exists(select 1 from public.excerpts where slug::text='phase045-due') then raise exception 'due scheduled excerpt is not public'; end if;
  if not exists(select 1 from public.excerpts where slug::text='phase045-scheduled') then raise exception 'published excerpt is not public'; end if;
  if exists(select 1 from public.excerpts where slug::text in ('phase045-new','phase045-bad','phase045-recycled')) then raise exception 'private fixtures are public'; end if;
end $$;
reset role;

rollback;

-- After the rollback every count must be zero.
select
  (select count(*) from public.excerpts where slug::text like 'phase045-%') as leftover_excerpts,
  (select count(*) from public.excerpt_working_drafts where snapshot->>'body' in ('Unsaved passage','Edited after publishing','Pending after unpublish','Scheduled edit','Pending on due','Needs an author')) as leftover_drafts;
