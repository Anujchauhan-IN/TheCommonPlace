-- Manual, transaction-scoped verification of 20261207100110_independent_deletion.sql.
-- Replace the UUID below with the existing enabled administrator Auth user ID, apply the migration, then run the whole
-- script once. Everything happens inside one transaction and the final ROLLBACK is mandatory. Only fixtures created here
-- (slugs and titles starting zzid) are touched; nothing persists. The last result must show 0.
-- It supersedes the refusal checks in phase05_bulk_purge.sql and phase04_8.sql, which describe the earlier all-or-nothing rules.
begin;
set local statement_timeout = '120s';
set local lock_timeout = '5s';

select set_config('id.admin_id', 'REPLACE_WITH_EXISTING_ADMIN_USER_UUID', true);
select set_config('id.session_id', gen_random_uuid()::text, true);

do $$
begin
  if not exists (select 1 from public.admin_users where user_id = current_setting('id.admin_id')::uuid and enabled) then
    raise exception 'id.admin_id must be an existing enabled administrator';
  end if;
  if not exists (select 1 from private.schema_migrations where version = '20261207100110') then raise exception 'migration tracking row is missing'; end if;
  if has_function_privilege('anon', 'public.admin_bulk_recycle(jsonb,uuid)', 'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on bulk recycling'; end if;
  if has_function_privilege('anon', 'public.admin_bulk_purge(jsonb,text,uuid)', 'EXECUTE') then raise exception 'anon unexpectedly has EXECUTE on bulk deletion'; end if;
  if has_table_privilege('anon', 'public.recycled_links', 'SELECT') then raise exception 'anon can read remembered links'; end if;
  if not has_function_privilege('authenticated', 'public.admin_bulk_restore(jsonb,uuid)', 'EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
  if exists (select 1 from pg_constraint where conrelid in ('public.excerpts'::regclass,'public.editions'::regclass,'public.book_authors'::regclass,'public.excerpt_topics'::regclass,'public.homepage_selections'::regclass)
             and contype = 'f' and confdeltype = 'r') then raise exception 'a restrictive foreign key remains on a content relationship'; end if;
end $$;

insert into public.admin_sessions(user_id, session_id, expires_at) values (current_setting('id.admin_id')::uuid, current_setting('id.session_id')::uuid, now() + interval '30 minutes');

-- One complete family per scenario: author a, book b (by a), edition e (of b), topics t and u, excerpts x (everything) and y (book and edition only).
-- The helpers live in a schema created, and rolled back, by this script. This script must never create a table: the hosted SQL
-- Editor can add "alter table ... enable row level security" for each new table to the END of what it runs, which is after the
-- final ROLLBACK, and the run then fails with 3F000 (schema does not exist). Fixture ids are therefore computed, not stored.
create schema zzid_t;
grant usage on schema zzid_t to public;
-- The same scenario and key always give the same id within one run; the per-run session id makes each run's ids new.
create function zzid_t.id(p_s text, p_k text) returns uuid language sql stable as $$ select md5(current_setting('id.session_id') || ':' || p_s || ':' || p_k)::uuid $$;
create function zzid_t.world(p text) returns void language plpgsql as $$
declare v_section uuid;
begin
  insert into public.authors(id, slug, name) values (zzid_t.id(p,'a'), 'zzid-'||p||'-author', 'ZZID '||p||' Author');
  insert into public.books(id, slug, title) values (zzid_t.id(p,'b'), 'zzid-'||p||'-book', 'ZZID '||p||' Book');
  insert into public.book_authors(book_id, author_id, position) values (zzid_t.id(p,'b'), zzid_t.id(p,'a'), 0);
  insert into public.editions(id, book_id, title) values (zzid_t.id(p,'e'), zzid_t.id(p,'b'), 'ZZID '||p||' Edition');
  insert into public.topics(id, slug, name) values (zzid_t.id(p,'t'), 'zzid-'||p||'-topic', 'ZZID '||p||' Topic'), (zzid_t.id(p,'u'), 'zzid-'||p||'-other', 'ZZID '||p||' Other');
  insert into public.excerpts(id, slug, body, status, author_id, book_id, edition_id)
    values (zzid_t.id(p,'x'), 'zzid-'||p||'-x', 'ZZID passage x '||p, 'draft', zzid_t.id(p,'a'), zzid_t.id(p,'b'), zzid_t.id(p,'e'));
  insert into public.excerpts(id, slug, body, status, book_id, edition_id)
    values (zzid_t.id(p,'y'), 'zzid-'||p||'-y', 'ZZID passage y '||p, 'draft', zzid_t.id(p,'b'), zzid_t.id(p,'e'));
  insert into public.excerpt_topics(excerpt_id, topic_id) values (zzid_t.id(p,'x'), zzid_t.id(p,'t')), (zzid_t.id(p,'x'), zzid_t.id(p,'u')), (zzid_t.id(p,'y'), zzid_t.id(p,'t'));
end $$;
create function zzid_t.rev(p_type text, p_id uuid) returns bigint language plpgsql as $$
declare v bigint; begin execute format('select revision from public.%I where id = $1', p_type||'s') into v using p_id; return v; end $$;
create function zzid_t.item(p text, p_type text, k text, p_offset bigint default 0) returns jsonb language sql as $$
  select jsonb_build_object('type', p_type, 'id', zzid_t.id(p, k), 'revision', zzid_t.rev(p_type, zzid_t.id(p, k)) + p_offset)
$$;
create function zzid_t.recycle(p text, p_type text, k text) returns void language plpgsql as $$
begin perform public.admin_set_source_recycled(p_type, zzid_t.id(p,k), zzid_t.rev(p_type, zzid_t.id(p,k)), true); end $$;
create function zzid_t.restore(p text, p_type text, k text) returns void language plpgsql as $$
begin perform public.admin_set_source_recycled(p_type, zzid_t.id(p,k), zzid_t.rev(p_type, zzid_t.id(p,k)), false); end $$;
create function zzid_t.purge(p text, p_type text, k text) returns void language plpgsql as $$
begin perform public.admin_purge_recycled(p_type, zzid_t.id(p,k), zzid_t.rev(p_type, zzid_t.id(p,k)), 'DELETE', gen_random_uuid()); end $$;
create function zzid_t.recycle_excerpt(p text, k text) returns void language plpgsql as $$
declare v public.excerpts;
begin
  select * into v from public.excerpts where id = zzid_t.id(p,k);
  if v.status = 'draft' then raise exception 'use an unpublished excerpt'; end if;
  perform public.admin_recycle_excerpt(v.id, v.revision, private.excerpt_effective_state(v.status, v.publish_at, v.deleted_at), gen_random_uuid());
end $$;
create function zzid_t.count_of(p_sql text) returns bigint language plpgsql as $$ declare v bigint; begin execute p_sql into v; return v; end $$;
create function zzid_t.check(p_ok boolean, p_label text) returns void language plpgsql as $$ begin if p_ok is distinct from true then raise exception 'FAILED: %', p_label; end if; end $$;
create function zzid_t.refused(p_sql text, p_code text, p_label text) returns void language plpgsql as $$
declare v_state text;
begin
  begin execute p_sql; exception when others then get stacked diagnostics v_state = returned_sqlstate;
    if v_state <> p_code then raise exception '% failed with % instead of %', p_label, v_state, p_code; end if; return; end;
  raise exception '% was allowed', p_label;
end $$;
grant all on function zzid_t.world(text), zzid_t.id(text,text), zzid_t.rev(text,uuid), zzid_t.item(text,text,text,bigint), zzid_t.recycle(text,text,text), zzid_t.restore(text,text,text),
  zzid_t.purge(text,text,text), zzid_t.recycle_excerpt(text,text), zzid_t.count_of(text), zzid_t.check(boolean,text), zzid_t.refused(text,text,text) to public;

do $$
declare p text;
begin
  foreach p in array array['a1','a2','b1','b2','e1','t1','x1','pa','pb','pe','pt','gone','late','bulk','bulk2','bulk3','bulk4','pub','home','sec','ord','col','ba1','ba2','bb1','bb2','bc','pu1','pu2','rb1','rb2'] loop perform zzid_t.world(p); end loop;
end $$;
-- An unpublished excerpt for the single-excerpt checks, and a homepage placement for it.
update public.excerpts set status = 'unpublished' where slug in ('zzid-x1-x', 'zzid-home-x', 'zzid-pub-x');
update public.excerpts set status = 'published', publish_at = now() - interval '1 day', first_published_at = now() - interval '1 day' where slug = 'zzid-pub-x';
do $$
declare v_section uuid;
begin
  select id into v_section from public.homepage_sections order by position limit 1;
  if v_section is null then raise exception 'no homepage section'; end if;
  insert into public.homepage_selections(section_id, position, excerpt_id) values (v_section, 9001, zzid_t.id('home','x'));
  insert into public.homepage_selections(section_id, position, author_id) values (v_section, 9002, zzid_t.id('home','a'));
  insert into public.homepage_selections(section_id, position, book_id) values (v_section, 9003, zzid_t.id('home','b'));
  insert into public.homepage_selections(section_id, position, topic_id) values (v_section, 9004, zzid_t.id('home','t'));
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('id.admin_id'), 'role', 'authenticated', 'aal', 'aal2', 'session_id', current_setting('id.session_id'))::text, true);
set local role authenticated;

