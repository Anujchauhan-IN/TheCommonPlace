# Phase 03 Supabase setup

The project uses one authoritative Supabase project named **TheCommonplace** throughout development and production. Do not create separate development, staging or production database projects. The same database used during development becomes the production database at launch.

Never commit credentials, place a service-role key in the application, or apply a remote migration without explicit authorization.

## Create and connect the project

1. In the Supabase Dashboard, create one project with the project name `TheCommonplace` and record its region and project reference in the operator password manager.
2. Open **Project Settings → API**. Copy the Project URL into `PUBLIC_SUPABASE_URL` and the publishable/anon key into `PUBLIC_SUPABASE_PUBLISHABLE_KEY` for local Astro and the eventual Cloudflare deployment. Both environments point to this same project.
3. Keep `SITE_URL=http://localhost:4321` locally. At launch, set the deployed application's `SITE_URL` to the verified owned HTTPS origin without changing the Supabase project.
4. Never configure the service-role key in Astro, browser code or Cloudflare application variables.

## Generate and use authoritative TypeScript database types

On Android/Acode, use the Supabase Dashboard because it requires no unsupported local database runtime or credential-bearing project link:

1. Open the authoritative **TheCommonplace** project in Supabase Dashboard.
2. Open **API → Generate TypeScript types** and download the generated TypeScript file for the current schema.
3. Save it at the repository root as `database.types.ts`; do not hand-edit generated table, relationship, enum or RPC definitions.
4. Run `npm run check` to confirm the generated file matches the application queries.
5. Regenerate and replace the file after every applied schema migration that changes the Data API contract.

Both `createRequestSupabaseClient` and `createPublicSupabaseClient` use `Database` from this file. The generated file itself is excluded from lint rules that can conflict with generator output, but remains covered by strict TypeScript checking and focused schema/client tests.

The official CLI is also available as a Linux ARM64-musl binary. When an operator has a temporary Personal Access Token, this equivalent Android-compatible command may be used without committing the token or project reference:

```sh
printf 'Supabase access token: ' >&2
IFS= read -r -s SUPABASE_ACCESS_TOKEN
printf '\n' >&2
export SUPABASE_ACCESS_TOKEN
npx --yes supabase@3.4.0 gen types typescript \
  --remote="$SUPABASE_PROJECT_REF" \
  --schema public > database.types.ts
unset SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_REF
```

Official guidance: https://supabase.com/docs/guides/api/rest/generating-types

## Apply the existing migrations manually

The migration files are authoritative and append-only. Each migration executes in a transaction and records itself in `private.schema_migrations` only after its schema work succeeds.

In **SQL Editor**, create a new query for each file, paste the complete file contents, review them, and run exactly one file at a time in this order:

1. `supabase/migrations/20261129030100_extensions_and_types.sql`
2. `supabase/migrations/20261129030200_core_schema.sql`
3. `supabase/migrations/20261129030300_authorization_and_publication.sql`
4. `supabase/migrations/20261129030400_defaults.sql`
5. `supabase/migrations/20261129030500_homepage_selection_visibility.sql`
6. `supabase/migrations/20261129030600_authenticated_validation_helpers.sql`

Migration 05 closes a public RLS gap in which an enabled homepage selection could reveal the UUID of an author, book or topic that had no visible excerpt. Migration 06 restores only the authenticated `EXECUTE` privileges required by editorial CHECK constraints after migration 03's private-function revocation. If migrations 01–05 are already recorded, run only migration 06; do not rerun or edit recorded migrations.

Do not combine, reorder or partially run the files. Stop on any error; do not continue to the next migration until the failure has been reviewed. Repository commands do not apply these migrations remotely.

### Recovery check after a failed core-schema run

Migration `20261129030200_core_schema.sql` is enclosed by `begin`/`commit`, and PostgreSQL DDL is transactional. If it fails before `commit`, all objects created by that run and its migration-tracking insert are rolled back. Run this read-only query before retrying; it should return no rows:

```sql
with expected_tables(name) as (
  values
    ('authors'), ('books'), ('book_authors'), ('editions'), ('topics'),
    ('excerpts'), ('excerpt_topics'), ('homepage_sections'),
    ('homepage_selections'), ('site_settings'), ('navigation_items'),
    ('pages'), ('submissions'), ('content_reports'), ('content_revisions'),
    ('redirects'), ('admin_users'), ('admin_sessions'), ('admin_activity'),
    ('excerpt_working_drafts'), ('abuse_limits')
)
select 'table' as object_type, n.nspname || '.' || c.relname as object_name
from expected_tables e
join pg_catalog.pg_class c on c.relname = e.name and c.relkind in ('r', 'p')
join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
union all
select 'migration', version
from private.schema_migrations
where version = '20261129030200'
order by 1, 2;
```

If it returns any row, stop and investigate rather than deleting objects or rerunning blindly. Migration `20261129030100` remains applied and must not be rerun or modified.

### Recovery check after a failed authorization migration

Migration `20261129030300_authorization_and_publication.sql` is also enclosed by `begin`/`commit`. After a failure, run this read-only query; it should return no rows:

```sql
with expected_tables(name) as (
  values
    ('authors'), ('books'), ('book_authors'), ('editions'), ('topics'),
    ('excerpts'), ('excerpt_topics'), ('homepage_sections'),
    ('homepage_selections'), ('site_settings'), ('navigation_items'),
    ('pages'), ('submissions'), ('content_reports'), ('content_revisions'),
    ('redirects'), ('admin_users'), ('admin_sessions'), ('admin_activity'),
    ('excerpt_working_drafts'), ('abuse_limits')
), expected_functions(schema_name, function_name) as (
  values
    ('private', 'excerpt_is_visible'), ('private', 'jwt_user_id'),
    ('private', 'jwt_session_id'), ('private', 'is_admin_member'),
    ('private', 'has_aal2'), ('private', 'has_active_admin_session'),
    ('private', 'is_admin_authorized'),
    ('public', 'establish_admin_session'), ('public', 'touch_admin_session'),
    ('public', 'revoke_admin_session')
)
select 'function' as object_type, n.nspname || '.' || p.proname as object_name
from expected_functions e
join pg_catalog.pg_namespace n on n.nspname = e.schema_name
join pg_catalog.pg_proc p on p.pronamespace = n.oid and p.proname = e.function_name
union all
select 'policy', schemaname || '.' || tablename || '.' || policyname
from pg_catalog.pg_policies
where schemaname = 'public' and tablename in (select name from expected_tables)
union all
select 'rls_enabled', n.nspname || '.' || c.relname
from expected_tables e
join pg_catalog.pg_class c on c.relname = e.name and c.relkind in ('r', 'p')
join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
where c.relrowsecurity
union all
select 'private_schema_usage', role_name
from (values ('anon'), ('authenticated')) roles(role_name)
where pg_catalog.has_schema_privilege(role_name, 'private', 'USAGE')
union all
select 'migration', version
from private.schema_migrations
where version = '20261129030300'
order by 1, 2;
```

A zero-row result confirms that migration 03 did not retain its functions, policies, RLS state, private-schema grants or tracking row. Do not rerun migrations 01 or 02.

After all six succeed, run this read-only verification in SQL Editor:

```sql
select version, description, applied_at
from private.schema_migrations
order by version;
```

It must return exactly these versions in order: `20261129030100`, `20261129030200`, `20261129030300`, `20261129030400`, `20261129030500`, `20261129030600`.

### Verify the migration 06 helper grants

Run this read-only catalog query after migration 06:

```sql
with helpers(signature) as (
  values
    ('private.valid_year(integer)'),
    ('private.http_url(text)'),
    ('private.set_updated_revision()')
)
select
  p.oid::regprocedure::text as signature,
  p.prosecdef as security_definer,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anonymous_execute
from helpers h
join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(h.signature)
order by signature;
```

Expected results:

- `private.valid_year(integer)`: `security_definer = false`, authenticated execute `true`, anonymous execute `false`;
- `private.http_url(text)`: `security_definer = false`, authenticated execute `true`, anonymous execute `false`;
- `private.set_updated_revision()`: `security_definer = false`, authenticated execute `false`, anonymous execute `false`.

