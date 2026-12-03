-- Manual, transaction-scoped verification of bulk permanent deletion.
-- Replace the UUID below with the existing enabled administrator Auth user ID.
-- Run the whole script once, only after applying 20261203060110_bulk_purge.sql.
-- Only fixtures inserted here are deleted, and the final ROLLBACK is mandatory. The last result must show 0.
begin;
set local statement_timeout = '60s';
set local lock_timeout = '5s';

select set_config('bp.admin_id','REPLACE_WITH_EXISTING_ADMIN_USER_UUID',true);
select set_config('bp.session_id',gen_random_uuid()::text,true);
select set_config('bp.'||name,gen_random_uuid()::text,true)
from unnest(array['excerpt','author','book','edition','topic','spare','placed','active','op','op2']) as name;
-- Identifier order is deliberately the reverse of the order in which these may be deleted, so deleting by identifier would fail.
select set_config('bp.'||name,prefix||substr(gen_random_uuid()::text,9),true)
from (values ('topic','00000001'),('author','00000002'),('book','00000003'),('edition','00000004'),('excerpt','00000005')) as ordered(name,prefix);

do $$
begin
  if not exists(select 1 from public.admin_users where user_id=current_setting('bp.admin_id')::uuid and enabled) then
    raise exception 'bp.admin_id must be an existing enabled administrator';
  end if;
  if not exists(select 1 from private.schema_migrations where version='20261203060110') then
    raise exception 'bulk deletion migration tracking row is missing';
  end if;
  if has_function_privilege('anon','public.admin_bulk_purge(jsonb,text,uuid)','EXECUTE') then raise exception 'anon unexpectedly has EXECUTE'; end if;
  if not has_function_privilege('authenticated','public.admin_bulk_purge(jsonb,text,uuid)','EXECUTE') then raise exception 'authenticated is missing EXECUTE'; end if;
end $$;

insert into public.admin_sessions(user_id,session_id,expires_at)
values(current_setting('bp.admin_id')::uuid,current_setting('bp.session_id')::uuid,now()+interval '30 minutes');

-- A recycled excerpt with its recycled author, book, edition and topic, an unrelated topic, a placed excerpt and an active topic.
insert into public.authors(id,slug,name,deleted_at) values(current_setting('bp.author')::uuid,'zzbp-author','ZZBP Author',now());
insert into public.books(id,slug,title,deleted_at) values(current_setting('bp.book')::uuid,'zzbp-book','ZZBP Book',now());
insert into public.book_authors(book_id,author_id,position) values(current_setting('bp.book')::uuid,current_setting('bp.author')::uuid,0);
insert into public.editions(id,book_id,title,deleted_at) values(current_setting('bp.edition')::uuid,current_setting('bp.book')::uuid,'ZZBP Edition',now());
insert into public.topics(id,slug,name,deleted_at) values
  (current_setting('bp.topic')::uuid,'zzbp-topic','ZZBP Topic',now()),
  (current_setting('bp.spare')::uuid,'zzbp-spare','ZZBP Spare',now());
insert into public.topics(id,slug,name) values(current_setting('bp.active')::uuid,'zzbp-active','ZZBP Active');
insert into public.excerpts(id,slug,body,status,author_id,book_id,edition_id,deleted_at) values
  (current_setting('bp.excerpt')::uuid,'zzbp-excerpt','ZZBP passage','draft',current_setting('bp.author')::uuid,current_setting('bp.book')::uuid,current_setting('bp.edition')::uuid,now());
insert into public.excerpts(id,slug,body,status,deleted_at) values(current_setting('bp.placed')::uuid,'zzbp-placed','ZZBP placed','draft',now());
insert into public.excerpt_topics(excerpt_id,topic_id) values(current_setting('bp.excerpt')::uuid,current_setting('bp.topic')::uuid);
insert into public.content_revisions(entity_type,entity_id,revision,snapshot,actor_id)
values('excerpt',current_setting('bp.excerpt')::uuid,1,'{"excerpt":{}}'::jsonb,current_setting('bp.admin_id')::uuid);
do $$
declare v_section uuid;
begin
  select id into v_section from public.homepage_sections order by position limit 1;
  if v_section is null then raise exception 'no homepage section'; end if;
  insert into public.homepage_selections(section_id,position,excerpt_id) values(v_section,9997,current_setting('bp.placed')::uuid);
end $$;

-- Session-local helpers, removed by the rollback.
create function pg_temp.item(p_type text, p_name text, p_offset bigint default 0) returns jsonb language plpgsql as $$
declare v_id uuid := current_setting('bp.'||p_name)::uuid; v_revision bigint;
begin
  execute format('select revision from public.%I where id=$1', p_type||'s') into v_revision using v_id;
  return jsonb_build_object('type',p_type,'id',v_id,'revision',coalesce(v_revision,1)+p_offset);