-- 1-2. An author is deleted alone: the book and the excerpts stay, only the author association goes. Restoring puts it back.
do $$
begin
  perform zzid_t.recycle('a1','author','a');
  perform zzid_t.check((select deleted_at is null from public.books where id = zzid_t.id('a1','b')), 'book survives its author');
  perform zzid_t.check((select author_id is null and deleted_at is null from public.excerpts where id = zzid_t.id('a1','x')), 'excerpt survives, author emptied');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where author_id = %L', zzid_t.id('a1','a'))) = 0, 'book author link removed');
  perform zzid_t.check((select book_id = zzid_t.id('a1','b') and edition_id = zzid_t.id('a1','e') from public.excerpts where id = zzid_t.id('a1','x')), 'other relationships of the excerpt remain');
  perform zzid_t.restore('a1','author','a');
  perform zzid_t.check((select author_id = zzid_t.id('a1','a') from public.excerpts where id = zzid_t.id('a1','x')), 'excerpt author restored');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where author_id = %L and book_id = %L', zzid_t.id('a1','a'), zzid_t.id('a1','b'))) = 1, 'book author link restored');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.recycled_links where owner_id = %L', zzid_t.id('a1','a'))) = 0, 'remembered links cleared after restore');
end $$;

-- 3-4. A book is deleted alone: editions and excerpts stay, the book association goes, the authors of the book are untouched.
do $$
begin
  perform zzid_t.recycle('b1','book','b');
  perform zzid_t.check((select deleted_at is null and book_id is null from public.editions where id = zzid_t.id('b1','e')), 'edition survives its book without one');
  perform zzid_t.check((select deleted_at is null and book_id is null and edition_id is null and author_id = zzid_t.id('b1','a') from public.excerpts where id = zzid_t.id('b1','x')), 'excerpt survives; book and edition emptied, author kept');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where book_id = %L', zzid_t.id('b1','b'))) = 0, 'the recycled book released its author links');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.recycled_links where owner_type = %L and owner_id = %L and link_kind = %L', 'book', zzid_t.id('b1','b'), 'book_author')) = 1, 'the author link is remembered');
  perform zzid_t.restore('b1','book','b');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where book_id = %L and author_id = %L and position = 0', zzid_t.id('b1','b'), zzid_t.id('b1','a'))) = 1, 'the author link of the book is restored');
  perform zzid_t.check((select book_id = zzid_t.id('b1','b') from public.editions where id = zzid_t.id('b1','e')), 'edition book restored');
  perform zzid_t.check((select book_id = zzid_t.id('b1','b') and edition_id = zzid_t.id('b1','e') from public.excerpts where id = zzid_t.id('b1','x')), 'excerpt book and edition restored');
end $$;