`valid_year(integer)` is required by author, book and edition year CHECK constraints. `http_url(text)` is required by edition, excerpt and submission URL CHECK constraints. The existing trigger function does not need an application-role grant after its triggers have been created. The excerpt body hash uses PostgreSQL/extension functions rather than a revoked private helper and is exercised by the rolled-back test.

## Configure administrator authentication

1. **Authentication → Providers → Email**: enable email/password sign-in, disable new-user signup, and disable anonymous sign-ins.
2. In the same Email provider settings, require a minimum password length of 12 and require lowercase, uppercase, numeric and symbol characters. Enable leaked-password protection when the project plan supports it.
3. **Authentication → URL Configuration**: while developing, set the site URL to `http://localhost:4321`. Add these exact redirect URLs, retaining only the origins actually used:
   - `http://localhost:4321/admin/recovery/callback`
   - `http://127.0.0.1:4321/admin/recovery/callback`
   - `https://YOUR_CONFIRMED_DOMAIN/admin/recovery/callback` at launch
4. Do not use wildcard production redirect URLs. At launch, replace the placeholder with the verified HTTPS origin and remove local callbacks if local recovery is no longer required.
5. **Authentication → Multi-Factor Authentication**: enable TOTP enrollment and verification. Phone MFA is not part of this workflow.
6. **Authentication → Users**: manually create the sole initial administrator with a strong unique password. Public registration remains unavailable.
7. Copy that user's UUID and run the reviewed statement below in SQL Editor:

```sql
insert into public.admin_users(user_id, enabled)
values ('ADMIN_USER_UUID', true)
on conflict (user_id) do update set enabled = excluded.enabled;
```

8. Start the application, sign in at `/admin/login`, enroll TOTP at `/admin/mfa`, verify a code, and confirm `/admin` is accessible.
9. Sign out and confirm `/admin` redirects to login. Confirm an AAL1 session cannot enter protected administration until TOTP verification succeeds.

The database enforces enabled `admin_users` membership, JWT `aal2`, a 30-minute idle limit and a 12-hour absolute administrator session. Public signup remains disabled.

## Configure administrator password recovery

The application uses Supabase Auth's native recovery token and email delivery. It never creates users, changes `admin_users`, enrolls or removes TOTP factors, or uses a service-role key.

1. Open **Authentication → Email Templates → Reset password** and use a token-hash link that points only to the application callback:

```html
<a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery">
  Reset administrator password
</a>
```

2. Keep the recovery subject and body generic. Do not include infrastructure details or claim that the recipient is an administrator.
3. Configure custom SMTP before production if the hosted test email service's recipient and hourly limits are insufficient. Verify sender-domain authentication and delivery without storing SMTP credentials in the repository.
4. Open **Authentication → Rate Limits** and keep recovery email limits conservative. The application also validates bounded input and always returns the same browser response for known, unknown, throttled and non-administrator addresses. Supabase Auth's native recovery-email rate limit is the authoritative server-side limit; no unauthenticated database rate-limit bypass or service-role credential is introduced.
5. Keep the Auth JWT lifetime short. A password update terminates the user's other Supabase sessions and the application follows it with global sign-out, revoking refresh tokens. Supabase documents that already issued access-token JWTs remain valid until their configured expiry.

Recovery flow:

1. `/admin/recover` accepts an email address and always shows the same anti-enumeration response.
2. Supabase sends a one-time recovery link to an existing Auth user when provider policy and rate limits permit it.
3. `/admin/recovery/callback` removes the token hash from the URL, stores it briefly in an HttpOnly, `SameSite=Lax` cookie scoped to the callback, and requires a same-origin CSRF-protected POST before token exchange. `Lax` is required because recovery begins as a top-level navigation from an external email client; the POST remains protected by same-origin and CSRF checks. Invalid, expired and already-used links share one response.
4. `/admin/recovery/verify` accepts only an already verified TOTP factor. It never enrolls or replaces a factor. The existing `establish_admin_session` RPC confirms enabled administrator membership and AAL2.
5. `/admin/recovery/reset` is protected by normal administrator authorization. It requires password confirmation and the configured strength policy, updates the password, revokes the current application session and globally signs out Supabase sessions.
6. The next login requires the new password and normal TOTP verification. If the existing TOTP factor is unavailable, use Supabase Dashboard identity verification; do not weaken or reset MFA through the public application.