end $$;
create function pg_temp.related() returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.item('topic','topic'),pg_temp.item('author','author'),pg_temp.item('book','book'),
    pg_temp.item('edition','edition'),pg_temp.item('excerpt','excerpt'),pg_temp.item('topic','spare'))
$$;
create function pg_temp.fixtures() returns bigint language sql as $$
  select (select count(*) from public.excerpts where slug like 'zzbp-%')+(select count(*) from public.authors where slug like 'zzbp-%')
    +(select count(*) from public.books where slug like 'zzbp-%')+(select count(*) from public.editions where title like 'ZZBP%')
    +(select count(*) from public.topics where slug like 'zzbp-%')
$$;
create function pg_temp.refused(p_label text, p_items jsonb, p_state text, p_detail text default null, p_confirmation text default 'DELETE', p_operation uuid default null) returns void language plpgsql as $$
declare v_state text; v_detail text; v_before bigint := pg_temp.fixtures(); v_audit bigint := (select count(*) from public.admin_activity);
begin
  begin
    perform public.admin_bulk_purge(p_items,p_confirmation,coalesce(p_operation,gen_random_uuid()));
    v_state := 'succeeded';
  exception when others then get stacked diagnostics v_state = returned_sqlstate, v_detail = pg_exception_detail;
  end;
  if v_state is distinct from p_state then raise exception '%: expected %, got %', p_label, p_state, v_state; end if;
  if p_detail is not null and v_detail is distinct from p_detail then raise exception '%: wrong refused record', p_label; end if;
  if pg_temp.fixtures() <> v_before or (select count(*) from public.admin_activity) <> v_audit then raise exception '%: a refused action changed something', p_label; end if;
end $$;

-- Anonymous, non-administrator, AAL1 and inactive-session callers are denied.
set local role anon;
do $$
begin
  begin perform public.admin_bulk_purge('[]','DELETE',gen_random_uuid()); raise exception 'anonymous bulk deletion unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
declare claims jsonb;
begin
  foreach claims in array array[
    jsonb_build_object('sub',gen_random_uuid(),'role','authenticated','aal','aal2','session_id',gen_random_uuid()),
    jsonb_build_object('sub',current_setting('bp.admin_id'),'role','authenticated','aal','aal1','session_id',current_setting('bp.session_id')),
    jsonb_build_object('sub',current_setting('bp.admin_id'),'role','authenticated','aal','aal2','session_id',gen_random_uuid())
  ] loop
    perform set_config('request.jwt.claims',claims::text,true);
    set local role authenticated;
    begin perform public.admin_bulk_purge('[]','DELETE',gen_random_uuid()); raise exception 'unauthorized bulk deletion unexpectedly succeeded';
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
end $$;

select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('bp.admin_id'),'role','authenticated','aal','aal2','session_id',current_setting('bp.session_id'))::text,true);
set local role authenticated;

-- Whole refusals: nothing is deleted and nothing is recorded.
do $$
declare
  v_spare jsonb := pg_temp.item('topic','spare');
begin
  perform pg_temp.refused('empty selection','[]','22023');
  perform pg_temp.refused('101 records',(select jsonb_agg(jsonb_build_object('type','topic','id',gen_random_uuid(),'revision',1)) from generate_series(1,101)),'22023');
  perform pg_temp.refused('duplicate record',jsonb_build_array(v_spare,v_spare),'22023');
  perform pg_temp.refused('missing confirmation',jsonb_build_array(v_spare),'22023',null,'delete');
  perform pg_temp.refused('stale revision',jsonb_build_array(v_spare,pg_temp.item('topic','topic',5)),'40001',current_setting('bp.topic'));
  perform pg_temp.refused('active record',jsonb_build_array(v_spare,pg_temp.item('topic','active')),'40001',current_setting('bp.active'));
  perform pg_temp.refused('author used by an unselected excerpt and book',jsonb_build_array(v_spare,pg_temp.item('author','author')),'23503',current_setting('bp.author'));
  perform pg_temp.refused('book used by an unselected excerpt',jsonb_build_array(v_spare,pg_temp.item('book','book'),pg_temp.item('edition','edition')),'23503',current_setting('bp.edition'));
  perform pg_temp.refused('topic used by an unselected excerpt',jsonb_build_array(v_spare,pg_temp.item('topic','topic')),'23503',current_setting('bp.topic'));
  -- The excerpt, edition and topic would be deletable first; the author's unselected book undoes them too.
  perform pg_temp.refused('rollback after earlier deletions',jsonb_build_array(pg_temp.item('excerpt','excerpt'),pg_temp.item('edition','edition'),pg_temp.item('topic','topic'),pg_temp.item('author','author')),'23503',current_setting('bp.author'));
  if not exists(select 1 from public.content_revisions where entity_id=current_setting('bp.excerpt')::uuid) then raise exception 'rollback lost the excerpt history'; end if;
  perform pg_temp.refused('homepage placement',jsonb_build_array(v_spare,pg_temp.item('excerpt','placed')),'23503',current_setting('bp.placed'));