-- 5. An edition is deleted alone: excerpts stay with their book.
do $$
begin
  perform zzid_t.recycle('e1','edition','e');
  perform zzid_t.check((select deleted_at is null and edition_id is null and book_id = zzid_t.id('e1','b') from public.excerpts where id = zzid_t.id('e1','x')), 'excerpt keeps its book when its edition is recycled');
  perform zzid_t.check((select count(*) = 2 from public.excerpts where book_id = zzid_t.id('e1','b') and deleted_at is null), 'both excerpts survive');
  perform zzid_t.restore('e1','edition','e');
  perform zzid_t.check((select edition_id = zzid_t.id('e1','e') from public.excerpts where id = zzid_t.id('e1','x')), 'excerpt edition restored');
end $$;

-- 6. A topic is deleted alone: only the topic association goes.
do $$
begin
  perform zzid_t.recycle('t1','topic','t');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.excerpt_topics where topic_id = %L', zzid_t.id('t1','t'))) = 0, 'topic links removed');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.excerpt_topics where topic_id = %L', zzid_t.id('t1','u'))) = 1, 'unrelated topic link remains');
  perform zzid_t.check((select count(*) = 2 and bool_and(deleted_at is null) from public.excerpts where slug like 'zzid-t1-%'), 'excerpts survive');
  perform zzid_t.restore('t1','topic','t');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.excerpt_topics where topic_id = %L', zzid_t.id('t1','t'))) = 2, 'topic links restored');
end $$;

-- 7. An excerpt is deleted alone, without being published again by restoring; its homepage placement is released.
do $$
declare v_status text;
begin
  perform zzid_t.recycle_excerpt('home','x');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.homepage_selections where excerpt_id = %L', zzid_t.id('home','x'))) = 0, 'excerpt placement released');
  perform zzid_t.check((select deleted_at is null from public.authors where id = zzid_t.id('home','a')), 'the excerpt''s author is untouched');
  perform public.admin_restore_excerpt(zzid_t.id('home','x'), zzid_t.rev('excerpt', zzid_t.id('home','x')), gen_random_uuid());
  select status::text into v_status from public.excerpts where id = zzid_t.id('home','x');
  perform zzid_t.check(v_status = 'unpublished', 'a restored excerpt stays unpublished');
  perform zzid_t.recycle_excerpt('pub','x');
  perform public.admin_restore_excerpt(zzid_t.id('pub','x'), zzid_t.rev('excerpt', zzid_t.id('pub','x')), gen_random_uuid());
  perform zzid_t.check((select status::text = 'unpublished' from public.excerpts where id = zzid_t.id('pub','x')), 'a formerly published excerpt is not republished');
end $$;

-- Homepage placements of a recycled author, book or topic are released; none refuses the recycling.
do $$
begin
  perform zzid_t.recycle('home','author','a'); perform zzid_t.recycle('home','book','b'); perform zzid_t.recycle('home','topic','t');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.homepage_selections where author_id = %L or book_id = %L or topic_id = %L', zzid_t.id('home','a'), zzid_t.id('home','b'), zzid_t.id('home','t'))) = 0, 'placements of recycled records released');
end $$;

-- 8-10. Permanent deletion of each recycled kind keeps the survivors valid and leaves no stale reference.
do $$
begin
  perform zzid_t.recycle('pa','author','a'); perform zzid_t.purge('pa','author','a');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.authors where id = %L', zzid_t.id('pa','a'))) = 0, 'author purged');
  perform zzid_t.check((select count(*) = 1 from public.books where id = zzid_t.id('pa','b') and deleted_at is null), 'book survives a purged author');
  perform zzid_t.check((select count(*) = 2 and bool_and(author_id is null) from public.excerpts where slug like 'zzid-pa-%'), 'excerpts survive a purged author');

  perform zzid_t.recycle('pb','book','b'); perform zzid_t.purge('pb','book','b');
  perform zzid_t.check((select count(*) = 1 and bool_and(book_id is null) from public.editions where id = zzid_t.id('pb','e')), 'edition survives a purged book');
  perform zzid_t.check((select count(*) = 2 and bool_and(book_id is null and edition_id is null) from public.excerpts where slug like 'zzid-pb-%'), 'excerpts survive a purged book');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where book_id = %L', zzid_t.id('pb','b'))) = 0, 'book author rows go with their book');
  perform zzid_t.check((select deleted_at is null from public.authors where id = zzid_t.id('pb','a')), 'the book''s author survives');

  perform zzid_t.recycle('pe','edition','e'); perform zzid_t.purge('pe','edition','e');
  perform zzid_t.check((select count(*) = 2 and bool_and(edition_id is null and book_id = zzid_t.id('pe','b')) from public.excerpts where slug like 'zzid-pe-%'), 'excerpts survive a purged edition');

  perform zzid_t.recycle('pt','topic','t'); perform zzid_t.purge('pt','topic','t');
  perform zzid_t.check((select count(*) = 2 from public.excerpts where slug like 'zzid-pt-%' and deleted_at is null), 'excerpts survive a purged topic');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.excerpt_topics where topic_id = %L', zzid_t.id('pt','t'))) = 0, 'no link to a purged topic');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.recycled_links where owner_id in (%L,%L,%L,%L)', zzid_t.id('pa','a'), zzid_t.id('pb','b'), zzid_t.id('pe','e'), zzid_t.id('pt','t'))) = 0, 'no remembered links of purged records');
end $$;

-- A recycled record whose references were added behind the application's back is still deletable: the foreign keys release them.
do $$
begin
  perform zzid_t.recycle('late','author','a');
  reset role;
  update public.excerpts set author_id = zzid_t.id('late','a') where id = zzid_t.id('late','x');
  insert into public.homepage_selections(section_id, position, author_id) select id, 9100, zzid_t.id('late','a') from public.homepage_sections order by position limit 1;
  set local role authenticated;
  perform zzid_t.purge('late','author','a');
  perform zzid_t.check((select author_id is null from public.excerpts where id = zzid_t.id('late','x')), 'late reference emptied');
  perform zzid_t.check(zzid_t.count_of('select count(*) from public.homepage_selections where position = 9100') = 0, 'late placement removed');
end $$;