Official references:

- https://supabase.com/docs/guides/auth/passwords
- https://supabase.com/docs/guides/auth/auth-email-templates
- https://supabase.com/docs/guides/auth/redirect-urls
- https://supabase.com/docs/guides/auth/password-security
- https://supabase.com/docs/guides/auth/rate-limits
- https://supabase.com/docs/guides/auth/signout

## Verify database security

Recorded operator result: migrations 01–06 are applied, `supabase/tests/phase03.sql` completed successfully as one rolled-back transaction, and the cleanup query returned no test records.

Run `supabase/tests/phase03.sql` as one SQL Editor execution only after all six migrations are present. The test:

- requires the existing enabled administrator membership but never changes it or the Auth user;
- creates randomly named content and a randomly identified administrator session only inside one transaction;
- checks edition/work integrity, publication requirements, case-insensitive slug uniqueness and homepage-selection integrity;
- verifies scheduled/public visibility and related-record RLS for anonymous and authenticated requests;
- verifies non-admin, administrator AAL1, administrator AAL2-before-session, authorized AAL2 and revoked-session behavior;
- ends with `rollback` and must never be changed to `commit`.

### Exact SQL Editor execution and expected results

1. Confirm **Authentication → Users** still contains the real administrator and that `public.admin_users` has that user's enabled membership. Do not change the account, password, factors or membership for this test.
2. Open **SQL Editor → New query**. Paste the complete saved contents of `supabase/migrations/20261129030600_authenticated_validation_helpers.sql` and run it once. Expected result: no error. Do not rerun migrations 01–05.
3. Run the migration-tracking and helper-grant queries above. Expected result: exactly six migration rows, ordered `20261129030100` through `20261129030600`, and the three helper rows with the exact privilege booleans documented above.
4. Open another new query. Paste the complete saved contents of `supabase/tests/phase03.sql` without adding, removing or reordering statements. Run the whole file as one execution. Do not highlight and run only part of it.
5. Expected result: no SQL error; the result set contains exactly one message, `Phase 03 database integrity and RLS verification passed; transaction will be rolled back.`; the final command is `ROLLBACK`. Any exception means the verification failed and must be investigated rather than bypassed.
6. Run the failed-test rollback verification query below as a separate read-only query. Expected result: zero rows.

The AAL2 scenario inserts and revokes only a test-namespaced `admin_sessions` row inside the rolled-back transaction. It does not update the real administrator, existing sessions or real content. If execution stops on an assertion, PostgreSQL leaves the transaction aborted and unable to commit; do not issue `COMMIT`. Close the query and investigate the reported assertion.

### Focused PostgREST permission checks

Run the Android-compatible Node verifier using the existing public project configuration:

```sh
npm run verify:phase03:postgrest
```

Without user tokens it performs only non-destructive anonymous checks: a public excerpt read must succeed, a private `admin_users` read must be denied, and an update request against the impossible all-zero UUID must be denied. It never prints keys or tokens.

Optional short-lived user tokens are read only from the current process environment:

- `PHASE03_NON_ADMIN_JWT`: an existing authenticated user with no `admin_users` membership; public reads succeed and administrator tables return no rows.
- `PHASE03_ADMIN_AAL1_JWT`: the existing administrator after password sign-in but before TOTP; administrator tables return no rows.
- `PHASE03_ADMIN_AAL2_JWT`: the administrator after TOTP and application-session establishment; enabled membership and the matching own session are visible.

Do not create an Auth user solely for this check without explicit authorization. Capture tokens only through trusted operator tooling, never paste them into source, documentation, chat or shell commands that will be retained. After placing available tokens in environment variables, run:

```sh
PHASE03_REQUIRE_ALL=1 npm run verify:phase03:postgrest
unset PHASE03_NON_ADMIN_JWT PHASE03_ADMIN_AAL1_JWT PHASE03_ADMIN_AAL2_JWT PHASE03_REQUIRE_ALL
```

Expected complete result: four `PASS` lines and no `SKIP`. If an existing non-admin user is unavailable, run the administrator checks without `PHASE03_REQUIRE_ALL=1`, record the non-admin check as manual/deferred, and do not create or delete a user.

