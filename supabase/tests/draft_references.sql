-- Manual, transaction-scoped verification of 20261208100110_draft_references_and_book_history.sql.
-- Replace the UUID below with the existing enabled administrator Auth user ID, apply the migration, then run the whole
-- script once. Everything happens inside one transaction and the final ROLLBACK is mandatory. Only fixtures created here
-- (slugs starting zzdr) are touched; nothing persists. The last result must show 0.
-- This script must never create a table (see independent_deletion.sql).
begin;
set local statement_timeout = '120s';
set local lock_timeout = '5s';

select set_config('dr.admin_id', 'REPLACE_WITH_EXISTING_ADMIN_USER_UUID', true);
select set_config('dr.session_id', gen_random_uuid()::text, true);

do $$
begin
  if not exists (select 1 from public.admin_users where user_id = current_setting('dr.admin_id')::uuid and enabled) then
    raise exception 'dr.admin_id must be an existing enabled administrator';
  end if;
  if not exists (select 1 from private.schema_migrations where version = '20261208100110') then raise exception 'migration tracking row is missing'; end if;
  if has_function_privilege('anon', 'private.live_draft_snapshot(jsonb)', 'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id, session_id, expires_at) values (current_setting('dr.admin_id')::uuid, current_setting('dr.session_id')::uuid, now() + interval '30 minutes');

create schema zzdr_t;
grant usage on schema zzdr_t to public;
create function zzdr_t.id(p_s text, p_k text) returns uuid language sql stable as $$ select md5(current_setting('dr.session_id') || ':' || p_s || ':' || p_k)::uuid $$;
create function zzdr_t.check(p_ok boolean, p_label text) returns void language plpgsql as $$ begin if p_ok is distinct from true then raise exception 'FAILED: %', p_label; end if; end $$;
-- Author a and b, book k (by a and b), edition e of k, topics t and u.
create function zzdr_t.world(p text) returns void language plpgsql as $$
begin
  insert into public.authors(id, slug, name) values (zzdr_t.id(p,'a'), 'zzdr-'||p||'-a', 'ZZDR '||p||' A'), (zzdr_t.id(p,'b'), 'zzdr-'||p||'-b', 'ZZDR '||p||' B');
  insert into public.books(id, slug, title) values (zzdr_t.id(p,'k'), 'zzdr-'||p||'-book', 'ZZDR '||p||' Book');
  insert into public.book_authors(book_id, author_id, position) values (zzdr_t.id(p,'k'), zzdr_t.id(p,'a'), 0), (zzdr_t.id(p,'k'), zzdr_t.id(p,'b'), 1);
  insert into public.editions(id, book_id, title) values (zzdr_t.id(p,'e'), zzdr_t.id(p,'k'), 'ZZDR '||p||' Edition');
  insert into public.topics(id, slug, name) values (zzdr_t.id(p,'t'), 'zzdr-'||p||'-t', 'ZZDR '||p||' T'), (zzdr_t.id(p,'u'), 'zzdr-'||p||'-u', 'ZZDR '||p||' U');
end $$;
create function zzdr_t.snap(p text) returns jsonb language sql as $$
  select jsonb_build_object('schema',1,'body','ZZDR passage '||p,'title','','slug','','author_id',zzdr_t.id(p,'a')::text,'book_id',zzdr_t.id(p,'k')::text,
    'edition_id',zzdr_t.id(p,'e')::text,'topic_ids',jsonb_build_array(zzdr_t.id(p,'t')::text, zzdr_t.id(p,'u')::text))
$$;
-- A new, never saved draft that names everything in its world.
create function zzdr_t.draft(p text) returns void language plpgsql as $$
begin perform public.admin_save_working_draft(zzdr_t.id(p,'x'), null, null, zzdr_t.snap(p), gen_random_uuid()); end $$;
create function zzdr_t.stored(p text) returns jsonb language sql as $$ select snapshot from public.excerpt_working_drafts where excerpt_id = zzdr_t.id(p,'x') $$;
create function zzdr_t.rev(p_type text, p_id uuid) returns bigint language plpgsql as $$
declare v bigint; begin execute format('select revision from public.%I where id = $1', p_type||'s') into v using p_id; return v; end $$;
create function zzdr_t.recycle(p text, p_type text, k text) returns void language plpgsql as $$
begin perform public.admin_set_source_recycled(p_type, zzdr_t.id(p,k), zzdr_t.rev(p_type, zzdr_t.id(p,k)), true); end $$;
create function zzdr_t.restore(p text, p_type text, k text) returns void language plpgsql as $$
begin perform public.admin_set_source_recycled(p_type, zzdr_t.id(p,k), zzdr_t.rev(p_type, zzdr_t.id(p,k)), false); end $$;
create function zzdr_t.purge(p text, p_type text, k text) returns void language plpgsql as $$
begin perform public.admin_purge_recycled(p_type, zzdr_t.id(p,k), zzdr_t.rev(p_type, zzdr_t.id(p,k)), 'DELETE', gen_random_uuid()); end $$;
create function zzdr_t.publish(p text) returns public.excerpts language plpgsql as $$
declare v public.excerpts; v_draft bigint; v_action text; v_state text;
begin
  select * into v from public.excerpts where id = zzdr_t.id(p,'x');
  select draft_revision into v_draft from public.excerpt_working_drafts where excerpt_id = v.id;
  v_state := private.excerpt_effective_state(v.status, v.publish_at, v.deleted_at);
  v_action := case when v_state = 'published' then 'publish_changes' else 'publish_now' end;
  return public.admin_publish_excerpt(v.id, v_action, gen_random_uuid(), v_state, v.revision, v_draft, null, 'zzdr-'||p||'-x');
end $$;
grant all on all functions in schema zzdr_t to public;

do $$
declare p text;
begin
  foreach p in array array['ra','rb','rt','re','pa','pb','pt','pe','back','kept','stale','commit','live','gone','hist'] loop perform zzdr_t.world(p); end loop;
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('dr.admin_id'), 'role', 'authenticated', 'aal', 'aal2', 'session_id', current_setting('dr.session_id'))::text, true);
set local role authenticated;