-- 11. Restoring when the former related record is already permanently gone: the survivor is restored without that link.
do $$
begin
  perform zzid_t.recycle('gone','author','a');          -- remembers excerpt x (author) and book b (author link)
  perform zzid_t.recycle('gone','book','b');             -- the book is recycled and then deleted for good
  perform zzid_t.purge('gone','book','b');
  perform zzid_t.restore('gone','author','a');
  perform zzid_t.check((select author_id = zzid_t.id('gone','a') from public.excerpts where id = zzid_t.id('gone','x')), 'surviving excerpt relinked');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where author_id = %L', zzid_t.id('gone','a'))) = 0, 'no link to the purged book');
  perform zzid_t.check(zzid_t.count_of('select count(*) from public.book_authors ba where not exists (select 1 from public.books b where b.id = ba.book_id)') = 0, 'no dangling book author row');
end $$;

-- 12. Batch recycling: independent records, one stale and one missing; the rest are processed and each outcome is reported.
do $$
declare r jsonb; v_op uuid := gen_random_uuid(); v_items jsonb;
begin
  v_items := jsonb_build_array(zzid_t.item('bulk','author','a'), zzid_t.item('bulk','topic','t'), zzid_t.item('bulk','book','b', 7),
    jsonb_build_object('type','topic','id',gen_random_uuid(),'revision',1), zzid_t.item('bulk','edition','e'));
  r := public.admin_bulk_recycle(v_items, v_op);
  perform zzid_t.check(jsonb_array_length(r->'processed') = 3 and jsonb_array_length(r->'skipped') = 2 and (r->>'repeated')::boolean = false, 'three processed, two skipped');
  perform zzid_t.check((select bool_and(s->>'code' in ('40001','P0002') and length(s->>'reason') > 0 and s ? 'label') from jsonb_array_elements(r->'skipped') s), 'every skipped record has a code, a label and a reason');
  perform zzid_t.check((select deleted_at is not null from public.authors where id = zzid_t.id('bulk','a')) and (select deleted_at is not null from public.topics where id = zzid_t.id('bulk','t'))
    and (select deleted_at is not null from public.editions where id = zzid_t.id('bulk','e')) and (select deleted_at is null from public.books where id = zzid_t.id('bulk','b')), 'only the eligible records were recycled');
  perform zzid_t.check((select count(*) = 2 and bool_and(deleted_at is null) from public.excerpts where slug like 'zzid-bulk-%'), 'no excerpt was recycled');
  -- The same submission again changes nothing and reports the same outcome.
  r := public.admin_bulk_recycle(v_items, v_op);
  perform zzid_t.check((r->>'repeated')::boolean and jsonb_array_length(r->'processed') = 3 and jsonb_array_length(r->'skipped') = 2, 'a repeated submission returns the stored result');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.admin_activity where action = ''bulk.recycled'' and entity_id = %L', v_op)) = 1, 'a repeated submission records one audit entry');
  perform zzid_t.refused(format('select public.admin_bulk_recycle(%L::jsonb, %L)', jsonb_build_array(zzid_t.item('bulk','book','b')), v_op), '22023', 'identifier reused for another selection');
end $$;

-- 13. Batch restoring and deleting: partial outcomes, with the reason for each skipped record.
do $$
declare r jsonb; v_items jsonb;
begin
  v_items := jsonb_build_array(zzid_t.item('bulk','author','a'), zzid_t.item('bulk','topic','t'), zzid_t.item('bulk','book','b'), zzid_t.item('bulk','edition','e', 3));
  r := public.admin_bulk_restore(v_items, gen_random_uuid());
  perform zzid_t.check(jsonb_array_length(r->'processed') = 2 and jsonb_array_length(r->'skipped') = 2, 'two restored, two skipped (active, stale)');
  perform zzid_t.check((select deleted_at is null from public.authors where id = zzid_t.id('bulk','a')), 'restored author is active');
  perform zzid_t.check((select author_id = zzid_t.id('bulk','a') from public.excerpts where id = zzid_t.id('bulk','x')), 'bulk restore relinked the excerpt');
  perform zzid_t.check((select count(*) = 2 and bool_and(status = 'draft') from public.excerpts where slug like 'zzid-bulk-%'), 'bulk restore published nothing');
  -- Delete: one recycled and current, one active (refused), one stale.
  perform zzid_t.recycle('bulk2','author','a'); perform zzid_t.recycle('bulk2','topic','t'); perform zzid_t.recycle('bulk2','edition','e');
  v_items := jsonb_build_array(zzid_t.item('bulk2','author','a'), zzid_t.item('bulk2','topic','t'), zzid_t.item('bulk2','edition','e', 4), zzid_t.item('bulk2','book','b'));
  r := public.admin_bulk_purge(v_items, 'DELETE', gen_random_uuid());
  perform zzid_t.check(jsonb_array_length(r->'processed') = 2 and jsonb_array_length(r->'skipped') = 2, 'two deleted, two skipped');
  perform zzid_t.check((select bool_or(s->>'code' = '55000') and bool_or(s->>'code' = '40001') from jsonb_array_elements(r->'skipped') s), 'the active and the stale record are explained');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.authors where id = %L', zzid_t.id('bulk2','a'))) = 0 and zzid_t.count_of(format('select count(*) from public.editions where id = %L', zzid_t.id('bulk2','e'))) = 1, 'only the eligible records were deleted');
  perform zzid_t.check((select count(*) = 2 from public.excerpts where slug like 'zzid-bulk2-%' and deleted_at is null), 'excerpts survive a batch deletion');
  perform zzid_t.refused(format('select public.admin_bulk_purge(%L::jsonb, %L, gen_random_uuid())', jsonb_build_array(zzid_t.item('bulk2','topic','u')), 'delete'), '22023', 'wrong confirmation');
end $$;