end $$;

-- Related records are deleted together, with history and audit entries; a retry changes nothing.
do $$
declare
  v_items jsonb := pg_temp.related();
  v_op uuid := current_setting('bp.op')::uuid;
  v_reordered jsonb;
  v_audit bigint;
begin
  perform set_config('bp.items',v_items::text,true);
  if public.admin_bulk_purge(v_items,'DELETE',v_op) <> 6 then raise exception 'related deletion returned a wrong count'; end if;
  if pg_temp.fixtures() <> 2 then raise exception 'related records were not all deleted'; end if;
  if exists(select 1 from public.content_revisions where entity_id=current_setting('bp.excerpt')::uuid) then raise exception 'excerpt history remains'; end if;
  if (select count(*) from public.admin_activity where action='recycle.purged' and metadata->>'mutation_id'=v_op::text) <> 6 then raise exception 'per-record audit entries are missing'; end if;
  if (select count(*) from public.admin_activity where action='bulk.purged' and entity_id=v_op) <> 1 then raise exception 'batch audit entry is missing'; end if;
  v_audit := (select count(*) from public.admin_activity);
  select jsonb_agg(value order by ordinality desc) into v_reordered from jsonb_array_elements(v_items) with ordinality;
  if public.admin_bulk_purge(v_items,'DELETE',v_op) <> 6 or public.admin_bulk_purge(v_reordered,'DELETE',v_op) <> 6 then raise exception 'repeated request was not recognised'; end if;
  if (select count(*) from public.admin_activity) <> v_audit then raise exception 'repeated request recorded again'; end if;
  perform pg_temp.refused('identifier reused for another selection',jsonb_build_array(pg_temp.item('excerpt','placed')),'22023',null,'DELETE',v_op);
  perform pg_temp.refused('identifier reused for part of the selection',jsonb_build_array(v_items->0),'22023',null,'DELETE',v_op);
  -- A second request for records that are already gone is stale, not a partial success.
  perform pg_temp.refused('already deleted',v_items,'40001');
end $$;

-- A restore that got there first refuses the deletion; identifiers of other actions are not accepted.
insert into public.topics(id,slug,name,deleted_at) values(current_setting('bp.spare')::uuid,'zzbp-restored','ZZBP Restored',now());
do $$
declare
  v_op uuid := current_setting('bp.op2')::uuid;
  v_item jsonb := pg_temp.item('topic','spare');
begin
  perform public.admin_bulk_restore(jsonb_build_array(v_item),v_op);
  perform pg_temp.refused('deletion after restore',jsonb_build_array(v_item),'40001',current_setting('bp.spare'));
  perform pg_temp.refused('identifier of a restore',jsonb_build_array(v_item),'22023',null,'DELETE',v_op);
end $$;
reset role;

-- The same identifier from another administrator is refused. Needs a second Auth user; skipped when there is none.
do $$
declare v_other uuid; v_op uuid := gen_random_uuid(); v_items jsonb := jsonb_build_array(pg_temp.item('excerpt','placed'));
begin
  select id into v_other from auth.users where id <> current_setting('bp.admin_id')::uuid limit 1;
  if v_other is null then return; end if;
  insert into public.admin_activity(actor_id,action,entity_type,entity_id,metadata)
  select v_other,'bulk.purged','bulk',v_op,jsonb_build_object('content',md5((i->>'type')||':'||(i->>'id')||':'||(i->>'revision'))) from jsonb_array_elements(v_items) as i;
  set local role authenticated;
  perform pg_temp.refused('identifier of another administrator',v_items,'22023',null,'DELETE',v_op);
  reset role;
end $$;

-- Exactly 100 records are accepted.
insert into public.topics(slug,name,deleted_at) select 'zzbp-many-'||n,'ZZBP Many '||n,now() from generate_series(1,100) as n;
set local role authenticated;
do $$
begin
  if public.admin_bulk_purge((select jsonb_agg(jsonb_build_object('type','topic','id',id,'revision',revision)) from public.topics where slug like 'zzbp-many-%'),'DELETE',gen_random_uuid()) <> 100 then
    raise exception '100 records were not accepted';
  end if;
  if exists(select 1 from public.topics where slug like 'zzbp-many-%') then raise exception 'some of the 100 records remain'; end if;
end $$;
reset role;

select 'bulk deletion checks passed' as result;
rollback;

select count(*) as leftover_zzbp_rows from (
  select 1 from public.excerpts where slug like 'zzbp-%' union all select 1 from public.authors where slug like 'zzbp-%'
  union all select 1 from public.books where slug like 'zzbp-%' union all select 1 from public.editions where title like 'ZZBP%'
  union all select 1 from public.topics where slug like 'zzbp-%'
) x;
