-- Manual, transaction-scoped Phase 04.2 verification.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run only after applying 20261130040100_source_record_management.sql.
-- Every fixture is uniquely named and the final ROLLBACK is mandatory.
begin;

select set_config('phase04.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('phase04.session_id',gen_random_uuid()::text,true);
select set_config('phase04.non_admin_id',gen_random_uuid()::text,true);
select set_config('phase04.suffix',replace(gen_random_uuid()::text,'-',''),true);

do $$
begin
  if not exists(
    select 1 from public.admin_users
    where user_id=current_setting('phase04.admin_id')::uuid and enabled
  ) then
    raise exception 'phase04.admin_id must be an existing enabled administrator';
  end if;
  if not exists(
    select 1 from private.schema_migrations
    where version='20261130040100'
  ) then
    raise exception 'Phase 04.2 migration tracking row is missing';
  end if;
end $$;

-- PUBLIC/anon must have no RPC execution. Authenticated receives EXECUTE, while each RPC still enforces admin+AAL2+session authorization.
do $$
declare
  signature text;
begin
  foreach signature in array array[
    'public.admin_save_author(uuid,bigint,text,text,integer,integer,text,text)',
    'public.admin_save_book(uuid,bigint,text,text,text,public.work_type,integer,text,text,uuid[])',
    'public.admin_save_edition(uuid,bigint,uuid,text,text,text,integer,text,text)',
    'public.admin_save_topic(uuid,bigint,text,text,text)',
    'public.admin_set_source_recycled(text,uuid,bigint,boolean)'
  ] loop
    if has_function_privilege('anon',signature,'EXECUTE') then
      raise exception 'anon unexpectedly has EXECUTE on %',signature;
    end if;
    if not has_function_privilege('authenticated',signature,'EXECUTE') then
      raise exception 'authenticated is missing EXECUTE on %',signature;
    end if;
  end loop;
  if has_function_privilege('anon','private.admin_record_source_revision(text,uuid,bigint,jsonb)','EXECUTE')
     or has_function_privilege('anon','private.admin_record_slug_redirect(text,text)','EXECUTE') then
    raise exception 'anon unexpectedly has a private helper grant';
  end if;
  if not has_function_privilege('authenticated','private.admin_record_source_revision(text,uuid,bigint,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','private.admin_record_slug_redirect(text,text)','EXECUTE') then
    raise exception 'authenticated is missing a required private helper grant';
  end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('phase04.admin_id')::uuid,current_setting('phase04.session_id')::uuid,now()+interval '30 minutes');

-- Anonymous callers have neither table-write nor RPC execution privileges.
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
  begin
    perform public.admin_save_topic(null,null,'Denied anonymous','phase-04-2-denied-anon-'||current_setting('phase04.suffix'),null);
    raise exception 'anonymous RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.topics(name,slug) values('Denied anonymous direct','phase-04-2-denied-anon-direct-'||current_setting('phase04.suffix'));
    raise exception 'anonymous direct write unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- An authenticated non-member has RPC EXECUTE but fails the authorization predicate and RLS.
select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04.non_admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid()
)::text,true);
set local role authenticated;
do $$
begin
  begin
    perform public.admin_save_topic(null,null,'Denied non-admin','phase-04-2-denied-non-admin-'||current_setting('phase04.suffix'),null);
    raise exception 'non-admin RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.topics(name,slug) values('Denied non-admin direct','phase-04-2-denied-non-admin-direct-'||current_setting('phase04.suffix'));
    raise exception 'non-admin direct write unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- An enabled administrator at AAL1 is still denied, even with a matching active application session.
select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('phase04.session_id')
)::text,true);
set local role authenticated;
do $$
begin
  begin
    perform public.admin_save_topic(null,null,'Denied AAL1','phase-04-2-denied-aal1-'||current_setting('phase04.suffix'),null);
    raise exception 'AAL1 administrator RPC unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.topics(name,slug) values('Denied AAL1 direct','phase-04-2-denied-aal1-direct-'||current_setting('phase04.suffix'));
    raise exception 'AAL1 administrator direct write unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- Fully authorized administrator context used for the remaining transaction-scoped fixtures.