-- 14. Ten eligible records are all processed, in one call.
do $$
declare r jsonb; v_items jsonb := '[]'::jsonb; p text;
begin
  foreach p in array array['bulk3','bulk4'] loop
    v_items := v_items || jsonb_build_array(zzid_t.item(p,'author','a'), zzid_t.item(p,'book','b'), zzid_t.item(p,'edition','e'), zzid_t.item(p,'topic','t'), zzid_t.item(p,'topic','u'));
  end loop;
  r := public.admin_bulk_recycle(v_items, gen_random_uuid());
  perform zzid_t.check(jsonb_array_length(r->'processed') = 10 and jsonb_array_length(r->'skipped') = 0, 'ten of ten recycled');
  perform zzid_t.check((select count(*) = 4 and bool_and(deleted_at is null and author_id is null and book_id is null and edition_id is null) from public.excerpts where slug like 'zzid-bulk3-%' or slug like 'zzid-bulk4-%'), 'all excerpts survived ten recycled records');
  perform zzid_t.check(zzid_t.count_of('select count(*) from public.excerpt_topics where excerpt_id in (select id from public.excerpts where slug like ''zzid-bulk3-%'' or slug like ''zzid-bulk4-%'')') = 0, 'topic links released');
  r := public.admin_bulk_purge((select jsonb_agg(jsonb_build_object('type', i->>'type', 'id', i->>'id', 'revision', zzid_t.rev(i->>'type', (i->>'id')::uuid))) from jsonb_array_elements(v_items) i), 'DELETE', gen_random_uuid());
  perform zzid_t.check(jsonb_array_length(r->'processed') = 10 and jsonb_array_length(r->'skipped') = 0, 'ten of ten deleted');
  perform zzid_t.check((select count(*) = 4 and bool_and(deleted_at is null) from public.excerpts where slug like 'zzid-bulk3-%' or slug like 'zzid-bulk4-%'), 'excerpts survive ten deleted records');
  perform zzid_t.check(zzid_t.count_of('select count(*) from public.excerpts e where e.author_id is not null and not exists (select 1 from public.authors a where a.id = e.author_id)') = 0
    and zzid_t.count_of('select count(*) from public.excerpts e where e.book_id is not null and not exists (select 1 from public.books a where a.id = e.book_id)') = 0
    and zzid_t.count_of('select count(*) from public.excerpts e where e.edition_id is not null and not exists (select 1 from public.editions a where a.id = e.edition_id)') = 0, 'no stale reference remains');
end $$;

-- 15. Authorization: anonymous, a stranger, AAL1 and an inactive session are all refused, and nothing changes.
-- Author links of a book: saved positions, deterministic fallback, no overwriting, ordinary restore rules.
do $$
declare v_b uuid := zzid_t.id('ord','b'); v_a uuid := zzid_t.id('ord','a'); v_c uuid := gen_random_uuid(); v_d uuid := gen_random_uuid(); v_e uuid := gen_random_uuid(); v_f uuid := gen_random_uuid();
begin
  insert into public.authors(id,slug,name) values (v_c,'zzid-ord-c','ZZID ord C'),(v_d,'zzid-ord-d','ZZID ord D'),(v_e,'zzid-ord-e','ZZID ord E'),(v_f,'zzid-ord-f','ZZID ord F');
  insert into public.book_authors(book_id,author_id,position) values (v_b,v_c,1),(v_b,v_d,2);
  -- Recycling the book releases all three links and remembers where each stood.
  perform zzid_t.recycle('ord','book','b');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where book_id = %L', v_b)) = 0, 'recycled book released its author links');
  perform zzid_t.check((select array_agg(position order by position) = array[0,1,2] from public.recycled_links where owner_type='book' and owner_id=v_b and link_kind='book_author'), 'original positions remembered');
  perform zzid_t.check((select count(*) = 3 from public.authors where id in (v_a,v_c,v_d) and deleted_at is null), 'the authors themselves are untouched');
  -- While it is recycled: author D is recycled, and a link is made by hand at position 0 (taken in the saved order).
  perform zzid_t.recycle('ord','author','a'); perform zzid_t.restore('ord','author','a');
  update public.authors set deleted_at = now() where id = v_d;
  insert into public.book_authors(book_id,author_id,position) values (v_b,v_f,0);
  perform zzid_t.restore('ord','book','b');
  perform zzid_t.check((select position = 0 from public.book_authors where book_id=v_b and author_id=v_f), 'a link made meanwhile keeps its position');
  perform zzid_t.check((select position = 1 from public.book_authors where book_id=v_b and author_id=v_a), 'author A, whose position 0 is taken, gets the first free position after the last');
  perform zzid_t.check((select position = 2 from public.book_authors where book_id=v_b and author_id=v_c), 'author C, whose position 1 was just used, follows deterministically in saved order');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.book_authors where book_id = %L and author_id = %L', v_b, v_d)) = 0, 'a recycled author is not restored to the book');
  perform zzid_t.check(zzid_t.count_of(format('select count(*) from public.recycled_links where owner_type = %L and owner_id = %L and link_kind = %L and related_id = %L and position = 2', 'author', v_d, 'book_author', v_b)) = 1, 'the skipped link is remembered by the author with its saved position');
  update public.authors set deleted_at = null where id = v_d;
  perform zzid_t.check((select position = 3 from public.book_authors where book_id=v_b and author_id=v_d), 'restoring the author uses the first free position when its saved one is taken');
  -- Author restoration: saved position when free ...
  update public.authors set deleted_at = now() where id = v_c;
  perform zzid_t.check((select count(*) = 0 from public.book_authors where author_id = v_c), 'recycled author released its link');
  update public.authors set deleted_at = null where id = v_c;
  perform zzid_t.check((select position = 2 from public.book_authors where book_id=v_b and author_id=v_c), 'restored author gets its original position when it is free');
  perform zzid_t.check((select array_agg(author_id order by position) = array[v_f,v_a,v_c,v_d] from public.book_authors where book_id=v_b), 'unrelated authors keep their order');
  -- ... and the next free one when it was taken meanwhile, without touching the author who took it.
  update public.authors set deleted_at = now() where id = v_c;
  insert into public.book_authors(book_id,author_id,position) values (v_b,v_e,2);
  update public.authors set deleted_at = null where id = v_c;
  perform zzid_t.check((select position = 2 from public.book_authors where book_id=v_b and author_id=v_e), 'the author who took the position is not overwritten');
  perform zzid_t.check((select position = 4 from public.book_authors where book_id=v_b and author_id=v_c), 'fallback is the first position after the last');
  perform zzid_t.check((select count(*) = 5 from public.book_authors where book_id=v_b), 'no link lost or duplicated');
