begin;

-- Homepage selections must not reveal identifiers for entities that are not public.
drop policy homepage_selections_public_read on public.homepage_selections;
create policy homepage_selections_public_read
on public.homepage_selections
for select
to anon, authenticated
using (
  exists (
    select 1
    from public.homepage_sections hs
    where hs.id = section_id
      and hs.enabled
  )
  and (
    excerpt_id is null
    or exists (
      select 1
      from public.excerpts e
      where e.id = excerpt_id
        and private.excerpt_is_visible(e)
    )
  )
  and (
    author_id is null
    or exists (
      select 1
      from public.authors a
      where a.id = author_id
        and a.deleted_at is null
        and exists (
          select 1
          from public.excerpts e
          where private.excerpt_is_visible(e)
            and (
              e.author_id = a.id
              or exists (
                select 1
                from public.book_authors ba
                where ba.book_id = e.book_id
                  and ba.author_id = a.id
              )
            )
        )
    )
  )
  and (
    book_id is null
    or exists (
      select 1
      from public.books b
      where b.id = book_id
        and b.deleted_at is null
        and exists (
          select 1
          from public.excerpts e
          where e.book_id = b.id
            and private.excerpt_is_visible(e)
        )
    )
  )
  and (
    topic_id is null
    or exists (
      select 1
      from public.topics t
      where t.id = topic_id
        and t.deleted_at is null
        and exists (
          select 1
          from public.excerpt_topics et
          join public.excerpts e on e.id = et.excerpt_id
          where et.topic_id = t.id
            and private.excerpt_is_visible(e)
        )
    )
  )
);

insert into private.schema_migrations(version, description)
values ('20261129030500', 'homepage selection public visibility')
on conflict (version) do nothing;

commit;
