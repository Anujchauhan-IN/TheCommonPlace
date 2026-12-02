-- Phase 04.9 structured content export.
-- Additive only: one read-only function. Requires 20261202040910. No table, column, policy or row changes.
-- One statement reads every table, so the export is a single consistent snapshot with no row limit.
begin;

-- Content and configuration only. Administrator membership, sessions, the activity log, rate-limit keys and
-- authentication data are never read, and revision authors (account identifiers) are removed.
create or replace function public.admin_export_content()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not private.is_admin_authorized() then
    raise exception 'not authorized' using errcode='42501';
  end if;
  return (select jsonb_build_object(
    'authors', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.authors t),
    'books', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.books t),
    'book_authors', (select coalesce(jsonb_agg(to_jsonb(t) order by t.book_id, t.position, t.author_id),'[]'::jsonb) from public.book_authors t),
    'editions', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.editions t),
    'topics', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.topics t),
    'excerpts', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.excerpts t),
    'excerpt_topics', (select coalesce(jsonb_agg(to_jsonb(t) order by t.excerpt_id, t.topic_id),'[]'::jsonb) from public.excerpt_topics t),
    'excerpt_working_drafts', (select coalesce(jsonb_agg(to_jsonb(t) order by t.excerpt_id),'[]'::jsonb) from public.excerpt_working_drafts t),
    'content_revisions', (select coalesce(jsonb_agg(to_jsonb(t) - 'actor_id' order by t.entity_type, t.entity_id, t.revision),'[]'::jsonb) from public.content_revisions t),
    'homepage_sections', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.homepage_sections t),
    'homepage_selections', (select coalesce(jsonb_agg(to_jsonb(t) order by t.section_id, t.position),'[]'::jsonb) from public.homepage_selections t),
    'site_settings', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.site_settings t),
    'navigation_items', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.navigation_items t),
    'pages', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.pages t),
    'redirects', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.redirects t),
    'submissions', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.submissions t),
    'content_reports', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]'::jsonb) from public.content_reports t)
  ));
end
$$;

revoke all on function public.admin_export_content() from public, anon;
grant execute on function public.admin_export_content() to authenticated;

insert into private.schema_migrations(version,description)
values('20261202041010','structured content export')
on conflict(version) do nothing;

commit;