end $$;

-- Permanent deletion cleans only its own remembered links; identical identifiers in different tables stay apart.
do $$
declare v_x uuid := gen_random_uuid(); v_y uuid := gen_random_uuid(); v_book uuid := zzid_t.id('col','b'); v_edition uuid := zzid_t.id('col','e'); v_author uuid := zzid_t.id('col','a');
  v_ex uuid := zzid_t.id('col','x');
begin
  -- An author and a topic that share one identifier, each with a remembered link to the same excerpt.
  insert into public.authors(id,slug,name) values (v_x,'zzid-col-same','ZZID col same author');
  insert into public.topics(id,slug,name) values (v_x,'zzid-col-same','ZZID col same topic');
  update public.excerpts set author_id = v_x where id = v_ex;
  insert into public.excerpt_topics(excerpt_id,topic_id) values (v_ex,v_x);
  update public.authors set deleted_at = now() where id = v_x;
  update public.topics set deleted_at = now() where id = v_x;
  perform zzid_t.check((select count(*) = 2 from public.recycled_links where owner_id = v_x), 'both remembered links exist');
  perform public.admin_purge_recycled('topic', v_x, zzid_t.rev('topic', v_x), 'DELETE', gen_random_uuid());
  perform zzid_t.check((select count(*) = 1 and bool_and(owner_type = 'author') from public.recycled_links where owner_id = v_x), 'purging the topic kept the author''s remembered link');
  update public.authors set deleted_at = null where id = v_x;
  perform zzid_t.check((select author_id = v_x from public.excerpts where id = v_ex), 'the author still gets its excerpt back');
  -- An excerpt that shares an identifier with an edition remembered by a recycled book.
  perform zzid_t.recycle('col','book','b');
  insert into public.excerpts(id,slug,body,status) values (v_edition,'zzid-col-same-x','ZZID passage same id','draft');
  update public.excerpts set deleted_at = now() where id = v_edition;
  perform public.admin_purge_recycled('excerpt', v_edition, zzid_t.rev('excerpt', v_edition), 'DELETE', gen_random_uuid());
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='book' and owner_id=v_book and link_kind='edition_book' and related_id=v_edition), 'purging an excerpt kept the book''s link to the edition with the same identifier');
  -- Purging an author removes the book's remembered link to that author only.
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='book' and owner_id=v_book and link_kind='book_author' and related_id=v_author), 'the book remembers its author');
  update public.authors set deleted_at = now() where id = v_author;
  perform public.admin_purge_recycled('author', v_author, zzid_t.rev('author', v_author), 'DELETE', gen_random_uuid());
  perform zzid_t.check((select count(*) = 0 from public.recycled_links where related_id = v_author or owner_id = v_author), 'purged author left no remembered link');
  perform zzid_t.check((select count(*) >= 1 from public.recycled_links where owner_type='book' and owner_id=v_book and link_kind='edition_book'), 'the book''s other remembered links remain');
  -- Purging the edition removes the book's links that point at it; purging the book removes the rest and any author memory of it.
  update public.editions set deleted_at = now() where id = v_edition;
  perform public.admin_purge_recycled('edition', v_edition, zzid_t.rev('edition', v_edition), 'DELETE', gen_random_uuid());
  perform zzid_t.check((select count(*) = 0 from public.recycled_links where related_id = v_edition or extra_id = v_edition or owner_id = v_edition), 'purged edition left no remembered link');
  perform zzid_t.check((select count(*) > 0 from public.recycled_links where owner_type='book' and owner_id=v_book), 'the book keeps links to what remains');
end $$;

-- The same book-author link remembered from either side, in both recycling orders and both restoring orders.
-- ba*: book recycled first, then its author.  bb*: author recycled first, then the book.  *1: restore the first-recycled record
-- first; *2: restore the other one first.  Each case ends with exactly one link at the original position, unrelated links untouched,
-- and nothing remembered about that link.
do $$
declare
  c record; v_a uuid; v_b uuid; v_z uuid;
begin
  for c in select * from (values ('ba1','b','b','a'),('ba2','b','a','b'),('bb1','a','a','b'),('bb2','a','b','a')) as t(p, first_recycled, first_restored, second_restored) loop
    v_a := zzid_t.id(c.p,'a'); v_b := zzid_t.id(c.p,'b'); v_z := gen_random_uuid();
    insert into public.authors(id,slug,name) values (v_z,'zzid-'||c.p||'-z','ZZID '||c.p||' Z');
    insert into public.book_authors(book_id,author_id,position) values (v_b,v_z,1);
    if c.first_recycled = 'b' then
      perform zzid_t.recycle(c.p,'book','b'); perform zzid_t.recycle(c.p,'author','a');
    else
      perform zzid_t.recycle(c.p,'author','a'); perform zzid_t.recycle(c.p,'book','b');
    end if;
    perform zzid_t.check((select count(*) = 0 from public.book_authors where book_id = v_b and author_id = v_a), c.p||': the link is released while either record is recycled');
    perform zzid_t.check((select count(*) = 1 from public.recycled_links where link_kind = 'book_author' and ((owner_type='book' and owner_id=v_b and related_id=v_a) or (owner_type='author' and owner_id=v_a and related_id=v_b))), c.p||': the link is remembered once, by one side');
    perform zzid_t.restore(c.p, case c.first_restored when 'b' then 'book' else 'author' end, c.first_restored);
    perform zzid_t.restore(c.p, case c.second_restored when 'b' then 'book' else 'author' end, c.second_restored);
    perform zzid_t.check((select count(*) = 1 from public.book_authors where book_id = v_b and author_id = v_a), c.p||': exactly one link, not lost and not duplicated');
    perform zzid_t.check((select position = 0 from public.book_authors where book_id = v_b and author_id = v_a), c.p||': original position preserved');
    perform zzid_t.check((select count(*) = 1 and bool_and(position = 1) from public.book_authors where book_id = v_b and author_id = v_z), c.p||': unrelated author link unchanged');
    perform zzid_t.check((select count(*) = 2 from public.book_authors where book_id = v_b), c.p||': no other link appeared');
    perform zzid_t.check((select count(*) = 0 from public.recycled_links where link_kind = 'book_author' and ((owner_type='book' and owner_id=v_b) or (owner_type='author' and owner_id=v_a))), c.p||': no stale remembered link');
    perform zzid_t.check((select deleted_at is null from public.books where id = v_b) and (select deleted_at is null from public.authors where id = v_a), c.p||': both records are active again');
  end loop;
