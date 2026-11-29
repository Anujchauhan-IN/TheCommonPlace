begin;

-- Run only against a disposable local/test database after all Phase 03 migrations.
do $$
declare author_id uuid; book_id uuid; edition_id uuid; topic_id uuid; visible_id uuid; future_id uuid; draft_id uuid;
begin
 insert into public.authors(name,slug) values('Test Author','phase03-test-author') returning id into author_id;
 insert into public.books(title,slug,work_type) values('Test Work','phase03-test-work','book') returning id into book_id;
 insert into public.book_authors(book_id,author_id,position) values(book_id,author_id,0);
 insert into public.editions(book_id,title) values(book_id,'Test Edition') returning id into edition_id;
 insert into public.topics(name,slug) values('Test Topic','phase03-test-topic') returning id into topic_id;
 insert into public.excerpts(slug,book_id,edition_id,body,status,publish_at) values('phase03-visible',book_id,edition_id,'Visible passage','published',now()-interval '1 minute') returning id into visible_id;
 insert into public.excerpts(slug,book_id,body,status,publish_at) values('phase03-future',book_id,'Future passage','scheduled',now()+interval '1 hour') returning id into future_id;
 insert into public.excerpts(slug,book_id,body,status) values('phase03-draft',book_id,'Draft passage','draft') returning id into draft_id;
 insert into public.excerpt_topics(excerpt_id,topic_id) values(visible_id,topic_id);

 if not private.excerpt_is_visible((select e from public.excerpts e where id=visible_id)) then raise exception 'published excerpt should be visible'; end if;
 if private.excerpt_is_visible((select e from public.excerpts e where id=future_id)) then raise exception 'future scheduled excerpt leaked'; end if;
 if private.excerpt_is_visible((select e from public.excerpts e where id=draft_id)) then raise exception 'draft excerpt leaked'; end if;
 begin
  insert into public.excerpts(slug,book_id,edition_id,body) values('phase03-bad-edition',gen_random_uuid(),edition_id,'Invalid relation');
  raise exception 'edition/work mismatch was accepted';
 exception when foreign_key_violation then null; end;
end $$;

set local role anon;
do $$ begin
 if (select count(*) from public.excerpts where slug::text like 'phase03-%') <> 1 then raise exception 'anonymous visibility policy failed'; end if;
 if has_table_privilege('anon','public.excerpts','INSERT') then raise exception 'anonymous insert grant exists'; end if;
 if has_table_privilege('anon','public.admin_users','SELECT') then raise exception 'admin membership is readable anonymously'; end if;
 if has_function_privilege('anon','public.establish_admin_session()','EXECUTE') then raise exception 'admin session RPC executable anonymously'; end if;
end $$;

rollback;