Official Data API guidance: https://supabase.com/docs/guides/api/creating-routes

Also verify manually:

- an anonymous public query returns only due published/scheduled excerpts;
- drafts, future schedules, unpublished and deleted excerpts are absent;
- anonymous insert/update/delete requests are denied;
- `admin_users`, `admin_sessions`, moderation records, working drafts and audit records are unreadable anonymously;
- an enabled administrator at AAL2 can use protected routes;
- the same administrator at AAL1 is denied until TOTP verification.

### Tests that must not run automatically against the shared project

These operations cannot be safely enclosed in the database rollback used by the SQL test and must remain manual, narrowly scoped or deferred:

- creating/deleting non-administrator Auth users solely for tests;
- TOTP unenrollment, MFA reset and administrator recovery tests;
- destructive backup restoration or point-in-time recovery drills against the authoritative project;
- retention cleanup jobs that delete existing rows;
- permanent-delete, bulk destructive or migration rollback experiments involving real content;
- concurrency/load suites that require committed rows or can expose transient test content publicly.

Use the real administrator account for safe AAL1/AAL2 route checks. If a non-admin authorization check is required before launch, create one clearly named temporary Dashboard user, do not grant `admin_users` membership, perform only read/deny checks, and delete the Auth user immediately afterward.

## Failed-test rollback and test-record cleanup verification

A SQL assertion error aborts the transaction, so none of its fixture rows or temporary administrator-session changes can commit. Run this read-only query after a failed or successful Phase 03 database test:

```sql
select 'authors' as source, slug::text as identifier from public.authors where slug::text like 'phase03-test-%'
union all select 'books', slug::text from public.books where slug::text like 'phase03-test-%'
union all select 'topics', slug::text from public.topics where slug::text like 'phase03-test-%'
union all select 'excerpts', slug::text from public.excerpts where slug::text like 'phase03-test-%'
union all select 'editions', coalesce(title, id::text) from public.editions where title like 'phase03-test-%'
union all select 'homepage_sections', section_key from public.homepage_sections where section_key like 'phase03-test-%'
union all select 'submissions', id::text from public.submissions where body like 'phase03-test-%'
union all select 'admin_sessions', session_id::text from public.admin_sessions where session_id::text like '00000000-0000-4000-8000-%'
order by source, identifier;
```

The result must be empty. If rows exist, investigate first. Remove only confirmed test records in a reviewed transaction, deleting excerpts before editions/books/topics/authors. Never use a broad cleanup pattern or delete real content.

## Phase 04.4 working-draft migration

Back up first, and apply before running the Phase 04.4 application code. Follow the steps under "Remaining verification" for Phase 04.4 in `PROGRESS.md`: apply `supabase/migrations/20261201040410_excerpt_working_drafts.sql` once, run the rollback-only `supabase/tests/phase04_4.sql`, then regenerate `database.types.ts`. The migration is additive (one sequence, one nullable column, one index, four functions).

## Migration tracking and post-launch changes

- Never edit or rename a migration already listed in `private.schema_migrations`.
- Every schema change receives a new timestamped file in `supabase/migrations` and an atomic tracking insert in that file.
- Review SQL, lock impact, RLS/grant changes, backward compatibility and a rollback/forward-fix plan before execution.
- Take and verify a current backup before post-launch DDL. Prefer additive changes, short transactions and explicit `lock_timeout`/`statement_timeout` for potentially blocking work.
- Apply one reviewed migration manually, verify its tracking row, then smoke-test anonymous reads, admin AAL2 access and affected workflows before continuing.
- If a migration fails, preserve the error output and repair it with a new reviewed migration or safe forward fix; do not rewrite recorded history.

## Backups and recovery

Enable and verify the Supabase plan's managed backup/PITR capabilities before launch. In addition, create a weekly operator-controlled encrypted PostgreSQL dump and content export, retain four weekly copies, and record completion without storing credentials in the repository.

A restore test must never overwrite the authoritative `TheCommonplace` project. Before launch, validate a backup only through a provider-supported isolated restore or a temporary operator-controlled PostgreSQL restore target, then destroy that temporary target after verification. After launch, recovery actions require explicit authorization and a documented maintenance/rollback plan.