end $$;

-- A saved position taken while both were recycled: the link comes back at the first free position, the other author is untouched.
do $$
declare v_a uuid := zzid_t.id('bc','a'); v_b uuid := zzid_t.id('bc','b'); v_z uuid := gen_random_uuid(); v_w uuid := gen_random_uuid();
begin
  insert into public.authors(id,slug,name) values (v_z,'zzid-bc-z','ZZID bc Z'),(v_w,'zzid-bc-w','ZZID bc W');
  insert into public.book_authors(book_id,author_id,position) values (v_b,v_z,1);
  perform zzid_t.recycle('bc','book','b'); perform zzid_t.recycle('bc','author','a');
  perform zzid_t.restore('bc','book','b');
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='author' and owner_id=v_a and link_kind='book_author' and related_id=v_b and position = 0), 'bc: the author now remembers the link with its saved position');
  insert into public.book_authors(book_id,author_id,position) values (v_b,v_w,0);
  perform zzid_t.restore('bc','author','a');
  perform zzid_t.check((select count(*) = 1 and bool_and(position = 2) from public.book_authors where book_id=v_b and author_id=v_a), 'bc: fallback is the first position after the last, once');
  perform zzid_t.check((select position = 0 from public.book_authors where book_id=v_b and author_id=v_w), 'bc: the author who took position 0 is not overwritten');
  perform zzid_t.check((select position = 1 from public.book_authors where book_id=v_b and author_id=v_z), 'bc: the unrelated author keeps position 1');
  perform zzid_t.check((select count(*) = 0 from public.recycled_links where link_kind = 'book_author' and ((owner_type='book' and owner_id=v_b) or (owner_type='author' and owner_id=v_a))), 'bc: no stale remembered link');
end $$;

-- Permanent deletion after both were recycled: the author, then (separately) the book. A topic that shares the identifier of the
-- deleted record keeps its own remembered link.
do $$
declare v_a uuid := zzid_t.id('pu1','a'); v_b uuid := zzid_t.id('pu1','b'); v_z uuid := gen_random_uuid(); v_x uuid := zzid_t.id('pu1','x'); v_e uuid := zzid_t.id('pu1','e');
begin
  insert into public.authors(id,slug,name) values (v_z,'zzid-pu1-z','ZZID pu1 Z');
  insert into public.book_authors(book_id,author_id,position) values (v_b,v_z,1);
  insert into public.topics(id,slug,name) values (v_a,'zzid-pu1-same','ZZID pu1 same id as author');
  insert into public.excerpt_topics(excerpt_id,topic_id) values (v_x,v_a);
  perform zzid_t.recycle('pu1','book','b'); perform zzid_t.recycle('pu1','author','a');
  update public.topics set deleted_at = now() where id = v_a;
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='book' and owner_id=v_b and link_kind='book_author' and related_id=v_a), 'pu1: the book remembers the author');
  perform public.admin_purge_recycled('author', v_a, zzid_t.rev('author', v_a), 'DELETE', gen_random_uuid());
  perform zzid_t.check((select count(*) = 0 from public.recycled_links where related_id = v_a and owner_type <> 'topic'), 'pu1: nothing remembered points at the deleted author');
  perform zzid_t.check((select count(*) = 0 from public.recycled_links where owner_type='author' and owner_id = v_a), 'pu1: the deleted author owns no remembered link');
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='topic' and owner_id = v_a and link_kind='excerpt_topic' and related_id = v_x), 'pu1: the topic with the same identifier keeps its remembered link');
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='book' and owner_id=v_b and link_kind='book_author' and related_id=v_z and position = 1), 'pu1: the book still remembers its other author');
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='book' and owner_id=v_b and link_kind='edition_book' and related_id=v_e), 'pu1: the book still remembers its edition');
  perform zzid_t.restore('pu1','book','b');
  perform zzid_t.check((select count(*) = 1 and bool_and(author_id = v_z) from public.book_authors where book_id = v_b), 'pu1: the surviving book is intact with only its other author');
  perform zzid_t.check((select book_id = v_b from public.editions where id = v_e), 'pu1: the edition came back to the surviving book');
  update public.topics set deleted_at = null where id = v_a;
  perform zzid_t.check((select count(*) = 1 from public.excerpt_topics where excerpt_id = v_x and topic_id = v_a), 'pu1: the topic gets its excerpt back');
end $$;

do $$
declare v_a uuid := zzid_t.id('pu2','a'); v_b uuid := zzid_t.id('pu2','b'); v_z uuid := gen_random_uuid(); v_x uuid := zzid_t.id('pu2','x');
begin
  insert into public.authors(id,slug,name) values (v_z,'zzid-pu2-z','ZZID pu2 Z');
  insert into public.book_authors(book_id,author_id,position) values (v_b,v_z,1);
  insert into public.topics(id,slug,name) values (v_b,'zzid-pu2-same','ZZID pu2 same id as book');
  insert into public.excerpt_topics(excerpt_id,topic_id) values (v_x,v_b);
  perform zzid_t.recycle('pu2','author','a'); perform zzid_t.recycle('pu2','book','b');
  update public.topics set deleted_at = now() where id = v_b;
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='author' and owner_id=v_a and link_kind='book_author' and related_id=v_b), 'pu2: the author remembers the book');
  perform public.admin_purge_recycled('book', v_b, zzid_t.rev('book', v_b), 'DELETE', gen_random_uuid());
  perform zzid_t.check((select count(*) = 0 from public.recycled_links where owner_type <> 'topic' and (related_id = v_b or extra_id = v_b or owner_id = v_b)), 'pu2: nothing remembered points at the deleted book');
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='topic' and owner_id = v_b and link_kind='excerpt_topic' and related_id = v_x), 'pu2: the topic with the same identifier keeps its remembered link');
  perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='author' and owner_id=v_a and link_kind='excerpt_author' and related_id=v_x), 'pu2: the author keeps its other remembered link');
  perform zzid_t.restore('pu2','author','a');
  perform zzid_t.check((select count(*) = 0 from public.book_authors where author_id = v_a), 'pu2: no link to the deleted book is created');
  perform zzid_t.check((select author_id = v_a from public.excerpts where id = v_x), 'pu2: the surviving author is intact and has its excerpt back');
  update public.topics set deleted_at = null where id = v_b;
  perform zzid_t.check((select count(*) = 1 from public.excerpt_topics where excerpt_id = v_x and topic_id = v_b), 'pu2: the topic gets its excerpt back');
