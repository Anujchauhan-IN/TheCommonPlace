-- Manual verification of 20261203090110. Run the whole file once in the SQL Editor. The final ROLLBACK is mandatory:
-- it also undoes the purge this script performs, so no real activity entry is removed.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

do $$
declare v_actor uuid; v_old uuid := gen_random_uuid(); v_recent uuid := gen_random_uuid(); v_job record;
begin
  select user_id into strict v_actor from public.admin_users where enabled limit 1;
  insert into public.admin_activity(id,actor_id,action,created_at) values
    (v_old, v_actor, 'phase09.retention', now() - interval '366 days'),
    (v_recent, v_actor, 'phase09.retention', now() - interval '364 days');

  perform private.purge_expired_activity();
  if exists(select 1 from public.admin_activity where id = v_old) then raise exception 'expired entry was kept'; end if;
  if not exists(select 1 from public.admin_activity where id = v_recent) then raise exception 'entry inside 365 days was removed'; end if;
  if private.purge_expired_activity() <> 0 then raise exception 'second run removed more entries'; end if;

  if has_function_privilege('anon', 'private.purge_expired_activity()', 'execute')
     or has_function_privilege('authenticated', 'private.purge_expired_activity()', 'execute') then
    raise exception 'an application role can execute the purge';
  end if;

  select schedule, command, active into strict v_job from cron.job where jobname = 'commonplace-activity-retention';
  if v_job.schedule <> '30 21 * * *' or v_job.command <> 'select private.purge_expired_activity()' or not v_job.active then
    raise exception 'the scheduled job is not as expected';
  end if;
end $$;

rollback;

select count(*) as leftover_entries from public.admin_activity where action = 'phase09.retention';
