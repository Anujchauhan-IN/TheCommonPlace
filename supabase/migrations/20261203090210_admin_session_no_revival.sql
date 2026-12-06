-- Phase 09 correction: an ended administrator session stays ended (project-plan.md 14.5).
-- establish_admin_session reset last_seen_at and cleared revoked_at on an existing row, so a holder of a still-valid
-- AAL2 token could call it directly to revive a session after the 30-minute idle limit or after sign-out.
-- Replaces one function; same signature, grants and checks. No table, policy or data change. A new sign-in has a new
-- session identifier and is established as before.
begin;

create or replace function public.establish_admin_session() returns timestamptz language plpgsql security definer set search_path='' as $$
declare sid uuid:=private.jwt_session_id(); expiry timestamptz;
begin
 if auth.uid() is null or sid is null or not private.is_admin_member() or not private.has_aal2() then raise exception 'not authorized' using errcode='42501'; end if;
 insert into public.admin_sessions(session_id,user_id,started_at,last_seen_at,expires_at,revoked_at) values(sid,auth.uid(),now(),now(),now()+interval '12 hours',null)
 on conflict(session_id) do nothing;
 -- Only a live session of this administrator is refreshed; its 12-hour limit never moves.
 update public.admin_sessions set last_seen_at=now() where session_id=sid and user_id=auth.uid() and revoked_at is null and expires_at>now() and last_seen_at>now()-interval '30 minutes' returning expires_at into expiry;
 if expiry is null then raise exception 'administrator session has ended' using errcode='55000'; end if;
 return expiry;
end $$;

insert into private.schema_migrations(version, description)
values ('20261203090210', 'ended administrator sessions cannot be re-established')
on conflict (version) do nothing;

commit;