end $$;

-- A restored author never reconnects to a book that is still recycled; the link waits in the book's memory with its position.
do $$
declare c record; v_a uuid; v_b uuid; v_z uuid;
begin
  for c in select * from (values ('rb1','b'),('rb2','a')) as t(p, first_recycled) loop
    v_a := zzid_t.id(c.p,'a'); v_b := zzid_t.id(c.p,'b'); v_z := gen_random_uuid();
    insert into public.authors(id,slug,name) values (v_z,'zzid-'||c.p||'-z','ZZID '||c.p||' Z');
    insert into public.book_authors(book_id,author_id,position) values (v_b,v_z,1);
    if c.first_recycled = 'b' then perform zzid_t.recycle(c.p,'book','b'); perform zzid_t.recycle(c.p,'author','a');
    else perform zzid_t.recycle(c.p,'author','a'); perform zzid_t.recycle(c.p,'book','b'); end if;
    perform zzid_t.restore(c.p,'author','a');
    perform zzid_t.check((select count(*) = 0 from public.book_authors where book_id = v_b), c.p||': the restored author is not reconnected to the recycled book');
    perform zzid_t.check((select count(*) = 1 and bool_and(position = 0) from public.recycled_links where owner_type='book' and owner_id=v_b and link_kind='book_author' and related_id=v_a), c.p||': the book remembers the link at its saved position');
    perform zzid_t.check((select count(*) = 1 from public.recycled_links where owner_type='book' and owner_id=v_b and link_kind='book_author' and related_id=v_z and position = 1), c.p||': the other author link is still remembered');
    perform zzid_t.check((select count(*) = 0 from public.recycled_links where owner_type='author' and owner_id=v_a and link_kind='book_author'), c.p||': the author keeps no duplicate of the link');
    perform zzid_t.restore(c.p,'book','b');
    perform zzid_t.check((select count(*) = 1 and bool_and(position = 0) from public.book_authors where book_id = v_b and author_id = v_a), c.p||': exactly one link restored at its saved position');
    perform zzid_t.check((select count(*) = 1 and bool_and(position = 1) from public.book_authors where book_id = v_b and author_id = v_z), c.p||': the other author is unchanged');
    perform zzid_t.check((select count(*) = 0 from public.recycled_links where link_kind = 'book_author' and ((owner_type='book' and owner_id=v_b) or (owner_type='author' and owner_id=v_a))), c.p||': no stale remembered link');
  end loop;
end $$;

reset role;
do $$
declare claims jsonb; v_before bigint := (select count(*) from public.admin_activity); v_state text;
begin
  set local role anon;
  begin perform public.admin_bulk_purge('[]', 'DELETE', gen_random_uuid()); raise exception 'anonymous deletion unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from public.recycled_links; raise exception 'anonymous read of remembered links unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
  reset role;
  foreach claims in array array[
    jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated', 'aal', 'aal2', 'session_id', gen_random_uuid()),
    jsonb_build_object('sub', current_setting('id.admin_id'), 'role', 'authenticated', 'aal', 'aal1', 'session_id', current_setting('id.session_id')),
    jsonb_build_object('sub', current_setting('id.admin_id'), 'role', 'authenticated', 'aal', 'aal2', 'session_id', gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims', claims::text, true);
    set local role authenticated;
    begin perform public.admin_bulk_recycle(jsonb_build_array(zzid_t.item('sec','topic','t')), gen_random_uuid()); raise exception 'unauthorized bulk recycling unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    begin perform public.admin_bulk_restore(jsonb_build_array(zzid_t.item('sec','topic','t')), gen_random_uuid()); raise exception 'unauthorized bulk restoring unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    begin perform public.admin_bulk_purge(jsonb_build_array(zzid_t.item('sec','topic','t')), 'DELETE', gen_random_uuid()); raise exception 'unauthorized bulk deletion unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    begin perform public.admin_purge_recycled('topic', zzid_t.id('sec','t'), 1, 'DELETE', gen_random_uuid()); raise exception 'unauthorized deletion unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    begin perform public.admin_set_source_recycled('topic', zzid_t.id('sec','t'), zzid_t.rev('topic', zzid_t.id('sec','t')), true); raise exception 'unauthorized recycling unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    if (select count(*) from public.recycled_links) <> 0 then raise exception 'an unauthorized caller can read remembered links'; end if;
    reset role;
  end loop;
  if (select count(*) from public.topics where slug = 'zzid-sec-topic' and deleted_at is null) <> 1 then raise exception 'an unauthorized call changed a record'; end if;
  if (select count(*) from public.admin_activity) <> v_before then raise exception 'an unauthorized call wrote an audit entry'; end if;
end $$;

select 'independent deletion checks passed' as result;
rollback;

select count(*) as leftover_zzid_rows from (
  select 1 from public.excerpts where slug like 'zzid-%' union all select 1 from public.authors where slug like 'zzid-%'
  union all select 1 from public.books where slug like 'zzid-%' union all select 1 from public.editions where title like 'ZZID %'
  union all select 1 from public.topics where slug like 'zzid-%'
  union all select 1 from pg_namespace where nspname = 'zzid_t'
) x;