-- 1. Recycled author, book, topic and edition: the stored draft drops only that reference and publishes as it is.
do $$
declare p text; k text; v_type text; v_before bigint; s jsonb; r public.excerpts;
begin
  for p, v_type, k in select * from (values ('ra','author','a'),('rb','book','k'),('rt','topic','t'),('re','edition','e')) v loop
    perform zzdr_t.draft(p);
    select draft_revision into v_before from public.excerpt_working_drafts where excerpt_id = zzdr_t.id(p,'x');
    perform zzdr_t.recycle(p, v_type, k);
    s := zzdr_t.stored(p);
    perform zzdr_t.check(position(zzdr_t.id(p,k)::text in s::text) = 0, p||': the draft no longer names the recycled '||v_type);
    perform zzdr_t.check((select draft_revision = v_before from public.excerpt_working_drafts where excerpt_id = zzdr_t.id(p,'x')), p||': the draft version is unchanged');
    perform zzdr_t.check(s->>'author_id' = case when v_type = 'author' then '' else zzdr_t.id(p,'a')::text end, p||': author kept unless it was recycled');
    perform zzdr_t.check(s->>'book_id' = case when v_type = 'book' then '' else zzdr_t.id(p,'k')::text end, p||': book kept unless it was recycled');
    perform zzdr_t.check(s->>'edition_id' = case when v_type in ('book','edition') then '' else zzdr_t.id(p,'e')::text end, p||': edition goes only with itself or its book');
    perform zzdr_t.check(jsonb_array_length(s->'topic_ids') = case when v_type = 'topic' then 1 else 2 end, p||': other topics kept');
    r := zzdr_t.publish(p);
    perform zzdr_t.check(r.status = 'published', p||': published without manual correction');
    perform zzdr_t.check((select count(*) = 0 from public.recycled_links where related_id = r.id and link_kind like 'draft\_%'), p||': nothing remembered about a draft that is gone');
  end loop;
end $$;

