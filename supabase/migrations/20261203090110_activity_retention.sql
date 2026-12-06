-- Phase 09: activity log retention (project-plan.md 14.4): entries are kept 365 days, removed daily by a database job.
-- Additive only: one private function and one pg_cron job. No table, column, policy or application grant changes.
-- Running it again, or the job running twice, removes nothing further.
begin;

create extension if not exists pg_cron;

-- Runs as its owner from the scheduled job; no application role may execute it.
create or replace function private.purge_expired_activity()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare v_count integer;
begin
  delete from public.admin_activity where created_at < pg_catalog.now() - interval '365 days';
  get diagnostics v_count = row_count;
  return v_count;
end
$$;
revoke all on function private.purge_expired_activity() from public, anon, authenticated;

-- A named job is replaced, not duplicated. 21:30 UTC is 03:00 India Standard Time.
select cron.schedule('commonplace-activity-retention', '30 21 * * *', 'select private.purge_expired_activity()');

insert into private.schema_migrations(version, description)
values ('20261203090110', 'activity log retention')
on conflict (version) do nothing;

commit;
