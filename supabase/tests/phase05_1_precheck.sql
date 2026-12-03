-- Read-only. Run BEFORE applying 20261202050110. Changes nothing.
-- duplicate_placement rows block the migration. The others are reported for review only.
select 'duplicate_placement' as finding, h.excerpt_id::text as subject, string_agg(s.section_key||':'||h.position, ', ' order by s.position, h.position) as detail
from public.homepage_selections h join public.homepage_sections s on s.id=h.section_id
where h.excerpt_id is not null group by h.excerpt_id having count(*) > 1
union all
select 'saved_selection', s.section_key||':'||h.position, coalesce(h.excerpt_id, h.author_id, h.book_id, h.topic_id)::text
from public.homepage_selections h join public.homepage_sections s on s.id=h.section_id
union all
select 'redirect_from_live_address', r.old_path, r.new_path from public.redirects r
where r.old_path in (select '/excerpts/'||slug::text from public.excerpts union all select '/authors/'||slug::text from public.authors
  union all select '/books/'||slug::text from public.books union all select '/topics/'||slug::text from public.topics)
union all
select 'redirect_chain', a.old_path, a.new_path||' -> '||b.new_path from public.redirects a join public.redirects b on b.old_path=a.new_path
order by 1, 2;
