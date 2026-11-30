begin;

create or replace function private.excerpt_is_visible(excerpt_row public.excerpts)
returns boolean language sql stable set search_path = ''
as $$ select (excerpt_row).deleted_at is null and (excerpt_row).status in ('published','scheduled') and (excerpt_row).publish_at is not null and (excerpt_row).publish_at <= now() $$;

create or replace function private.jwt_user_id() returns uuid language sql stable set search_path='' as $$ select auth.uid() $$;
create or replace function private.jwt_session_id() returns uuid language sql stable set search_path='' as $$ select nullif(auth.jwt()->>'session_id','')::uuid $$;
create or replace function private.is_admin_member() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.admin_users where user_id=auth.uid() and enabled) $$;
create or replace function private.has_aal2() returns boolean language sql stable set search_path='' as $$ select coalesce(auth.jwt()->>'aal','')='aal2' $$;
create or replace function private.has_active_admin_session() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.admin_sessions where session_id=private.jwt_session_id() and user_id=auth.uid() and revoked_at is null and expires_at>now() and last_seen_at>now()-interval '30 minutes') $$;
create or replace function private.is_admin_authorized() returns boolean language sql stable security definer set search_path='' as $$ select private.is_admin_member() and private.has_aal2() and private.has_active_admin_session() $$;
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to anon, authenticated;
grant execute on function private.excerpt_is_visible(public.excerpts) to anon, authenticated;
grant execute on function private.is_admin_member(), private.has_aal2(), private.has_active_admin_session(), private.is_admin_authorized() to authenticated;

create or replace function public.establish_admin_session() returns timestamptz language plpgsql security definer set search_path='' as $$
declare sid uuid:=private.jwt_session_id(); expiry timestamptz:=now()+interval '12 hours';
begin
 if auth.uid() is null or sid is null or not private.is_admin_member() or not private.has_aal2() then raise exception 'not authorized' using errcode='42501'; end if;
 insert into public.admin_sessions(session_id,user_id,started_at,last_seen_at,expires_at,revoked_at) values(sid,auth.uid(),now(),now(),expiry,null)
 on conflict(session_id) do update set last_seen_at=now(), revoked_at=null, expires_at=least(public.admin_sessions.started_at+interval '12 hours',excluded.expires_at);
 return (select expires_at from public.admin_sessions where session_id=sid);
end $$;
create or replace function public.touch_admin_session() returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not private.is_admin_member() or not private.has_aal2() then return false; end if;
 update public.admin_sessions set last_seen_at=now() where session_id=private.jwt_session_id() and user_id=auth.uid() and revoked_at is null and expires_at>now() and last_seen_at>now()-interval '30 minutes';
 return found;
end $$;
create or replace function public.revoke_admin_session() returns void language sql security definer set search_path='' as $$ update public.admin_sessions set revoked_at=now() where session_id=private.jwt_session_id() and user_id=auth.uid() $$;
revoke all on function public.establish_admin_session() from public,anon; revoke all on function public.touch_admin_session() from public,anon; revoke all on function public.revoke_admin_session() from public,anon;
grant execute on function public.establish_admin_session() to authenticated; grant execute on function public.touch_admin_session() to authenticated; grant execute on function public.revoke_admin_session() to authenticated;

alter table public.authors enable row level security; alter table public.books enable row level security; alter table public.book_authors enable row level security; alter table public.editions enable row level security; alter table public.excerpts enable row level security; alter table public.excerpt_topics enable row level security; alter table public.topics enable row level security; alter table public.homepage_sections enable row level security; alter table public.homepage_selections enable row level security; alter table public.site_settings enable row level security; alter table public.navigation_items enable row level security; alter table public.pages enable row level security; alter table public.submissions enable row level security; alter table public.content_reports enable row level security; alter table public.content_revisions enable row level security; alter table public.redirects enable row level security; alter table public.admin_users enable row level security; alter table public.admin_sessions enable row level security; alter table public.admin_activity enable row level security; alter table public.excerpt_working_drafts enable row level security; alter table public.abuse_limits enable row level security;