-- 2. Permanently deleted author, book, topic and edition.
do $$
declare p text; k text; v_type text; r public.excerpts;
begin
  for p, v_type, k in select * from (values ('pa','author','a'),('pb','book','k'),('pt','topic','t'),('pe','edition','e')) v loop
    perform zzdr_t.draft(p);
    perform zzdr_t.recycle(p, v_type, k);
    perform zzdr_t.purge(p, v_type, k);
    perform zzdr_t.check(position(zzdr_t.id(p,k)::text in zzdr_t.stored(p)::text) = 0, p||': no reference to the deleted '||v_type);
    -- An editor opened before the deletion still sends the old identifier.
    perform public.admin_save_working_draft(zzdr_t.id(p,'x'), (select base_revision from public.excerpt_working_drafts where excerpt_id = zzdr_t.id(p,'x')),
      (select draft_revision from public.excerpt_working_drafts where excerpt_id = zzdr_t.id(p,'x')), zzdr_t.snap(p), gen_random_uuid());
    perform zzdr_t.check(position(zzdr_t.id(p,k)::text in zzdr_t.stored(p)::text) = 0, p||': a stale save does not bring it back');
    r := zzdr_t.publish(p);
    perform zzdr_t.check(r.status = 'published', p||': published after permanent deletion');
  end loop;
end $$;

-- 3. Restoring before publication puts each reference back into the draft.
do $$
declare s jsonb;
begin
  perform zzdr_t.draft('back');
  perform zzdr_t.recycle('back','author','a'); perform zzdr_t.recycle('back','book','k'); perform zzdr_t.recycle('back','topic','t');
  s := zzdr_t.stored('back');
  perform zzdr_t.check(s->>'author_id' = '' and s->>'book_id' = '' and s->>'edition_id' = '' and jsonb_array_length(s->'topic_ids') = 1, 'back: all released');
  perform zzdr_t.restore('back','author','a'); perform zzdr_t.restore('back','book','k'); perform zzdr_t.restore('back','topic','t');
  s := zzdr_t.stored('back');
  perform zzdr_t.check(s->>'author_id' = zzdr_t.id('back','a')::text and s->>'book_id' = zzdr_t.id('back','k')::text and s->>'edition_id' = zzdr_t.id('back','e')::text, 'back: author, book and edition returned');
  perform zzdr_t.check(jsonb_array_length(s->'topic_ids') = 2 and (s->'topic_ids') ? zzdr_t.id('back','t')::text, 'back: topic returned once');
  perform zzdr_t.recycle('back','edition','e'); perform zzdr_t.restore('back','edition','e');
  perform zzdr_t.check(zzdr_t.stored('back')->>'edition_id' = zzdr_t.id('back','e')::text, 'back: edition returned');
end $$;

-- 4. A choice made meanwhile is never overwritten.
do $$
begin
  perform zzdr_t.draft('kept');
  perform zzdr_t.recycle('kept','author','a');
  perform public.admin_save_working_draft(zzdr_t.id('kept','x'), (select base_revision from public.excerpt_working_drafts where excerpt_id = zzdr_t.id('kept','x')),
    (select draft_revision from public.excerpt_working_drafts where excerpt_id = zzdr_t.id('kept','x')),
    jsonb_set(zzdr_t.stored('kept'), '{author_id}', to_jsonb(zzdr_t.id('kept','b')::text)), gen_random_uuid());
  perform zzdr_t.restore('kept','author','a');
  perform zzdr_t.check(zzdr_t.stored('kept')->>'author_id' = zzdr_t.id('kept','b')::text, 'kept: the newer author stays');
end $$;

-- 5. A repeated request with the old reference is recognised as the same request.
do $$
declare v_op uuid := gen_random_uuid(); a public.excerpt_working_drafts; b public.excerpt_working_drafts;
begin
  perform zzdr_t.recycle('stale','author','a');
  a := public.admin_save_working_draft(zzdr_t.id('stale','x'), null, null, zzdr_t.snap('stale'), gen_random_uuid());
  a := public.admin_save_working_draft(zzdr_t.id('stale','x'), a.base_revision, a.draft_revision, zzdr_t.snap('stale') || '{"title":"Second"}', v_op);
  b := public.admin_save_working_draft(zzdr_t.id('stale','x'), a.base_revision, a.draft_revision, zzdr_t.snap('stale') || '{"title":"Second"}', v_op);
  perform zzdr_t.check(a.draft_revision = b.draft_revision and b.snapshot->>'author_id' = '', 'stale: the retry returns the stored draft');
end $$;

