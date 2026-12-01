-- Manual, transaction-scoped Phase 04.3 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run only after applying 20261130040300_excerpt_editor.sql.
-- Every fixture is uniquely named and the final ROLLBACK is mandatory.
begin;

select set_config('phase04_3.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04_3.session_id',gen_random_uuid()::text,true);
select set_config('phase04_3.non_admin_id',gen_random_uuid()::text,true);
select set_config('phase04_3.suffix',replace(gen_random_uuid()::text,'-',''),true);

do $$
begin
  if not exists(
    select 1 from public.admin_users
    where user_id=current_setting('phase04_3.admin_id')::uuid and enabled
  ) then
    raise exception 'phase04_3.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261130040100') then
    raise exception 'Phase 04.2 migration tracking row is missing';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261130040300') then
    raise exception 'Phase 04.3 migration tracking row is missing';
  end if;
end $$;

-- RPC execution is narrow: anon/PUBLIC are denied; authenticated may call, but the function independently enforces full authorization.
do $$
declare
  signature text;
begin
  foreach signature in array array[
    'public.admin_save_excerpt(uuid,bigint,text,text,text,uuid,uuid,uuid,uuid[],text,text,text,text,text,text)',
    'public.admin_count_excerpt_duplicates(text,uuid)'
  ] loop
    if has_function_privilege('anon',signature,'EXECUTE') then
      raise exception 'anon unexpectedly has EXECUTE on %',signature;
    end if;
    if not has_function_privilege('authenticated',signature,'EXECUTE') then
      raise exception 'authenticated is missing EXECUTE on %',signature;
    end if;
  end loop;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04_3.admin_id')::uuid,current_setting('phase04_3.session_id')::uuid,now()+interval '30 minutes');

-- Anonymous callers have neither RPC execution nor draft-write access.
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  begin
    perform public.admin_save_excerpt(null,null,'denied-anon-'||current_setting('phase04_3.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null);
    raise exception 'anonymous RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.excerpts(slug,body) values('denied-anon-direct-'||current_setting('phase04_3.suffix'),'Body');
    raise exception 'anonymous direct write unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Authenticated non-administrators are denied by the RPC authorization predicate and RLS.
select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_3.non_admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid()
)::text,true);
set local role authenticated;
do $$
begin
  begin
    perform public.admin_save_excerpt(null,null,'denied-non-admin-'||current_setting('phase04_3.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null);
    raise exception 'non-admin RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_count_excerpt_duplicates('Body',null);
    raise exception 'non-admin duplicate check unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Enabled administrators at AAL1 remain denied even with a matching active application session.
select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_3.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04_3.session_id')
)::text,true);
set local role authenticated;
do $$
begin
  begin
    perform public.admin_save_excerpt(null,null,'denied-aal1-'||current_setting('phase04_3.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null);
    raise exception 'AAL1 administrator RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- AAL2 without the active application session is also denied.
select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_3.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid()
)::text,true);
set local role authenticated;
do $$
begin
  begin
    perform public.admin_save_excerpt(null,null,'denied-session-'||current_setting('phase04_3.suffix'),null,'Body',null,null,null,'{}',null,null,null,null,null,null);
    raise exception 'administrator without active application session unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Fully authorized administrator context for all transaction-scoped fixtures.
select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04_3.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_3.session_id')
)::text,true);
set local role authenticated;

