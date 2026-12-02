-- Manual, transaction-scoped verification of saved-draft recycling.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261201040510_excerpt_draft_recycle.sql.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

select set_config('phase04_4b.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_4b.session_id',gen_random_uuid()::text,true);
select set_config('phase04_4b.saved_id',gen_random_uuid()::text,true);
select set_config('phase04_4b.new_id',gen_random_uuid()::text,true);
select set_config('phase04_4b.live_id',gen_random_uuid()::text,true);

do $$
declare signature text := 'public.admin_recycle_excerpt_draft(uuid,bigint,bigint)';
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('phase04_4b.admin_id')::uuid and enabled) then
    raise exception 'phase04_4b.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261201040510') then
    raise exception 'draft recycling migration tracking row is missing';
  end if;
  if has_function_privilege('anon',signature,'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE'; end if;
  if not has_function_privilege('authenticated',signature,'EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_4b.admin_id')::uuid,current_setting('phase04_4b.session_id')::uuid,now()+interval '30 minutes');

do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('phase04_4b.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_4b.session_id')),
    jsonb_build_object('sub',current_setting('phase04_4b.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    begin
      perform public.admin_recycle_excerpt_draft(gen_random_uuid(),1,null);
      raise exception 'unauthorized recycle unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_4b.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_4b.session_id')
)::text,true);
set local role authenticated;

do $$
declare
  v_id uuid := current_setting('phase04_4b.saved_id')::uuid;
  v_row public.excerpts;
  v_draft public.excerpt_working_drafts;
  v_count bigint;
begin
  v_row := public.admin_commit_working_draft(v_id,null,null,gen_random_uuid(),'phase044b-saved-'||v_id,null,'Saved body',null,null,null,'{}',null,null,null,null,null,null,null,null,null);
  v_draft := public.admin_save_working_draft(v_id,v_row.revision,null,'{"schema":1,"body":"Latest working text"}',gen_random_uuid());
  begin
    perform public.admin_recycle_excerpt_draft(v_id,v_row.revision+1,v_draft.draft_revision);
    raise exception 'stale row revision unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_recycle_excerpt_draft(v_id,v_row.revision,null);
    raise exception 'stale draft revision unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  perform public.admin_recycle_excerpt_draft(v_id,v_row.revision,v_draft.draft_revision);
  select count(*) into v_count from public.content_revisions where entity_id=v_id;
  perform public.admin_recycle_excerpt_draft(v_id,v_row.revision,v_draft.draft_revision);
  if (select count(*) from public.content_revisions where entity_id=v_id) <> v_count or v_count <> 2 then raise exception 'recycle retry duplicated a revision'; end if;
  if (select deleted_at from public.excerpts where id=v_id) is null or (select body from public.excerpts where id=v_id) <> 'Saved body' then raise exception 'recycle failed'; end if;
  if not exists(select 1 from public.excerpt_working_drafts d join public.excerpts e on e.id=d.excerpt_id where d.excerpt_id=v_id and d.base_revision=e.revision and d.snapshot->>'body'='Latest working text') then
    raise exception 'working text was not preserved';
  end if;

  v_id := current_setting('phase04_4b.new_id')::uuid;
  v_draft := public.admin_save_working_draft(v_id,null,null,'{"schema":1,"body":"Never saved"}',gen_random_uuid());
  begin
    perform public.admin_recycle_excerpt_draft(v_id,1,v_draft.draft_revision);
    raise exception 'recycling a never-saved draft here unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
end $$;

insert into public.excerpts(id,slug,body,status,publish_at)
values(current_setting('phase04_4b.live_id')::uuid,'phase044b-live-'||current_setting('phase04_4b.live_id'),'Live','published',now()-interval '1 day');
do $$
begin
  begin
    perform public.admin_recycle_excerpt_draft(current_setting('phase04_4b.live_id')::uuid,1,null);
    raise exception 'recycling a published excerpt unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  if (select deleted_at from public.excerpts where id=current_setting('phase04_4b.live_id')::uuid) is not null then raise exception 'published excerpt changed'; end if;
end $$;
reset role;

rollback;

-- After the rollback the count must be zero.
select count(*) as leftover_excerpts from public.excerpts where slug::text like 'phase044b-%';
