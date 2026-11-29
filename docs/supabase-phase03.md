# Phase 03 Supabase setup

Use separate Supabase projects for test and production. Never paste production keys into the repository, and do not use a service-role key in the application.

## Migration order

Run these files exactly once, in this order, in a disposable local/test project first:

1. `supabase/migrations/20261129030100_extensions_and_types.sql`
2. `supabase/migrations/20261129030200_core_schema.sql`
3. `supabase/migrations/20261129030300_authorization_and_publication.sql`
4. `supabase/migrations/20261129030400_defaults.sql`

With the Supabase CLI installed on a supported host, `supabase db reset` applies the ordered migrations locally. No command in this repository targets a remote database automatically. Run `psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase03.sql` only against the disposable test database.

## Dashboard configuration

1. Authentication > Providers > Email: enable email/password sign-in, disable new-user signups and disable anonymous sign-ins.
2. Authentication > URL Configuration: set the owned production site URL when known; add only explicit local/test redirect URLs.
3. Authentication > Multi-Factor Authentication: enable TOTP enrollment and verification. Do not enable phone MFA for this workflow.
4. Authentication > Users: create the initial administrator manually with a strong unique password. Do not expose a public registration or recovery route.
5. Copy the user's UUID, then run the reviewed statement in the SQL editor: `insert into public.admin_users(user_id, enabled) values ('USER_UUID', true);`.
6. Sign in at `/admin/login`, enroll TOTP at `/admin/mfa`, verify it, and retain recovery access through the provider dashboard after identity verification.
7. Project Settings > API: set `PUBLIC_SUPABASE_URL` and the publishable/anon key in the matching environment. Never configure the service-role key in Astro or Cloudflare.
8. Keep JWT/session defaults compatible with the server-enforced 30-minute idle and 12-hour absolute administrator session. The database session record is authoritative for admin access.
9. Before production, review provider backups and retention. Maintain weekly operator-controlled encrypted PostgreSQL dumps and content exports, retain four, and test restoration in a separate project.

## Security behavior

Anonymous access is SELECT-only and RLS exposes only due published/scheduled excerpts plus related visible records. Drafts, future schedules, deleted records, moderation data, working drafts, audit records, administrator membership and sessions have no anonymous policy. Admin writes require an enabled `admin_users` row, JWT `aal2`, and an active database session. Public signup remains disabled.