-- Keep every identifier in transaction-local settings; do not use temporary tables across SET ROLE changes.
select set_config('phase04_3.author_id',(
  public.admin_save_author(null,null,'Phase 04.3 Author '||current_setting('phase04_3.suffix'),'phase-04-3-author-'||current_setting('phase04_3.suffix'),null,null,null,null)
).id::text,true);
select set_config('phase04_3.recycled_author_id',(
  public.admin_save_author(null,null,'Phase 04.3 Recycled Author '||current_setting('phase04_3.suffix'),'phase-04-3-recycled-author-'||current_setting('phase04_3.suffix'),null,null,null,null)
).id::text,true);
select public.admin_set_source_recycled(
  'author',current_setting('phase04_3.recycled_author_id')::uuid,
  (select revision from public.authors where id=current_setting('phase04_3.recycled_author_id')::uuid),true
);
select set_config('phase04_3.book_id',(
  public.admin_save_book(null,null,'Phase 04.3 Work '||current_setting('phase04_3.suffix'),'phase-04-3-work-'||current_setting('phase04_3.suffix'),null,'book',null,null,null,array[current_setting('phase04_3.author_id')::uuid])
).id::text,true);
select set_config('phase04_3.other_book_id',(
  public.admin_save_book(null,null,'Phase 04.3 Other Work '||current_setting('phase04_3.suffix'),'phase-04-3-other-work-'||current_setting('phase04_3.suffix'),null,'book',null,null,null,'{}')
).id::text,true);
select set_config('phase04_3.edition_id',(
  public.admin_save_edition(null,null,current_setting('phase04_3.book_id')::uuid,'Test edition',null,null,null,null,null)
).id::text,true);
select set_config('phase04_3.other_edition_id',(
  public.admin_save_edition(null,null,current_setting('phase04_3.other_book_id')::uuid,'Other edition',null,null,null,null,null)
).id::text,true);
select set_config('phase04_3.topic_one_id',(
  public.admin_save_topic(null,null,'Phase 04.3 Topic One '||current_setting('phase04_3.suffix'),'phase-04-3-topic-one-'||current_setting('phase04_3.suffix'),null)
).id::text,true);
select set_config('phase04_3.topic_two_id',(
  public.admin_save_topic(null,null,'Phase 04.3 Topic Two '||current_setting('phase04_3.suffix'),'phase-04-3-topic-two-'||current_setting('phase04_3.suffix'),null)
).id::text,true);

-- Create a Unicode, multiline excerpt with complete optional metadata.
select set_config('phase04_3.excerpt_id',(
  public.admin_save_excerpt(
    null,null,'phase-04-3-excerpt-'||current_setting('phase04_3.suffix'),'A test title',
    E'Unicode — Καλημέρα\n\nSecond paragraph.',
    current_setting('phase04_3.author_id')::uuid,current_setting('phase04_3.book_id')::uuid,current_setting('phase04_3.edition_id')::uuid,
    array[current_setting('phase04_3.topic_one_id')::uuid],
    'Chapter 1','p. 3','https://example.com/source','Editorial context','SEO title','SEO description'
  )
).id::text,true);

-- Body-only excerpts are valid and retain null optional metadata.
select set_config('phase04_3.body_only_id',(
  public.admin_save_excerpt(
    null,null,'phase-04-3-body-only-'||current_setting('phase04_3.suffix'),null,E'Body only — 文学\n\nPreserved.',
    null,null,null,'{}',null,null,null,null,null,null
  )
).id::text,true);

