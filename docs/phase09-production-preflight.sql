-- Phase 09 production pre-flight for supabase/migrations/20261206100110_informational_pages.sql
--
-- READ-ONLY. This file is one SELECT statement. It reads catalogs and two small tables (public.pages and
-- public.redirects, plus counts of administrator rows). It changes nothing, locks nothing explicitly and starts
-- no transaction of its own. Run it in the Supabase SQL Editor of the TheCommonplace project BEFORE applying the migration.
--
-- The SQL Editor shows just the last result set, so every check is a row of ONE result:
--   sec      the area checked
--   item     what was checked
--   value    what the database says (definitions are printed so they can be read, not assumed)
--   verdict  OK            as the migration expects
--            INFO          for the record
--            REVIEW ...    something differs: stop and read it before applying the migration
--
-- (The words INSERT, UPDATE and DELETE appear just as privilege names in has_table_privilege calls, which read privileges. The page
--  address of the image tool is written in two parts for the same reason. This file holds no write statement.)
-- Nothing printed here is a secret: no keys, no passwords, no user identifiers (just counts of administrators).
-- Save the whole result (for example as a screenshot or CSV) with the date, next to the backup record.

select sec, item, value, verdict
from (

  -- 1. Server and role -------------------------------------------------------------------------------------------------
  select 10 as o, 'environment' as sec, 'server_version' as item, current_setting('server_version') as value,
         case when current_setting('server_version_num')::int >= 150000 then 'OK' else 'REVIEW: older than 15, the docs record 17' end as verdict
  union all
  select 10, 'environment', 'full version', version(), 'INFO'
  union all
  select 11, 'environment', 'current_user / session_user', current_user || ' / ' || session_user, 'INFO'
  union all
  select 12, 'environment', 'owner of public.pages', pg_get_userbyid(c.relowner),
         case when pg_has_role(current_user, c.relowner, 'member') then 'OK: this role is the owner of pages or a member of the owner role'
              else 'REVIEW: this role is not the owner, so the migration may be refused' end
  from pg_class c where c.oid = 'public.pages'::regclass
  union all
  select 13, 'environment', 'schema ' || s, case when exists (select 1 from pg_namespace n where n.nspname = s) then 'present' else 'MISSING' end,
         case when exists (select 1 from pg_namespace n where n.nspname = s) then 'OK' else 'REVIEW' end
  from unnest(array['public', 'private', 'extensions', 'auth']) as s
  union all
  select 14, 'environment', 'extension ' || x, coalesce((select e.extversion || ' in schema ' || n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = x), 'MISSING'),
         case when exists (select 1 from pg_extension e where e.extname = x) then 'OK' else 'REVIEW: required by the existing schema' end
  from unnest(array['citext', 'pgcrypto', 'pg_trgm']) as x
  union all
  select 15, 'environment', 'schema private usable by anon and authenticated (needed by the triggers and constraints)',
         'anon=' || has_schema_privilege('anon'::name, 'private'::name, 'USAGE') || ' authenticated=' || has_schema_privilege('authenticated'::name, 'private'::name, 'USAGE'),
         case when has_schema_privilege('authenticated'::name, 'private'::name, 'USAGE') then 'OK' else 'REVIEW' end

  -- 2. Migration history -----------------------------------------------------------------------------------------------
  union all
  select 20, 'migration history', version, to_char(applied_at, 'YYYY-MM-DD HH24:MI') || ' ' || description, 'INFO' from private.schema_migrations
  union all
  select 21, 'migration history', 'prerequisite 20261203090210 (latest before this migration)',
         case when exists (select 1 from private.schema_migrations where version = '20261203090210') then 'recorded' else 'NOT RECORDED' end,
         case when exists (select 1 from private.schema_migrations where version = '20261203090210') then 'OK' else 'REVIEW: apply the earlier migrations first' end
  union all
  select 22, 'migration history', 'this migration 20261206100110',
         case when exists (select 1 from private.schema_migrations where version = '20261206100110') then 'ALREADY RECORDED' else 'not recorded' end,
         case when exists (select 1 from private.schema_migrations where version = '20261206100110') then 'REVIEW: already applied, do not apply again' else 'OK' end
  union all
  select 23, 'migration history', 'any version newer than 20261203090210 other than this one',
         coalesce((select string_agg(version, ', ' order by version) from private.schema_migrations where version > '20261203090210' and version <> '20261206100110'), 'none'),
         case when exists (select 1 from private.schema_migrations where version > '20261203090210' and version <> '20261206100110') then 'REVIEW: read it' else 'OK' end

  -- 3. public.pages: columns --------------------------------------------------------------------------------------------
  union all
  select 30, 'pages column', column_name, data_type || ' (' || udt_name || ') null=' || is_nullable || ' default=' || coalesce(column_default, '-'), 'INFO'
  from information_schema.columns where table_schema = 'public' and table_name = 'pages'
  union all
  select 31, 'pages column', 'expected ' || x, 'MISSING', 'REVIEW: the migration assumes this column'
  from unnest(array['id', 'slug', 'title', 'body', 'seo_title', 'seo_description', 'revision', 'created_at', 'updated_at']) as x
  where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'pages' and c.column_name = x)
  union all
  select 32, 'pages column', 'new column ' || c.column_name || ' already exists', c.data_type, 'REVIEW: the migration would fail on add column'
  from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'pages' and c.column_name in ('published', 'hidden', 'position', 'protected')
  union all
  select 33, 'pages column', 'slug type', coalesce((select udt_name from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'pages' and c.column_name = 'slug'), 'MISSING'),
         case when (select udt_name from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'pages' and c.column_name = 'slug') = 'citext' then 'OK: the migration casts with slug::text' else 'REVIEW' end

  -- 4. public.pages: constraints, indexes, triggers ---------------------------------------------------------------------
  union all
  select 40, 'pages constraint', conname || ' (' || case contype when 'c' then 'check' when 'u' then 'unique' when 'p' then 'primary key' when 'f' then 'foreign key' else contype::text end || ')',
         pg_get_constraintdef(oid),
         case when conname = 'pages_slug_check' then 'OK: the old four-slug check the migration drops by this name'
              when conname in ('pages_slug_format', 'pages_slug_reserved') then 'REVIEW: the name is already used'
              when contype = 'c' and pg_get_constraintdef(oid) ilike '%editorial-policy%' then 'REVIEW: an old slug check under another name would NOT be dropped and would block new pages'
              else 'INFO' end
  from pg_constraint where conrelid = 'public.pages'::regclass
  union all
  select 41, 'pages constraint', 'the old slug check is named pages_slug_check',
         case when exists (select 1 from pg_constraint where conrelid = 'public.pages'::regclass and conname = 'pages_slug_check') then 'yes' else 'NO' end,
         case when exists (select 1 from pg_constraint where conrelid = 'public.pages'::regclass and conname = 'pages_slug_check') then 'OK' else 'REVIEW: find the real name and tell the maintainer before applying' end
  union all
  select 42, 'pages index', indexname, indexdef, 'INFO' from pg_indexes where schemaname = 'public' and tablename = 'pages'
  union all
  select 43, 'pages trigger', tgname, pg_get_triggerdef(oid),
         case when tgname = 'pages_revision' then 'OK: the position change that the migration makes to the four rows passes through it, so their revision and updated_at move'
              when tgname in ('pages_place', 'pages_address_changed', 'pages_guard') then 'REVIEW: the name is already used'
              else 'INFO' end
  from pg_trigger where tgrelid = 'public.pages'::regclass and not tgisinternal
  union all
  select 44, 'pages dependents', 'view or rule that reads public.pages: ' || c.relname, c.relkind::text, 'REVIEW: check it still works with the new columns'
  from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class c on c.oid = r.ev_class
  where d.refobjid = 'public.pages'::regclass and c.oid <> d.refobjid group by c.relname, c.relkind
  union all
  select 45, 'pages dependents', 'function mentioning public.pages: ' || n.nspname || '.' || p.proname, 'security ' || case when p.prosecdef then 'definer' else 'invoker' end, 'INFO'
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ilike '%public.pages%'
  union all
  select 46, 'pages dependents', 'published in a publication (realtime)', coalesce((select string_agg(pubname, ', ') from pg_publication_tables where schemaname = 'public' and tablename = 'pages'), 'none'), 'INFO'

  -- 5. public.pages: row-level security and privileges ------------------------------------------------------------------
  union all
  select 50, 'pages rls', 'row level security enabled / forced', c.relrowsecurity::text || ' / ' || c.relforcerowsecurity::text,
         case when c.relrowsecurity then 'OK' else 'REVIEW: expected row level security on' end
  from pg_class c where c.oid = 'public.pages'::regclass
  union all
  select 51, 'pages policy', policyname, 'permissive=' || permissive || ' roles=' || roles::text || ' cmd=' || cmd || ' using=' || coalesce(qual, '-') || ' check=' || coalesce(with_check, '-'),
         case when policyname = 'pages_public_read' and cmd = 'SELECT' then 'OK: the migration replaces this policy by name (everything it replaces is shown here)'
              when policyname = 'pages_admin_all' then 'OK: the administrator policy, the migration leaves it as it is'
              else 'REVIEW: unexpected policy, combined with the others it can widen access' end
  from pg_policies where schemaname = 'public' and tablename = 'pages'
  union all
  select 52, 'pages policy', 'policy ' || x, case when exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'pages' and p.policyname = x) then 'present' else 'MISSING' end,
         case when exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'pages' and p.policyname = x) then 'OK'
              else 'REVIEW: the migration drops pages_public_read without if exists and would stop (nothing would change)' end
  from unnest(array['pages_public_read', 'pages_admin_all']) as x
  union all
  select 53, 'pages privileges', role_name,
         'read=' || has_table_privilege(role_name::name, 'public.pages'::regclass, 'SELECT') || ' add=' || has_table_privilege(role_name::name, 'public.pages'::regclass, 'INSERT')
           || ' change=' || has_table_privilege(role_name::name, 'public.pages'::regclass, 'UPDATE') || ' remove=' || has_table_privilege(role_name::name, 'public.pages'::regclass, 'DELETE'),
         case when role_name = 'anon' and (has_table_privilege('anon'::name, 'public.pages'::regclass, 'INSERT') or has_table_privilege('anon'::name, 'public.pages'::regclass, 'UPDATE') or has_table_privilege('anon'::name, 'public.pages'::regclass, 'DELETE'))
                then 'REVIEW: anonymous write privilege'
              when role_name = 'authenticated' and not has_table_privilege('authenticated'::name, 'public.pages'::regclass, 'SELECT') then 'REVIEW'
              else 'OK' end
  from unnest(array['anon', 'authenticated']) as role_name

  -- 6. Authorization functions the migration calls ------------------------------------------------------------------------
  union all
  select 60, 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         'security ' || case when p.prosecdef then 'definer' else 'invoker' end || ', config=' || coalesce(p.proconfig::text, '-')
           || ', execute: anon=' || has_function_privilege('anon', p.oid, 'EXECUTE') || ' authenticated=' || has_function_privilege('authenticated', p.oid, 'EXECUTE')
           || ', body: ' || left(regexp_replace(p.prosrc, '\s+', ' ', 'g'), 700),
         case when n.nspname = 'private' and p.proname in ('is_admin_authorized', 'is_admin_member', 'has_aal2', 'has_active_admin_session', 'record_slug_redirect')
                   and not has_function_privilege('authenticated', p.oid, 'EXECUTE') then 'REVIEW: authenticated must be able to execute it (RLS policies, triggers and the move function use it)'
              when p.proname in ('reserved_page_slug', 'place_new_info_page', 'info_page_address_changed', 'guard_info_pages', 'admin_move_info_page') then 'REVIEW: already exists, the migration would replace it'
              else 'INFO' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname = 'private' and p.proname in ('is_admin_authorized', 'is_admin_member', 'has_aal2', 'has_active_admin_session', 'jwt_session_id', 'record_slug_redirect', 'set_updated_revision',
                                                  'reserved_page_slug', 'place_new_info_page', 'info_page_address_changed', 'guard_info_pages'))
     or (n.nspname = 'public' and p.proname = 'admin_move_info_page')
  union all
  select 61, 'function', 'required ' || x, 'MISSING', 'REVIEW: the migration needs this function'
  from unnest(array['is_admin_authorized', 'is_admin_member', 'has_aal2', 'has_active_admin_session', 'record_slug_redirect', 'set_updated_revision']) as x
  where not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = x)

  -- 7. Data: the pages, their state, and conflicts with the new rules ----------------------------------------------------------
  union all
  select 70, 'pages data', 'row count', count(*)::text, 'INFO' from public.pages
  union all
  select 71, 'pages data', 'row ' || p.slug::text,
         'title=' || p.title || ', body ' || char_length(p.body) || ' chars, revision ' || p.revision || ', updated ' || to_char(p.updated_at, 'YYYY-MM-DD HH24:MI')
           || ', published=' || coalesce(to_jsonb(p) ->> 'published', '(column not there yet: every row is public today)')
           || ', hidden=' || coalesce(to_jsonb(p) ->> 'hidden', '(not yet)') || ', position=' || coalesce(to_jsonb(p) ->> 'position', '(not yet)'),
         case when p.slug::text in ('about', 'editorial-policy', 'privacy', 'contact') then 'OK: seeded page' else 'REVIEW: an extra page, check it against the new rules below' end
  from public.pages p
  union all
  select 72, 'pages data', 'seeded page ' || x, case when exists (select 1 from public.pages p where p.slug::text = x) then 'present' else 'MISSING' end,
         case when exists (select 1 from public.pages p where p.slug::text = x) then 'OK' else 'INFO: absent, the migration does not recreate it' end
  from unnest(array['about', 'editorial-policy', 'privacy', 'contact']) as x
  union all
  select 73, 'pages conflict', 'slugs that break the new format check (lowercase letters, digits, single hyphens, 2 to 60)',
         count(*)::text || coalesce(': ' || string_agg(p.slug::text, ', '), ''),
         case when count(*) = 0 then 'OK' else 'REVIEW: add constraint pages_slug_format would fail and roll the migration back' end
  from public.pages p where p.slug::text !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p.slug::text) not between 2 and 60
  union all
  select 74, 'pages conflict', 'slugs that are reserved by the new rules',
         count(*)::text || coalesce(': ' || string_agg(p.slug::text, ', '), ''),
         case when count(*) = 0 then 'OK' else 'REVIEW: add constraint pages_slug_reserved would fail and roll the migration back' end
  from public.pages p
  where p.slug::text = any (array['search', 'saved', 'my-commonplace', 'random', 'appearance', 'create' || '-image', 'excerpts', 'authors', 'books', 'topics', 'admin', 'api',
                                  'sitemap', 'robots', 'index', 'home', 'login', 'logout', 'scripts', 'fonts', 'assets', 'static', 'favicon', '404', '500'])

  -- 8. Redirects ---------------------------------------------------------------------------------------------------------------
  union all
  select 80, 'redirects column', column_name, data_type || ' null=' || is_nullable, 'INFO'
  from information_schema.columns where table_schema = 'public' and table_name = 'redirects'
  union all
  select 81, 'redirects data', 'row count', count(*)::text, 'INFO' from public.redirects
  union all
  select 82, 'redirects data', 'top-level redirect ' || r.old_path || ' -> ' || r.new_path, 'created ' || to_char(r.created_at, 'YYYY-MM-DD HH24:MI'),
         'INFO: a page-style redirect already exists'
  from public.redirects r where r.old_path ~ '^/[^/]+$' or r.new_path ~ '^/[^/]+$'
  union all
  select 83, 'redirects conflict', 'redirect whose old address is a page address today: ' || r.old_path, '-> ' || r.new_path,
         'REVIEW: the page is served first and the redirect is never used, the migration does not remove it'
  from public.redirects r join public.pages p on r.old_path = '/' || p.slug::text
  union all
  select 84, 'redirects policy', policyname, 'roles=' || roles::text || ' cmd=' || cmd || ' using=' || coalesce(qual, '-'), 'INFO'
  from pg_policies where schemaname = 'public' and tablename = 'redirects'

  -- 9. Tables the migration writes to or relies on ------------------------------------------------------------------------------
  union all
  select 90, 'admin_activity', 'columns used by admin_move_info_page (actor_id, action, entity_type, metadata)',
         coalesce((select string_agg(x, ', ') from unnest(array['actor_id', 'action', 'entity_type', 'metadata']) as x
                   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_activity' and c.column_name = x)), 'all present'),
         case when exists (select 1 from unnest(array['actor_id', 'action', 'entity_type', 'metadata']) as x
                           where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_activity' and c.column_name = x))
              then 'REVIEW' else 'OK' end
  union all
  select 91, 'administrators', 'enabled administrator accounts (count only)', count(*)::text, case when count(*) >= 1 then 'OK: the post-migration SQL test needs one of them' else 'REVIEW' end
  from public.admin_users where enabled
  union all
  select 92, 'administrators', 'administrator sessions open right now (count only)', count(*)::text, 'INFO: an open session keeps working through the migration'
  from public.admin_sessions where revoked_at is null and expires_at > now()

  -- 10. Locking: the change to public.pages in the migration waits for anything holding public.pages --------------------------------------------
  union all
  select 100, 'locks', 'transactions idle for more than a minute', count(*)::text,
         case when count(*) = 0 then 'OK' else 'REVIEW: an old open transaction can make the migration wait and queue every page read behind it' end
  from pg_stat_activity where state like 'idle in transaction%' and now() - xact_start > interval '1 minute'
  union all
  select 101, 'locks', 'locks held by other sessions on public.pages right now', count(*)::text, case when count(*) = 0 then 'OK' else 'REVIEW: look before applying' end
  from pg_locks where relation = 'public.pages'::regclass and pid <> pg_backend_pid()

  -- 11. Other things the migration and its test take for granted -------------------------------------------------------------
  union all
  select 110, 'assumption', 'private.schema_migrations has columns version, description', coalesce((select string_agg(x, ', ') from unnest(array['version', 'description']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'private' and c.table_name = 'schema_migrations' and c.column_name = x)), 'all present'), case when exists (select 1 from unnest(array['version', 'description']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'private' and c.table_name = 'schema_migrations' and c.column_name = x)) then 'REVIEW: the migration or its test uses a missing column' else 'OK' end
  union all
  select 111, 'assumption', 'private.record_slug_redirect takes (text, text)', coalesce((select pg_get_function_identity_arguments(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'record_slug_redirect' limit 1), 'MISSING'), case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'record_slug_redirect' and p.pronargs = 2 and p.proargtypes = '25 25'::oidvector) then 'OK' else 'REVIEW: the rename trigger calls it with two text values' end
  union all
  select 112, 'assumption', 'public.redirects has columns old_path, new_path', coalesce((select string_agg(x, ', ') from unnest(array['old_path', 'new_path']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'redirects' and c.column_name = x)), 'all present'), case when exists (select 1 from unnest(array['old_path', 'new_path']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'redirects' and c.column_name = x)) then 'REVIEW: the migration or its test uses a missing column' else 'OK' end
  union all
  select 113, 'assumption', 'public.admin_users has columns user_id, enabled', coalesce((select string_agg(x, ', ') from unnest(array['user_id', 'enabled']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_users' and c.column_name = x)), 'all present'), case when exists (select 1 from unnest(array['user_id', 'enabled']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_users' and c.column_name = x)) then 'REVIEW: the migration or its test uses a missing column' else 'OK' end
  union all
  select 114, 'assumption', 'public.admin_sessions has columns user_id, session_id, expires_at', coalesce((select string_agg(x, ', ') from unnest(array['user_id', 'session_id', 'expires_at']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_sessions' and c.column_name = x)), 'all present'), case when exists (select 1 from unnest(array['user_id', 'session_id', 'expires_at']) as x where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_sessions' and c.column_name = x)) then 'REVIEW: the migration or its test uses a missing column' else 'OK' end
  union all
  select 115, 'assumption', 'admin_activity columns that must have a value but have no default, besides actor_id and action', coalesce((select string_agg(c.column_name, ', ') from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_activity' and c.is_nullable = 'NO' and c.column_default is null and c.column_name not in ('actor_id', 'action')), 'none'), case when exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'admin_activity' and c.is_nullable = 'NO' and c.column_default is null and c.column_name not in ('actor_id', 'action')) then 'REVIEW: the move function would fail writing its activity row' else 'OK' end
  union all
  select 116, 'assumption', 'auth.uid() exists (used by the move function and the policies)', case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'auth' and p.proname = 'uid') then 'present' else 'MISSING' end, case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'auth' and p.proname = 'uid') then 'OK' else 'REVIEW' end
  union all
  select 117, 'assumption', 'every constraint on pages that mentions a slug list', coalesce((select string_agg(conname, ', ') from pg_constraint where conrelid = 'public.pages'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%slug%'), 'none'), 'INFO: just pages_slug_check should be listed, it is the one the migration drops'

) as checks
order by o, sec, item;
