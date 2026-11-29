begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists citext with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.schema_migrations (
  version text primary key,
  description text not null,
  applied_at timestamptz not null default now()
);
revoke all on private.schema_migrations from public, anon, authenticated;

do $$ begin create type public.work_type as enum ('book','essay','letter','speech','poem','article','collection','other'); exception when duplicate_object then null; end $$;
do $$ begin create type public.publication_status as enum ('draft','scheduled','published','unpublished'); exception when duplicate_object then null; end $$;
do $$ begin create type public.homepage_mode as enum ('manual','latest','automatic'); exception when duplicate_object then null; end $$;
do $$ begin create type public.rotation_interval as enum ('daily','weekly'); exception when duplicate_object then null; end $$;
do $$ begin create type public.layout_variant as enum ('standard','stacked'); exception when duplicate_object then null; end $$;
do $$ begin create type public.moderation_state as enum ('pending','accepted','rejected'); exception when duplicate_object then null; end $$;
do $$ begin create type public.report_state as enum ('pending','resolved','dismissed'); exception when duplicate_object then null; end $$;

create or replace function private.valid_year(value integer)
returns boolean language sql immutable strict set search_path = ''
as $$ select value between -10000 and 9999 and value <> 0 $$;

create or replace function private.http_url(value text)
returns boolean language sql immutable strict set search_path = ''
as $$ select value ~* '^https?://[^[:space:]]+$' $$;

create or replace function private.set_updated_revision()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  if row(new.*) is distinct from row(old.*) then new.revision = old.revision + 1; end if;
  return new;
end $$;

insert into private.schema_migrations(version, description) values ('20261129030100', 'extensions and types') on conflict (version) do nothing;

commit;
