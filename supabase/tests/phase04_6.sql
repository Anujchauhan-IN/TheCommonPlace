-- Manual, transaction-scoped Phase 04.6 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261202040710_excerpt_revision_history.sql.
-- Every fixture is uniquely identified and the final ROLLBACK is mandatory.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('phase04_6.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_6.session_id',gen_random_uuid()::text,true);
select set_config('phase04_6.non_admin_id',gen_random_uuid()::text,true);
select set_config('phase04_6.a_id',gen_random_uuid()::text,true);
select set_config('phase04_6.recycled_id',gen_random_uuid()::text,true);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_6.admin_id')::uuid and enabled) then
    raise exception 'phase04_6.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261202040710') then
    raise exception 'Phase 04.6 migration tracking row is missing';
  end if;
  if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='content_revisions' and column_name='action') then
    raise exception 'content_revisions.action is missing';
  end if;
end $$;

do $$
declare signature text;
begin
  foreach signature in array array[
    'public.admin_restore_excerpt_revision(uuid,bigint,bigint,bigint,uuid)',
    'private.admin_label_revision(text,uuid,bigint,text)'
  ] loop
    if has_function_privilege('anon',signature,'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on %',signature; end if;
    if not has_function_privilege('authenticated',signature,'EXECUTE') then raise exception 'authenticated is missing EXECUTE on %',signature; end if;
  end loop;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_6.admin_id')::uuid,current_setting('phase04_6.session_id')::uuid,now()+interval '30 minutes');

select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  begin
    perform public.admin_restore_excerpt_revision(gen_random_uuid(),1,1,null,gen_random_uuid());
    raise exception 'anonymous restore unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',current_setting('phase04_6.non_admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('phase04_6.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_6.session_id')),
    jsonb_build_object('sub',current_setting('phase04_6.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    begin
      perform public.admin_restore_excerpt_revision(gen_random_uuid(),1,1,null,gen_random_uuid());
      raise exception 'unauthorized restore unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

insert into public.excerpts(id,slug,body,status,deleted_at)
values(current_setting('phase04_6.recycled_id')::uuid,'phase046-recycled','Recycled','draft',now());

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_6.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_6.session_id')
)::text,true);
set local role authenticated;

-- Autosave makes no history; an explicit save makes a "created" revision; an identical save makes none; a change makes "saved".
do $$
declare
  v_id uuid := current_setting('phase04_6.a_id')::uuid;
  d public.excerpt_working_drafts; r public.excerpts; r2 public.excerpts; n int;
begin
  d := public.admin_save_working_draft(v_id,null,null,'{"schema":1,"body":"Version one","title":"","topic_ids":[]}',gen_random_uuid());
  d := public.admin_save_working_draft(v_id,d.base_revision,d.draft_revision,'{"schema":1,"body":"Version one, autosaved","title":"","topic_ids":[]}',gen_random_uuid());
  select count(*) into n from public.content_revisions where entity_type='excerpt' and entity_id=v_id;
  if n <> 0 then raise exception 'autosave created % history entries',n; end if;
  d := public.admin_save_working_draft(v_id,d.base_revision,d.draft_revision,'{"schema":1,"body":"Version one","title":"","topic_ids":[]}',gen_random_uuid());
  r := public.admin_commit_working_draft(v_id,d.base_revision,d.draft_revision,gen_random_uuid(),'phase046-a',null,'Version one',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  if (select action from public.content_revisions where entity_type='excerpt' and entity_id=v_id and revision=r.revision) <> 'created' then raise exception 'first save is not labelled created'; end if;

  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Version one","title":"","topic_ids":[]}',gen_random_uuid());
  r2 := public.admin_commit_working_draft(v_id,r.revision,d.draft_revision,gen_random_uuid(),'phase046-a',null,'Version one',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  if r2.revision <> r.revision then raise exception 'an identical save changed the revision'; end if;
  if exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) then raise exception 'identical save left the working draft'; end if;
  select count(*) into n from public.content_revisions where entity_type='excerpt' and entity_id=v_id;
  if n <> 1 then raise exception 'identical save changed history (%)',n; end if;

  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Version two","title":"A title","topic_ids":[]}',gen_random_uuid());
  r2 := public.admin_commit_working_draft(v_id,r.revision,d.draft_revision,gen_random_uuid(),'phase046-a','A title','Version two',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  if r2.revision <= r.revision or r2.body <> 'Version two' then raise exception 'a changed save did not create a revision'; end if;
  if (select action from public.content_revisions where entity_type='excerpt' and entity_id=v_id and revision=r2.revision) <> 'saved' then raise exception 'later save is not labelled saved'; end if;
end $$;

-- Publication labels, and a no-change "publish changes" creates no revision.
do $$
declare
  v_id uuid := current_setting('phase04_6.a_id')::uuid;
  r public.excerpts; d public.excerpt_working_drafts; n bigint; k int;
  label_of text;
begin
  select * into r from public.excerpts where id=v_id;
  r := public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',r.revision,null,null,'phase046-a');
  select action into label_of from public.content_revisions where entity_type='excerpt' and entity_id=v_id and revision=r.revision;
  if label_of <> 'published' then raise exception 'publish label is %',label_of; end if;
  -- Working text equal to the live text: nothing to publish, no revision.
  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Version two","title":"A title","slug":"phase046-a","topic_ids":[]}',gen_random_uuid());
  n := r.revision;
  r := public.admin_publish_excerpt(v_id,'publish_changes',gen_random_uuid(),'published',r.revision,d.draft_revision,null,'phase046-a');
  if r.revision <> n or exists(select 1 from public.excerpt_working_drafts where excerpt_id=v_id) then raise exception 'an unchanged publish created a revision or kept the draft'; end if;
  d := public.admin_save_working_draft(v_id,r.revision,null,'{"schema":1,"body":"Version three","title":"A title","slug":"phase046-a","topic_ids":[]}',gen_random_uuid());
  r := public.admin_publish_excerpt(v_id,'publish_changes',gen_random_uuid(),'published',r.revision,d.draft_revision,null,'phase046-a');
  select action into label_of from public.content_revisions where entity_type='excerpt' and entity_id=v_id and revision=r.revision;
  if label_of <> 'changes published' or r.body <> 'Version three' then raise exception 'publish changes label is %',label_of; end if;
  r := public.admin_set_excerpt_state(v_id,'unpublish',gen_random_uuid(),'published',r.revision,null);
  select action into label_of from public.content_revisions where entity_type='excerpt' and entity_id=v_id and revision=r.revision;
  if label_of <> 'unpublished' then raise exception 'unpublish label is %',label_of; end if;
  r := public.admin_publish_excerpt(v_id,'schedule',gen_random_uuid(),'unpublished',r.revision,null,now()+interval '2 days','phase046-a');
  r := public.admin_set_excerpt_state(v_id,'reschedule',gen_random_uuid(),'scheduled',r.revision,now()+interval '3 days');
  select action into label_of from public.content_revisions where entity_type='excerpt' and entity_id=v_id and revision=r.revision;
  if label_of <> 'rescheduled' then raise exception 'reschedule label is %',label_of; end if;
  r := public.admin_set_excerpt_state(v_id,'return_to_draft',gen_random_uuid(),'scheduled',r.revision,null);
  select count(*) into k from public.content_revisions where entity_type='excerpt' and entity_id=v_id and action is null;
  if k <> 0 then raise exception '% revisions are unlabelled',k; end if;
end $$;

-- Restore: private working copy only; public row, state and slug unchanged; guarded and idempotent.
do $$
declare
  v_id uuid := current_setting('phase04_6.a_id')::uuid;
  r public.excerpts; before_row public.excerpts; after_row public.excerpts; d public.excerpt_working_drafts; d2 public.excerpt_working_drafts;
  v_op uuid := gen_random_uuid(); first_rev bigint;
begin
  select min(revision) into first_rev from public.content_revisions where entity_type='excerpt' and entity_id=v_id;
  r := public.admin_publish_excerpt(v_id,'publish_now',gen_random_uuid(),'draft',(select revision from public.excerpts where id=v_id),null,null,'phase046-a');
  select * into before_row from public.excerpts where id=v_id;

  d := public.admin_restore_excerpt_revision(v_id,first_rev,before_row.revision,null,v_op);
  if d.snapshot->>'body' <> 'Version one' or d.snapshot->>'slug' <> before_row.slug::text or d.base_revision <> before_row.revision then raise exception 'restored copy is wrong'; end if;
  select * into after_row from public.excerpts where id=v_id;
  if after_row is distinct from before_row then raise exception 'restore changed the excerpt row'; end if;
  if after_row.status <> 'published' or after_row.body <> 'Version three' then raise exception 'restore changed public content'; end if;
  if exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=v_id and revision > before_row.revision) then raise exception 'restore created a revision'; end if;

  d2 := public.admin_restore_excerpt_revision(v_id,first_rev,before_row.revision,null,v_op);
  if d2.draft_revision <> d.draft_revision then raise exception 'a retried restore changed the draft'; end if;
  begin
    perform public.admin_restore_excerpt_revision(v_id,first_rev+1,before_row.revision,null,v_op);
    raise exception 'reused operation with another revision unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  -- An existing working draft is replaced only when its version is named.
  begin
    perform public.admin_restore_excerpt_revision(v_id,first_rev,before_row.revision,null,gen_random_uuid());
    raise exception 'restore over an unnamed working draft unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_restore_excerpt_revision(v_id,first_rev,before_row.revision,d.draft_revision+1000,gen_random_uuid());
    raise exception 'restore over a stale working draft unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_restore_excerpt_revision(v_id,first_rev,before_row.revision+1,d.draft_revision,gen_random_uuid());
    raise exception 'restore on a stale revision unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_restore_excerpt_revision(v_id,999999,before_row.revision,d.draft_revision,gen_random_uuid());
    raise exception 'restore of a missing revision unexpectedly succeeded';
  exception when no_data_found then null;
  end;
  d2 := public.admin_restore_excerpt_revision(v_id,first_rev,before_row.revision,d.draft_revision,gen_random_uuid());
  if d2.draft_revision <= d.draft_revision then raise exception 'a named restore did not replace the draft'; end if;
  begin
    perform public.admin_restore_excerpt_revision(current_setting('phase04_6.recycled_id')::uuid,1,1,null,gen_random_uuid());
    raise exception 'restoring a recycled excerpt unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  -- The restored copy is not public until explicitly published.
  if (select body from public.excerpts where id=v_id) <> 'Version three' then raise exception 'restored text became public'; end if;
end $$;
reset role;

select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  if (select body from public.excerpts where slug::text='phase046-a') is distinct from 'Version three' then raise exception 'public content is wrong after restore'; end if;
  if exists(select 1 from public.content_revisions) then raise exception 'anonymous history read unexpectedly succeeded'; end if;
exception when insufficient_privilege then null;
end $$;
reset role;

rollback;

select
  (select count(*) from public.excerpts where slug::text like 'phase046-%') as leftover_excerpts,
  (select count(*) from public.excerpt_working_drafts where snapshot->>'body' in ('Version one','Version one, autosaved','Version two','Version three')) as leftover_drafts;
