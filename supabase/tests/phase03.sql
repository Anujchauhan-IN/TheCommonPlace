begin;

-- Safe for the single authoritative TheCommonplace project when run as one SQL
-- Editor execution. All records use random test identifiers and the transaction
-- always ends with ROLLBACK. Never replace ROLLBACK with COMMIT.
set local statement_timeout = '30s';
set local lock_timeout = '5s';
select pg_advisory_xact_lock(pg_catalog.hashtext('TheCommonplace phase03 verification'));

do $$
declare
 prefix text := 'phase03-test-' || replace(gen_random_uuid()::text, '-', '') || '-';
 admin_user_id uuid;
 author_id uuid;
 hidden_author_id uuid;
 book_id uuid;
 second_book_id uuid;
 edition_id uuid;
 topic_id uuid;
 visible_id uuid;
 due_scheduled_id uuid;
 future_id uuid;
 draft_id uuid;
 unpublished_id uuid;
 deleted_id uuid;
 section_id uuid;
 section_position integer;
begin
 select user_id into admin_user_id
 from public.admin_users
 where enabled
 order by user_id
 limit 1;
 if admin_user_id is null then
  raise exception 'precondition failed: no enabled administrator exists';
 end if;

 perform set_config('app.phase03_test_prefix', prefix, true);
 perform set_config('app.phase03_admin_user_id', admin_user_id::text, true);
 perform set_config(
  'app.phase03_admin_session_id',
  ('00000000-0000-4000-8000-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::uuid::text,
  true
 );
 perform set_config('app.phase03_non_admin_user_id', gen_random_uuid()::text, true);
 perform set_config('app.phase03_non_admin_session_id', gen_random_uuid()::text, true);

 insert into public.authors(name, slug)
 values(prefix || 'Visible Author', prefix || 'author') returning id into author_id;
 insert into public.authors(name, slug)
 values(prefix || 'Hidden Author', prefix || 'hidden-author') returning id into hidden_author_id;
 insert into public.books(title, slug, work_type)
 values(prefix || 'Visible Work', prefix || 'work', 'book') returning id into book_id;
 insert into public.books(title, slug, work_type)
 values(prefix || 'Second Work', prefix || 'second-work', 'book') returning id into second_book_id;
 insert into public.book_authors(book_id, author_id, position) values(book_id, author_id, 0);
 insert into public.editions(book_id, title)
 values(book_id, prefix || 'Edition') returning id into edition_id;
 insert into public.topics(name, slug)
 values(prefix || 'Topic', prefix || 'topic') returning id into topic_id;

 insert into public.excerpts(slug, book_id, edition_id, body, status, publish_at)
 values(prefix || 'visible', book_id, edition_id, prefix || 'Visible passage', 'published', now() - interval '1 day')
 returning id into visible_id;
 insert into public.excerpts(slug, book_id, body, status, publish_at)
 values(prefix || 'due-scheduled', book_id, prefix || 'Due scheduled passage', 'scheduled', now() - interval '1 day')
 returning id into due_scheduled_id;
 insert into public.excerpts(slug, book_id, body, status, publish_at)
 values(prefix || 'future', book_id, prefix || 'Future passage', 'scheduled', now() + interval '1 day')
 returning id into future_id;
 insert into public.excerpts(slug, book_id, body, status)
 values(prefix || 'draft', book_id, prefix || 'Draft passage', 'draft')
 returning id into draft_id;
 insert into public.excerpts(slug, book_id, body, status)
 values(prefix || 'unpublished', book_id, prefix || 'Unpublished passage', 'unpublished')
 returning id into unpublished_id;
 insert into public.excerpts(slug, book_id, body, status, publish_at, deleted_at)
 values(prefix || 'deleted', book_id, prefix || 'Deleted passage', 'published', now() - interval '1 day', now())
 returning id into deleted_id;
 insert into public.excerpt_topics(excerpt_id, topic_id) values(visible_id, topic_id);

 select coalesce(max(position), -1) + 1 into section_position from public.homepage_sections;
 insert into public.homepage_sections(section_key, heading, position, enabled, item_count)
 values(prefix || 'section', prefix || 'Section', section_position, true, 2)
 returning id into section_id;
 insert into public.homepage_selections(section_id, position, excerpt_id)
 values(section_id, 0, visible_id);
 insert into public.homepage_selections(section_id, position, author_id)
 values(section_id, 1, hidden_author_id);

 perform set_config('app.phase03_author_id', author_id::text, true);
 perform set_config('app.phase03_book_id', book_id::text, true);
 perform set_config('app.phase03_edition_id', edition_id::text, true);
 perform set_config('app.phase03_visible_id', visible_id::text, true);
 perform set_config('app.phase03_section_id', section_id::text, true);

 if not private.excerpt_is_visible((select e from public.excerpts e where id = visible_id)) then raise exception 'published excerpt should be visible'; end if;
 if not private.excerpt_is_visible((select e from public.excerpts e where id = due_scheduled_id)) then raise exception 'due scheduled excerpt should be visible'; end if;
 if private.excerpt_is_visible((select e from public.excerpts e where id = future_id)) then raise exception 'future scheduled excerpt leaked'; end if;
 if private.excerpt_is_visible((select e from public.excerpts e where id = draft_id)) then raise exception 'draft excerpt leaked'; end if;
 if private.excerpt_is_visible((select e from public.excerpts e where id = unpublished_id)) then raise exception 'unpublished excerpt leaked'; end if;
 if private.excerpt_is_visible((select e from public.excerpts e where id = deleted_id)) then raise exception 'deleted excerpt leaked'; end if;

 begin
  insert into public.excerpts(slug, book_id, edition_id, body)
  values(prefix || 'bad-edition', second_book_id, edition_id, prefix || 'Invalid relation');
  raise exception 'edition/work mismatch was accepted';
 exception when foreign_key_violation then null;
 end;
 begin
  insert into public.excerpts(slug, body, status)
  values(prefix || 'missing-publish-at', prefix || 'Invalid publication', 'published');
  raise exception 'published excerpt without publish_at was accepted';
 exception when check_violation then null;
 end;
 begin
  insert into public.authors(name, slug)
  values(prefix || 'Duplicate slug', upper(prefix || 'author'));
  raise exception 'case-insensitive duplicate slug was accepted';
 exception when unique_violation then null;
 end;
 begin
  insert into public.homepage_selections(section_id, position)
  values(section_id, 2);
  raise exception 'empty homepage selection was accepted';
 exception when check_violation then null;
 end;
end $$;

set local role anon;
do $$
declare prefix text := current_setting('app.phase03_test_prefix');
begin
 if (select count(*) from public.excerpts where slug::text like prefix || '%') <> 2 then raise exception 'anonymous excerpt visibility failed'; end if;
 if (select count(*) from public.authors where slug::text like prefix || '%') <> 1 then raise exception 'anonymous author visibility failed'; end if;
 if (select count(*) from public.books where slug::text like prefix || '%') <> 1 then raise exception 'anonymous book visibility failed'; end if;
 if (select count(*) from public.editions where title like prefix || '%') <> 1 then raise exception 'anonymous edition visibility failed'; end if;
 if (select count(*) from public.topics where slug::text like prefix || '%') <> 1 then raise exception 'anonymous topic visibility failed'; end if;
 if (select count(*) from public.homepage_selections where section_id = current_setting('app.phase03_section_id')::uuid) <> 1 then raise exception 'homepage selection leaked a hidden entity'; end if;
 if has_table_privilege('anon', 'public.excerpts', 'INSERT')
    or has_table_privilege('anon', 'public.excerpts', 'UPDATE')
    or has_table_privilege('anon', 'public.excerpts', 'DELETE') then
  raise exception 'anonymous content write grant exists';
 end if;
 if has_table_privilege('anon', 'public.admin_users', 'SELECT') then raise exception 'admin membership is readable anonymously'; end if;
 if has_table_privilege('anon', 'public.admin_sessions', 'SELECT') then raise exception 'admin sessions are readable anonymously'; end if;
 if has_table_privilege('anon', 'public.submissions', 'SELECT') then raise exception 'moderation records are readable anonymously'; end if;
 if has_function_privilege('anon', 'public.establish_admin_session()', 'EXECUTE') then raise exception 'admin session RPC is executable anonymously'; end if;
 if has_function_privilege('anon', 'private.valid_year(integer)', 'EXECUTE') then raise exception 'year validation helper is executable anonymously'; end if;
 if has_function_privilege('anon', 'private.http_url(text)', 'EXECUTE') then raise exception 'URL validation helper is executable anonymously'; end if;
end $$;
reset role;

select set_config('request.jwt.claims', jsonb_build_object(
 'sub', current_setting('app.phase03_non_admin_user_id'),
 'role', 'authenticated',
 'aal', 'aal2',
 'session_id', current_setting('app.phase03_non_admin_session_id')
)::text, true);
set local role authenticated;
do $$
declare affected integer;
begin
 if (select count(*) from public.excerpts where slug::text like current_setting('app.phase03_test_prefix') || '%') <> 2 then raise exception 'non-admin public visibility failed'; end if;
 update public.authors set name = name || ' denied' where id = current_setting('app.phase03_author_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 0 then raise exception 'non-admin update was allowed'; end if;
 begin
  perform public.establish_admin_session();
  raise exception 'non-admin established an administrator session';
 exception when insufficient_privilege then null;
 end;
 if public.touch_admin_session() then raise exception 'non-admin touched an administrator session'; end if;
end $$;
reset role;

select set_config('request.jwt.claims', jsonb_build_object(
 'sub', current_setting('app.phase03_admin_user_id'),
 'role', 'authenticated',
 'aal', 'aal1',
 'session_id', current_setting('app.phase03_admin_session_id')
)::text, true);
set local role authenticated;
do $$
declare affected integer;
begin
 update public.authors set name = name || ' denied' where id = current_setting('app.phase03_author_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 0 then raise exception 'AAL1 administrator update was allowed'; end if;
 begin
  perform public.establish_admin_session();
  raise exception 'AAL1 administrator established an administrator session';
 exception when insufficient_privilege then null;
 end;
 if public.touch_admin_session() then raise exception 'AAL1 administrator touched an administrator session'; end if;
end $$;
reset role;

select set_config('request.jwt.claims', jsonb_build_object(
 'sub', current_setting('app.phase03_admin_user_id'),
 'role', 'authenticated',
 'aal', 'aal2',
 'session_id', current_setting('app.phase03_admin_session_id')
)::text, true);
set local role authenticated;
do $$
declare affected integer; expiry timestamptz;
begin
 update public.authors set name = name || ' denied' where id = current_setting('app.phase03_author_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 0 then raise exception 'AAL2 administrator wrote before establishing an application session'; end if;
 expiry := public.establish_admin_session();
 if expiry <= now() or expiry > now() + interval '12 hours' then raise exception 'administrator session expiry is invalid'; end if;
end $$;
do $$
declare affected integer; original_hash text; updated_hash text; author_revision bigint;
begin
 if not private.is_admin_authorized() then raise exception 'AAL2 administrator was not authorized after session establishment'; end if;
 if not has_function_privilege('authenticated', 'private.valid_year(integer)', 'EXECUTE') then raise exception 'authenticated year validation grant is missing'; end if;
 if not has_function_privilege('authenticated', 'private.http_url(text)', 'EXECUTE') then raise exception 'authenticated URL validation grant is missing'; end if;
 if has_function_privilege('authenticated', 'private.set_updated_revision()', 'EXECUTE') then raise exception 'trigger helper has an unnecessary authenticated grant'; end if;

 select body_hash into original_hash from public.excerpts where id = current_setting('app.phase03_visible_id')::uuid;
 insert into public.authors(name, slug, birth_year, death_year)
 values(
  current_setting('app.phase03_test_prefix') || 'Authorized Insert Author',
  current_setting('app.phase03_test_prefix') || 'authorized-insert-author',
  -500,
  100
 );
 update public.authors
 set name = name || ' verified', birth_year = -400, death_year = 200
 where id = current_setting('app.phase03_author_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'authorized author update failed'; end if;
 select revision into author_revision from public.authors where id = current_setting('app.phase03_author_id')::uuid;
 if author_revision <> 2 then raise exception 'author revision trigger failed'; end if;

 update public.books set publication_year = -300 where id = current_setting('app.phase03_book_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'authorized book year update failed'; end if;
 update public.editions
 set publication_year = 2026, source_url = 'https://example.com/phase03-edition'
 where id = current_setting('app.phase03_edition_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'authorized edition validation update failed'; end if;
 update public.excerpts
 set body = body || ' updated', source_url = 'https://example.com/phase03-excerpt'
 where id = current_setting('app.phase03_visible_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'authorized excerpt validation update failed'; end if;
 select body_hash into updated_hash from public.excerpts where id = current_setting('app.phase03_visible_id')::uuid;
 if updated_hash is null or updated_hash = original_hash then raise exception 'excerpt generated body hash did not update'; end if;
 insert into public.submissions(body, source_url)
 values(current_setting('app.phase03_test_prefix') || 'Authorized submission', 'https://example.com/phase03-submission');

 if (select count(*) from public.admin_sessions where session_id = current_setting('app.phase03_admin_session_id')::uuid) <> 1 then raise exception 'administrator cannot read own session'; end if;
 if not public.touch_admin_session() then raise exception 'authorized administrator session touch failed'; end if;
end $$;
select public.revoke_admin_session();
do $$
declare affected integer;
begin
 if private.is_admin_authorized() then raise exception 'revoked administrator session remained authorized'; end if;
 update public.authors set name = name || ' denied-after-revoke' where id = current_setting('app.phase03_author_id')::uuid;
 get diagnostics affected = row_count;
 if affected <> 0 then raise exception 'administrator wrote after session revocation'; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

select 'Phase 03 database integrity and RLS verification passed; transaction will be rolled back.' as result;
rollback;