-- 6. An explicit save carrying recycled and deleted references succeeds without them; a never-existing one is still refused.
do $$
declare r public.excerpts;
begin
  perform zzdr_t.recycle('commit','author','a'); perform zzdr_t.recycle('commit','topic','t'); perform zzdr_t.purge('commit','topic','t');
  r := public.admin_commit_working_draft(zzdr_t.id('commit','x'), null, null, gen_random_uuid(), 'zzdr-commit-x', null, 'ZZDR passage commit',
    zzdr_t.id('commit','a'), zzdr_t.id('commit','k'), zzdr_t.id('commit','e'), array[zzdr_t.id('commit','t'), zzdr_t.id('commit','u')], null, null, null, null, null, null, null, null, null);
  perform zzdr_t.check(r.author_id is null and r.book_id = zzdr_t.id('commit','k') and r.edition_id = zzdr_t.id('commit','e'), 'commit: valid references kept');
  perform zzdr_t.check((select count(*) = 1 and bool_and(topic_id = zzdr_t.id('commit','u')) from public.excerpt_topics where excerpt_id = r.id), 'commit: only the surviving topic');
  begin
    perform public.admin_commit_working_draft(gen_random_uuid(), null, null, gen_random_uuid(), 'zzdr-never', null, 'ZZDR never', gen_random_uuid(), null, null, '{}', null, null, null, null, null, null, null, null, null);
    raise exception 'FAILED: a never-existing author was accepted';
  exception when foreign_key_violation then null;
  end;
end $$;

-- 7. Product decision: a published excerpt stays public without the recycled author; restoring attributes it again;
--    permanent deletion leaves it published without one. Nothing else is deleted or unpublished.
do $$
declare p text; r public.excerpts;
begin
  foreach p in array array['live','gone'] loop
    perform zzdr_t.draft(p);
    perform public.admin_commit_working_draft(zzdr_t.id(p,'x'), (select base_revision from public.excerpt_working_drafts where excerpt_id = zzdr_t.id(p,'x')),
      (select draft_revision from public.excerpt_working_drafts where excerpt_id = zzdr_t.id(p,'x')), gen_random_uuid(), 'zzdr-'||p||'-x', null, 'ZZDR passage '||p,
      zzdr_t.id(p,'a'), zzdr_t.id(p,'k'), null, '{}', null, null, null, null, null, null, null, null, null);
    r := zzdr_t.publish(p);
    perform zzdr_t.recycle(p,'author','a');
    perform zzdr_t.check((select status = 'published' and author_id is null and deleted_at is null and book_id = zzdr_t.id(p,'k') from public.excerpts where id = r.id), p||': stays published, unattributed');
    perform zzdr_t.check((select deleted_at is null from public.books where id = zzdr_t.id(p,'k')), p||': the book stays');
  end loop;
  perform zzdr_t.restore('live','author','a');
  perform zzdr_t.check((select status = 'published' and author_id = zzdr_t.id('live','a') from public.excerpts where id = zzdr_t.id('live','x')), 'live: attribution restored');
  perform zzdr_t.purge('gone','author','a');
  perform zzdr_t.check((select status = 'published' and author_id is null and deleted_at is null from public.excerpts where id = zzdr_t.id('gone','x')), 'gone: published without an author');
end $$;

-- 8. A recycled book's history keeps its authors, in order, both when recycled and when restored.
do $$
declare v_expected jsonb := jsonb_build_array(zzdr_t.id('hist','a'), zzdr_t.id('hist','b'));
begin
  perform zzdr_t.recycle('hist','book','k');
  perform zzdr_t.check((select snapshot->'author_ids' = v_expected from public.content_revisions where entity_type='book' and entity_id=zzdr_t.id('hist','k') order by revision desc limit 1), 'hist: authors in the recycle entry');
  perform zzdr_t.restore('hist','book','k');
  perform zzdr_t.check((select snapshot->'author_ids' = v_expected from public.content_revisions where entity_type='book' and entity_id=zzdr_t.id('hist','k') order by revision desc limit 1), 'hist: authors in the restore entry');
  perform zzdr_t.check((select array_agg(author_id order by position) = array[zzdr_t.id('hist','a'), zzdr_t.id('hist','b')] from public.book_authors where book_id = zzdr_t.id('hist','k')), 'hist: links restored in order');
end $$;

reset role;
select 'draft reference checks passed' as result;
rollback;

select count(*) as leftover_zzdr_rows from (
  select 1 from public.excerpts where slug like 'zzdr-%' or body like 'ZZDR %' union all select 1 from public.authors where slug like 'zzdr-%'
  union all select 1 from public.books where slug like 'zzdr-%' union all select 1 from public.topics where slug like 'zzdr-%'
  union all select 1 from pg_namespace where nspname = 'zzdr_t'
) x;