do $$
begin
  if (select status from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> 'draft' then raise exception 'draft creation failed'; end if;
  if (select revision from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> 1 then raise exception 'initial revision is not one'; end if;
  if (select body from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> E'Unicode — Καλημέρα\n\nSecond paragraph.' then raise exception 'Unicode or line breaks changed'; end if;
  if not exists(select 1 from public.excerpt_topics where excerpt_id=current_setting('phase04_3.excerpt_id')::uuid and topic_id=current_setting('phase04_3.topic_one_id')::uuid) then raise exception 'topic association missing'; end if;
  if not exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=current_setting('phase04_3.excerpt_id')::uuid and revision=1) then raise exception 'initial excerpt revision missing'; end if;
  if not exists(select 1 from public.admin_activity where action='excerpt.created' and entity_id=current_setting('phase04_3.excerpt_id')::uuid) then raise exception 'excerpt creation audit missing'; end if;
  if exists(select 1 from public.excerpts where id=current_setting('phase04_3.body_only_id')::uuid and (title is not null or author_id is not null or book_id is not null or edition_id is not null or context is not null)) then raise exception 'body-only optional metadata was not null'; end if;
  if public.admin_count_excerpt_duplicates(E'UNICODE — Καλημέρα   Second paragraph.',null) <> 1 then raise exception 'normalized duplicate detection failed'; end if;
  if public.admin_count_excerpt_duplicates(E'UNICODE — Καλημέρα   Second paragraph.',current_setting('phase04_3.excerpt_id')::uuid) <> 0 then raise exception 'duplicate exclusion failed'; end if;
end $$;

-- Drafts remain private to anonymous and non-admin callers.
reset role;
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$ begin
  if exists(select 1 from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) then raise exception 'anonymous caller could read a draft'; end if;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('phase04_3.non_admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())::text,true);
set local role authenticated;
do $$ begin
  if exists(select 1 from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) then raise exception 'non-admin caller could read a draft'; end if;
end $$;
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('phase04_3.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04_3.session_id'))::text,true);
set local role authenticated;

-- Successful editing replaces topic associations atomically and records revision two plus an audit event.
select public.admin_save_excerpt(
  current_setting('phase04_3.excerpt_id')::uuid,1,
  'phase-04-3-excerpt-'||current_setting('phase04_3.suffix'),'Revised title',
  E'Revised Unicode — Καλημέρα\n\nThird paragraph.',
  current_setting('phase04_3.author_id')::uuid,current_setting('phase04_3.book_id')::uuid,current_setting('phase04_3.edition_id')::uuid,
  array[current_setting('phase04_3.topic_two_id')::uuid],
  null,null,null,null,null,null
);

do $$
begin
  if (select revision from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> 2 then raise exception 'successful edit did not advance revision'; end if;
  if exists(select 1 from public.excerpt_topics where excerpt_id=current_setting('phase04_3.excerpt_id')::uuid and topic_id=current_setting('phase04_3.topic_one_id')::uuid) then raise exception 'old topic association remained'; end if;
  if not exists(select 1 from public.excerpt_topics where excerpt_id=current_setting('phase04_3.excerpt_id')::uuid and topic_id=current_setting('phase04_3.topic_two_id')::uuid) then raise exception 'replacement topic association missing'; end if;
  if not exists(select 1 from public.content_revisions where entity_type='excerpt' and entity_id=current_setting('phase04_3.excerpt_id')::uuid and revision=2) then raise exception 'edited excerpt revision missing'; end if;
  if not exists(select 1 from public.admin_activity where action='excerpt.updated' and entity_id=current_setting('phase04_3.excerpt_id')::uuid) then raise exception 'excerpt update audit missing'; end if;
end $$;

-- Stale revisions and unavailable or incompatible sources must fail without changing the excerpt.
do $$
declare
  original_revision bigint := (select revision from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid);
begin
  begin
    perform public.admin_save_excerpt(current_setting('phase04_3.excerpt_id')::uuid,1,'stale-'||current_setting('phase04_3.suffix'),null,'Stale',null,null,null,'{}',null,null,null,null,null,null);
    raise exception 'stale revision unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  begin
    perform public.admin_save_excerpt(null,null,'invalid-edition-'||current_setting('phase04_3.suffix'),null,'Body',null,current_setting('phase04_3.book_id')::uuid,current_setting('phase04_3.other_edition_id')::uuid,'{}',null,null,null,null,null,null);
    raise exception 'edition from another book unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.admin_save_excerpt(null,null,'recycled-author-'||current_setting('phase04_3.suffix'),null,'Body',current_setting('phase04_3.recycled_author_id')::uuid,null,null,'{}',null,null,null,null,null,null);
    raise exception 'recycled author unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.admin_save_excerpt(null,null,'invalid-topic-'||current_setting('phase04_3.suffix'),null,'Body',null,null,null,array[gen_random_uuid()],null,null,null,null,null,null);
    raise exception 'invalid topic unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  if (select revision from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> original_revision then raise exception 'failed validation changed the excerpt'; end if;
end $$;

-- Published and scheduled excerpts cannot be modified through the Phase 04.3 RPC.
update public.excerpts set status='published',publish_at=now(),first_published_at=now() where id=current_setting('phase04_3.body_only_id')::uuid;
do $$
declare
  published_revision bigint := (select revision from public.excerpts where id=current_setting('phase04_3.body_only_id')::uuid);
  published_body text := (select body from public.excerpts where id=current_setting('phase04_3.body_only_id')::uuid);
begin
  begin
    perform public.admin_save_excerpt(current_setting('phase04_3.body_only_id')::uuid,published_revision,'phase-04-3-body-only-'||current_setting('phase04_3.suffix'),null,'Unsafe change',null,null,null,'{}',null,null,null,null,null,null);
    raise exception 'published excerpt edit unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
  if (select body from public.excerpts where id=current_setting('phase04_3.body_only_id')::uuid) <> published_body
     or (select revision from public.excerpts where id=current_setting('phase04_3.body_only_id')::uuid) <> published_revision then
    raise exception 'failed published edit changed the excerpt';
  end if;
end $$;
update public.excerpts set status='scheduled',publish_at=now()+interval '1 day',first_published_at=null where id=current_setting('phase04_3.body_only_id')::uuid;
do $$
declare scheduled_revision bigint := (select revision from public.excerpts where id=current_setting('phase04_3.body_only_id')::uuid);
begin
  begin
    perform public.admin_save_excerpt(current_setting('phase04_3.body_only_id')::uuid,scheduled_revision,'phase-04-3-body-only-'||current_setting('phase04_3.suffix'),null,'Unsafe scheduled change',null,null,null,'{}',null,null,null,null,null,null);
    raise exception 'scheduled excerpt edit unexpectedly succeeded';
  exception when object_not_in_prerequisite_state then null;
  end;
end $$;

-- Force a late revision collision after the excerpt row and topic relationships have changed.
-- The caught error must roll the complete RPC statement back, including row, topics and audit writes.
insert into public.content_revisions(entity_type,entity_id,revision,snapshot,actor_id)
values('excerpt',current_setting('phase04_3.excerpt_id')::uuid,3,'{"test_blocker":true}'::jsonb,current_setting('phase04_3.admin_id')::uuid);

do $$
declare
  original_title text;
  original_body text;
  original_revision bigint;
  original_topics uuid[];
  original_audits bigint;
begin
  select title,body,revision into original_title,original_body,original_revision from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid;
  select array_agg(topic_id order by topic_id) into original_topics from public.excerpt_topics where excerpt_id=current_setting('phase04_3.excerpt_id')::uuid;
  select count(*) into original_audits from public.admin_activity where entity_type='excerpt' and entity_id=current_setting('phase04_3.excerpt_id')::uuid;

  begin
    perform public.admin_save_excerpt(
      current_setting('phase04_3.excerpt_id')::uuid,original_revision,
      'phase-04-3-rollback-'||current_setting('phase04_3.suffix'),'This title must roll back','This body must roll back',
      current_setting('phase04_3.author_id')::uuid,current_setting('phase04_3.book_id')::uuid,current_setting('phase04_3.edition_id')::uuid,
      array[current_setting('phase04_3.topic_one_id')::uuid],null,null,null,null,null,null
    );
    raise exception 'forced revision collision unexpectedly succeeded';
  exception when unique_violation then null;
  end;

  if (select title from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> original_title
     or (select body from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> original_body
     or (select revision from public.excerpts where id=current_setting('phase04_3.excerpt_id')::uuid) <> original_revision then
    raise exception 'failed RPC left a partial excerpt-row change';
  end if;
  if (select array_agg(topic_id order by topic_id) from public.excerpt_topics where excerpt_id=current_setting('phase04_3.excerpt_id')::uuid) <> original_topics then
    raise exception 'failed RPC left a partial topic change';
  end if;
  if (select count(*) from public.admin_activity where entity_type='excerpt' and entity_id=current_setting('phase04_3.excerpt_id')::uuid) <> original_audits then
    raise exception 'failed RPC left a partial audit event';
  end if;
end $$;

reset role;
rollback;
