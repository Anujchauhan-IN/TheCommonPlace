-- Manual verification of 20261203090210: idle (30 minutes), absolute (12 hours) and revoked sessions stay ended,
-- including when establish_admin_session is called again with the same token. Run once; the final ROLLBACK is mandatory.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '5s';

do $$
declare v_admin uuid; v_case record; v_sid uuid;
begin
  select user_id into strict v_admin from public.admin_users where enabled limit 1;
  for v_case in select * from (values
    ('active', interval '1 hour', interval '29 minutes', false, true),
    ('idle', interval '1 hour', interval '31 minutes', false, false),
    ('absolute', interval '13 hours', interval '1 minute', false, false),
    ('revoked', interval '1 hour', interval '1 minute', true, false)
  ) as c(name, age, idle, revoked, alive)
  loop
    v_sid := gen_random_uuid();
    insert into public.admin_sessions(session_id, user_id, started_at, last_seen_at, expires_at, revoked_at)
    values (v_sid, v_admin, now() - v_case.age, now() - v_case.idle, now() - v_case.age + interval '12 hours',
            case when v_case.revoked then now() end);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal2', 'session_id', v_sid)::text, true);
    execute 'set local role authenticated';

    if private.is_admin_authorized() <> v_case.alive then raise exception '% session: wrong authorization', v_case.name; end if;
    begin
      perform public.establish_admin_session();
      if not v_case.alive then raise exception '% session was re-established', v_case.name; end if;
    exception when object_not_in_prerequisite_state then
      if v_case.alive then raise exception 'active session was refused'; end if;
    end;
    if public.touch_admin_session() <> v_case.alive then raise exception '% session: wrong touch result', v_case.name; end if;
    if private.is_admin_authorized() <> v_case.alive then raise exception '% session: authorization changed', v_case.name; end if;

    execute 'reset role';
  end loop;

  -- A new sign-in has a new session identifier and is established normally, with a 12-hour limit.
  v_sid := gen_random_uuid();
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal2', 'session_id', v_sid)::text, true);
  execute 'set local role authenticated';
  if public.establish_admin_session() <> now() + interval '12 hours' then raise exception 'a new session got the wrong limit'; end if;
  if not private.is_admin_authorized() then raise exception 'a new session was not authorized'; end if;
  execute 'reset role';
end $$;

rollback;

select count(*) as leftover_sessions from public.admin_sessions where started_at < now() - interval '12 hours 30 minutes' and revoked_at is null and last_seen_at > now() - interval '2 minutes';