create policy excerpts_public_read on public.excerpts for select to anon,authenticated using(private.excerpt_is_visible(excerpts));
create policy authors_public_read on public.authors for select to anon,authenticated using(deleted_at is null and exists(select 1 from public.excerpts e where private.excerpt_is_visible(e) and (e.author_id=authors.id or exists(select 1 from public.book_authors ba where ba.book_id=e.book_id and ba.author_id=authors.id))));
create policy books_public_read on public.books for select to anon,authenticated using(deleted_at is null and exists(select 1 from public.excerpts e where e.book_id=books.id and private.excerpt_is_visible(e)));
create policy editions_public_read on public.editions for select to anon,authenticated using(deleted_at is null and exists(select 1 from public.excerpts e where e.edition_id=editions.id and private.excerpt_is_visible(e)));
create policy topics_public_read on public.topics for select to anon,authenticated using(deleted_at is null and exists(select 1 from public.excerpt_topics et join public.excerpts e on e.id=et.excerpt_id where et.topic_id=topics.id and private.excerpt_is_visible(e)));
create policy book_authors_public_read on public.book_authors for select to anon,authenticated using(exists(select 1 from public.excerpts e where e.book_id=book_authors.book_id and private.excerpt_is_visible(e)));
create policy excerpt_topics_public_read on public.excerpt_topics for select to anon,authenticated using(exists(select 1 from public.excerpts e where e.id=excerpt_topics.excerpt_id and private.excerpt_is_visible(e)));
create policy homepage_sections_public_read on public.homepage_sections for select to anon,authenticated using(enabled);
create policy homepage_selections_public_read on public.homepage_selections for select to anon,authenticated using(exists(select 1 from public.homepage_sections hs where hs.id=section_id and hs.enabled) and (excerpt_id is null or exists(select 1 from public.excerpts e where e.id=excerpt_id and private.excerpt_is_visible(e))));
create policy site_settings_public_read on public.site_settings for select to anon,authenticated using(true); create policy navigation_items_public_read on public.navigation_items for select to anon,authenticated using(enabled); create policy pages_public_read on public.pages for select to anon,authenticated using(true); create policy redirects_public_read on public.redirects for select to anon,authenticated using(true);

-- Every table is writable/readable to a fully authorized administrator; private tables have no anonymous policy.
do $$ declare t text; begin foreach t in array array['authors','books','book_authors','editions','excerpts','excerpt_topics','topics','homepage_sections','homepage_selections','site_settings','navigation_items','pages','submissions','content_reports','content_revisions','redirects','admin_users','admin_activity','excerpt_working_drafts'] loop execute format('create policy %I on public.%I for all to authenticated using (private.is_admin_authorized()) with check (private.is_admin_authorized())',t||'_admin_all',t); end loop; end $$;
create policy admin_sessions_own_read on public.admin_sessions for select to authenticated using(user_id=auth.uid() and private.is_admin_member() and private.has_aal2());

revoke all on all tables in schema public from anon,authenticated;
grant select on public.authors,public.books,public.book_authors,public.editions,public.excerpts,public.excerpt_topics,public.topics,public.homepage_sections,public.homepage_selections,public.site_settings,public.navigation_items,public.pages,public.redirects to anon,authenticated;
grant select,insert,update,delete on public.authors,public.books,public.book_authors,public.editions,public.excerpts,public.excerpt_topics,public.topics,public.homepage_sections,public.homepage_selections,public.site_settings,public.navigation_items,public.pages,public.submissions,public.content_reports,public.content_revisions,public.redirects,public.admin_users,public.admin_activity,public.excerpt_working_drafts to authenticated;
grant select on public.admin_sessions to authenticated;

insert into private.schema_migrations(version, description) values ('20261129030300', 'authorization and publication') on conflict (version) do nothing;

commit;
