-- Phase 09 scale timing. Run the whole file once in the Supabase SQL Editor.
-- It ALWAYS ENDS IN AN ERROR that starts "PHASE09 SCALE RESULTS" and carries the timings. That error is intended:
-- it aborts the transaction, so none of the synthetic rows is ever committed or visible to anyone.
-- Change p09.size below to 20000 for the second run.
begin;
set local statement_timeout = '15min';
set local lock_timeout = '5s';
select set_config('p09.size', '5000', true);

do $$
declare
  v_size integer := current_setting('p09.size')::integer;
  v_admin uuid; v_sid uuid := gen_random_uuid();
  v_started timestamptz; v_out text := ''; v_result jsonb; v_bytes bigint; v_count bigint;
begin
  select user_id into strict v_admin from public.admin_users where enabled limit 1;
  v_started := clock_timestamp();
  insert into public.authors(name, slug) select 'P09 Author ' || g, 'p09-scale-author-' || g from generate_series(1, 300) g;
  insert into public.books(title, slug, work_type, publication_year) select 'P09 Book ' || g, 'p09-scale-book-' || g, 'book', 1500 + (g % 500) from generate_series(1, 600) g;
  insert into public.book_authors(book_id, author_id, position)
    select b.id, a.id, 0 from (select id, row_number() over (order by slug) n from public.books where slug::text like 'p09-scale-%') b
    join (select id, row_number() over (order by slug) n from public.authors where slug::text like 'p09-scale-%') a on a.n = 1 + (b.n % 300);
  insert into public.topics(name, slug) select 'P09 Topic ' || g, 'p09-scale-topic-' || g from generate_series(1, 100) g;
  insert into public.excerpts(slug, title, body, book_id, status, publish_at, first_published_at)
    select 'p09-scale-' || g, 'P09 passage ' || g,
           'Synthetic passage ' || g || ' about lanterns, tides, ledgers and the patient reading of small things. ' || repeat('The invented keeper wrote slowly of weather and oil. ', 6),
           b.id, 'published', now() - (g || ' minutes')::interval, now() - (g || ' minutes')::interval
    from generate_series(1, v_size) g
    join (select id, row_number() over (order by slug) n from public.books where slug::text like 'p09-scale-%') b on b.n = 1 + (g % 600);
  insert into public.excerpt_topics(excerpt_id, topic_id)
    select e.id, t.id from (select id, row_number() over (order by slug) n from public.excerpts where slug::text like 'p09-scale-%') e
    join (select id, row_number() over (order by slug) n from public.topics where slug::text like 'p09-scale-%') t on t.n = 1 + (e.n % 100);
  analyze public.excerpts; analyze public.authors; analyze public.books;
  v_out := v_out || format('size=%s; insert=%sms', v_size, round(extract(epoch from clock_timestamp() - v_started) * 1000));

  perform set_config('request.jwt.claims', '{}', true);
  execute 'set local role anon';
  v_started := clock_timestamp(); select public.search_excerpts() into v_result;
  v_out := v_out || format('; anon browse=%sms', round(extract(epoch from clock_timestamp() - v_started) * 1000));
  v_started := clock_timestamp(); select public.search_excerpts(p_q => 'lanterns tides') into v_result;
  v_out := v_out || format('; anon keyword=%sms', round(extract(epoch from clock_timestamp() - v_started) * 1000));
  v_started := clock_timestamp(); select public.search_excerpts(p_q => 'Author 12') into v_result;
  v_out := v_out || format('; anon partial author=%sms', round(extract(epoch from clock_timestamp() - v_started) * 1000));
  v_started := clock_timestamp(); select public.search_directory('authors') into v_result;
  v_out := v_out || format('; anon author directory=%sms', round(extract(epoch from clock_timestamp() - v_started) * 1000));
  v_started := clock_timestamp(); select public.search_directory('books') into v_result;
  v_out := v_out || format('; anon book directory=%sms', round(extract(epoch from clock_timestamp() - v_started) * 1000));
  v_started := clock_timestamp(); select count(*) into v_count from (select id from public.excerpts order by publish_at desc, id desc limit 11) x;
  v_out := v_out || format('; anon homepage recent=%sms', round(extract(epoch from clock_timestamp() - v_started) * 1000));
  v_started := clock_timestamp(); select count(*) into v_count from public.excerpts; perform count(*) from public.authors; perform count(*) from public.books; perform count(*) from public.excerpt_topics; perform count(*) from public.book_authors;
  v_out := v_out || format('; anon full read (sitemap)=%sms for %s visible passages', round(extract(epoch from clock_timestamp() - v_started) * 1000), v_count);
  execute 'reset role';

  insert into public.admin_sessions(session_id, user_id, expires_at) values (v_sid, v_admin, now() + interval '1 hour');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal2', 'session_id', v_sid)::text, true);
  execute 'set local role authenticated';
  v_started := clock_timestamp(); select octet_length(public.admin_export_content()::text) into v_bytes;
  v_out := v_out || format('; export=%sms, %s bytes', round(extract(epoch from clock_timestamp() - v_started) * 1000), v_bytes);
  execute 'reset role';

  raise exception 'PHASE09 SCALE RESULTS (nothing was committed): %', v_out;
end $$;

rollback;
