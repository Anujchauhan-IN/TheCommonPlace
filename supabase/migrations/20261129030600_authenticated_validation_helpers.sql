begin;

-- CHECK constraints on editorial tables invoke these SECURITY INVOKER helpers.
-- Authenticated administrators need only EXECUTE; anonymous readers never write.
revoke execute on function private.valid_year(integer) from public, anon;
revoke execute on function private.http_url(text) from public, anon;
grant execute on function private.valid_year(integer) to authenticated;
grant execute on function private.http_url(text) to authenticated;

insert into private.schema_migrations(version, description)
values ('20261129030600', 'authenticated editorial validation helpers')
on conflict (version) do nothing;

commit;