select set_config('request.jwt.claims',jsonb_build_object(
  'sub',current_setting('phase04.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('phase04.session_id')
)::text,true);
set local role authenticated;

-- Keep fixture IDs in transaction-local settings. Unlike an unqualified temporary table,
-- these values survive SET ROLE changes and do not depend on search_path or pg_temp resolution.
select set_config('phase04.author_one_id',(
  public.admin_save_author(
    null,null,'Phase 04.2 Author One '||current_setting('phase04.suffix'),
    'phase-04-2-author-one-'||current_setting('phase04.suffix'),null,null,null,null
  )
).id::text,true);
select set_config('phase04.author_two_id',(
  public.admin_save_author(
    null,null,'Phase 04.2 Author Two '||current_setting('phase04.suffix'),
    'phase-04-2-author-two-'||current_setting('phase04.suffix'),null,null,null,null
  )
).id::text,true);
select set_config('phase04.book_id',(
  public.admin_save_book(
    null,null,'Phase 04.2 Work '||current_setting('phase04.suffix'),
    'phase-04-2-work-'||current_setting('phase04.suffix'),null,'book',null,null,null,
    array[current_setting('phase04.author_two_id')::uuid,current_setting('phase04.author_one_id')::uuid]
  )
).id::text,true);
select set_config('phase04.edition_id',(
  public.admin_save_edition(null,null,current_setting('phase04.book_id')::uuid,null,null,null,null,null,null)
).id::text,true);
select set_config('phase04.topic_id',(
  public.admin_save_topic(
    null,null,'Phase 04.2 Topic '||current_setting('phase04.suffix'),
    'phase-04-2-topic-'||current_setting('phase04.suffix'),null
  )
).id::text,true);

-- Creates must record one matching initial revision and audit event per source.
do $$
begin
  if (select count(*) from public.content_revisions where entity_id = any(array[current_setting('phase04.author_one_id')::uuid,current_setting('phase04.author_two_id')::uuid,current_setting('phase04.book_id')::uuid,current_setting('phase04.edition_id')::uuid,current_setting('phase04.topic_id')::uuid])) <> 5 then
    raise exception 'initial source revisions were not recorded exactly once';
  end if;
  if (select count(*) from public.admin_activity where entity_id = any(array[current_setting('phase04.author_one_id')::uuid,current_setting('phase04.author_two_id')::uuid,current_setting('phase04.book_id')::uuid,current_setting('phase04.edition_id')::uuid,current_setting('phase04.topic_id')::uuid]) and action like '%.created') <> 5 then
    raise exception 'source creation audit events were not recorded exactly once';
  end if;
end $$;

-- Ordered relationships must be preserved exactly.
do $$
begin
  if (select array_agg(author_id order by position) from public.book_authors where book_id=current_setting('phase04.book_id')::uuid) <>
     array[current_setting('phase04.author_two_id')::uuid,current_setting('phase04.author_one_id')::uuid] then
    raise exception 'ordered book authors were not preserved';
  end if;
end $$;

insert into public.excerpts(body,slug,status,publish_at,first_published_at,author_id,book_id,edition_id)
values(
  'Phase 04.2 transaction-scoped published excerpt.',
  'phase-04-2-source-test-'||current_setting('phase04.suffix'),
  'published',now(),now(),
  current_setting('phase04.author_one_id')::uuid,
  current_setting('phase04.book_id')::uuid,
  current_setting('phase04.edition_id')::uuid
);

-- A public slug change must create a direct redirect and a matching revision/audit event.
select public.admin_save_author(
  current_setting('phase04.author_one_id')::uuid,
  (select revision from public.authors where id=current_setting('phase04.author_one_id')::uuid),
  'Phase 04.2 Author One '||current_setting('phase04.suffix'),
  'phase-04-2-author-one-revised-'||current_setting('phase04.suffix'),null,null,null,null
);

do $$
declare
  expected_old_path text := '/authors/phase-04-2-author-one-'||current_setting('phase04.suffix');
  expected_new_path text := '/authors/phase-04-2-author-one-revised-'||current_setting('phase04.suffix');
begin
  if not exists(select 1 from public.redirects where redirects.old_path=expected_old_path and redirects.new_path=expected_new_path) then
    raise exception 'slug redirect was not recorded';
  end if;
  if exists(select 1 from public.redirects r1 join public.redirects r2 on r2.old_path=r1.new_path where r1.old_path=expected_old_path) then
    raise exception 'slug redirect chain was created';
  end if;
  if not exists(select 1 from public.content_revisions where entity_type='author' and entity_id=current_setting('phase04.author_one_id')::uuid and revision=2) then
    raise exception 'updated author revision was not recorded';
  end if;
  if not exists(select 1 from public.admin_activity where action='author.updated' and entity_id=current_setting('phase04.author_one_id')::uuid) then
    raise exception 'source update audit event was not recorded';
  end if;
end $$;

-- Stale writes and recycling referenced sources must fail without changing their records.
do $$
declare
  topic_revision bigint;
  book_revision bigint;
begin
  select revision into topic_revision from public.topics where id=current_setting('phase04.topic_id')::uuid;
  begin
    perform public.admin_save_topic(current_setting('phase04.topic_id')::uuid,0,'Stale','stale-'||current_setting('phase04.suffix'),null);
    raise exception 'stale update unexpectedly succeeded';
  exception when serialization_failure then null;
  end;
  if (select revision from public.topics where id=current_setting('phase04.topic_id')::uuid) <> topic_revision then
    raise exception 'stale update changed the topic revision';
  end if;

  select revision into book_revision from public.books where id=current_setting('phase04.book_id')::uuid;
  begin
    perform public.admin_set_source_recycled('book',current_setting('phase04.book_id')::uuid,book_revision,true);
    raise exception 'referenced book recycle unexpectedly succeeded';
  exception when foreign_key_violation then null;
  end;
  if (select deleted_at from public.books where id=current_setting('phase04.book_id')::uuid) is not null
     or (select revision from public.books where id=current_setting('phase04.book_id')::uuid) <> book_revision then
    raise exception 'failed recycle changed the referenced book';
  end if;
end $$;

-- Force a late revision-write failure after the book row and ordered relationships have been changed.
-- The caught error must roll the complete RPC statement back, including metadata, ordering and audit writes.
insert into public.content_revisions(entity_type,entity_id,revision,snapshot,actor_id)
values('book',current_setting('phase04.book_id')::uuid,2,'{"test_blocker":true}'::jsonb,current_setting('phase04.admin_id')::uuid);

do $$
declare
  original_title text;
  original_revision bigint;
  original_authors uuid[];
  original_audits bigint;
begin
  select title,revision into original_title,original_revision from public.books where id=current_setting('phase04.book_id')::uuid;
  select array_agg(author_id order by position) into original_authors from public.book_authors where book_id=current_setting('phase04.book_id')::uuid;
  select count(*) into original_audits from public.admin_activity where entity_id=current_setting('phase04.book_id')::uuid;

  begin
    perform public.admin_save_book(
      current_setting('phase04.book_id')::uuid,original_revision,
      'This title must roll back','phase-04-2-work-rollback-'||current_setting('phase04.suffix'),null,'book',null,null,null,
      array[current_setting('phase04.author_one_id')::uuid,current_setting('phase04.author_two_id')::uuid]
    );
    raise exception 'forced revision collision unexpectedly succeeded';
  exception when unique_violation then null;
  end;

  if (select title from public.books where id=current_setting('phase04.book_id')::uuid) <> original_title
     or (select revision from public.books where id=current_setting('phase04.book_id')::uuid) <> original_revision then
    raise exception 'failed RPC left a partial book-row change';
  end if;
  if (select array_agg(author_id order by position) from public.book_authors where book_id=current_setting('phase04.book_id')::uuid) <> original_authors then
    raise exception 'failed RPC left a partial author-order change';
  end if;
  if (select count(*) from public.admin_activity where entity_id=current_setting('phase04.book_id')::uuid) <> original_audits then
    raise exception 'failed RPC left a partial audit event';
  end if;
  if exists(
    select 1 from public.redirects
    where old_path='/books/phase-04-2-work-'||current_setting('phase04.suffix')
      and new_path='/books/phase-04-2-work-rollback-'||current_setting('phase04.suffix')
  ) then
    raise exception 'failed RPC left a partial slug redirect';
  end if;
end $$;

rollback;
