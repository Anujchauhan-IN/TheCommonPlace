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

**Status (8 December 2026, from the repository only; Google Drive and GitHub were not accessed).** The operator reports that the production backup is maintained in Google Drive. This document also records an uploaded manual backup that passed `rclone check` (undated). The weekly workflow is on `main`; whether its secrets are set and whether any run has succeeded is not recorded here. No restore drill has been run, so no backup has been shown to restore.

**Restore safety (8 December 2026, tested on stand-ins and synthetic data only; no Supabase restore has been run).** `dump`, `verify`, the backup format, the schedule and the Google Drive upload are unchanged. `restore` (`scripts/restore-guard.mjs`) now:
- omits the one top-level `CREATE SCHEMA public;` and refuses a backup without exactly one;
- removes the restoring role's existing default grants in `public` for `anon`, `authenticated`, `service_role` and `PUBLIC` before loading (the dump's own grants and default privileges then apply), and refuses other or global default privileges;
- refuses a target with a `private` schema or any object in `public`, or where `anon`, `authenticated` or `service_role` has powers or memberships it must not have;
- runs each `ALTER DEFAULT PRIVILEGES` statement where the restoring role may; otherwise (`supabase_admin`) leaves it out only if the target already holds exactly the same, and refuses if not;
- checks, inside the one transaction, so that a failure keeps nothing (codes `CPR01`–`CPR07`): row counts of every table; row-level security; policy definitions; function definitions and security properties; triggers and whether enabled; indexes; constraints; privileges on objects and both schemas; default privileges.

`tests/restore-engine.test.ts` runs this on an in-memory PostgreSQL 17 (`@electric-sql/pglite` 0.4.6, pinned because newer lines are PostgreSQL 18 and later) with the project's migrations and a real `pg_dump`. It is not a Supabase restore.

**Not checked after a restore:** columns, column defaults and NOT NULL; type labels; sequence settings and values; extension versions; anything outside `public` and `private`. Role attributes and memberships are not in the backup: only unsafe settings of the three API roles are refused.

**Known gaps:**
- After a restore, run `notify pgrst, 'reload schema';` on the target: the restore does not trigger it, and the REST API answers `PGRST205` until then (seen in the 8 December 2026 drill; see PROGRESS.md).
- A new project whose `supabase_admin` default privileges differ from the source's is refused (`CPR06`), and the restoring role cannot change them.
- A new project that already has a function in `public` is refused.
- `verify` does not check `recycled_links`, `excerpt_search` or migration history rows (restore does).
- Backups taken before `20261207100110` was applied contain no `recycled_links` table.
- A run that never starts (schedule disabled, Actions off) raises no alert.

**Earlier status (6 December 2026), superseded where it conflicts with the above: tooling and procedure exist and are tested against stand-in PostgreSQL tools only. No backup has been taken from the project and no restore drill has been run. Recovery is unverified, and nothing here may be described as a working recovery until a dump has been taken and a drill has succeeded.**

### What the Free plan provides
The operator confirmed in the Dashboard that the project is on the Free plan with no scheduled backups. Supabase documents Free projects as having no managed backups and recommends regular exports with off-site copies; daily backups start on Pro and point-in-time recovery is a paid add-on. Until the plan changes, the weekly operator dump below is the only recovery path. Dashboard restore and point-in-time recovery are **not available**; that is an accepted limitation, not a verified capability.

### What the database backup contains, and what it does not
| Contained in the encrypted backup | Must be configured separately (not in any backup) |
|---|---|
| Data of `auth.users`, `auth.identities`, `auth.mfa_factors` (accounts, password hashes, TOTP enrolment records) | **Auth settings** in the Dashboard: public sign-up disabled, TOTP enrolment and verification enabled, minimum password length 12, session and rate-limit settings, email provider and templates |
| Schemas `public` and `private`: tables, data, functions, policies (RLS), grants | **Site URL and redirect URLs** (`/admin/recovery/callback` for each origin; steps in this document) |
| `private.schema_migrations` (migration history) | **API keys and JWT configuration**: a new project has its own publishable key, project URL and signing keys. Update `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_PUBLISHABLE_KEY` and the Cloudflare variables and secrets; every existing session becomes invalid |
| A manifest (inside the encrypted file) with per-table row counts, server version and the auth-table column list | **The database password**, and Dashboard network or SSL settings |
| Excluded on purpose: data of `admin_sessions` and `abuse_limits` | **`pg_cron` and the retention job** (`select cron.schedule('commonplace-activity-retention', '30 21 * * *', 'select private.purge_expired_activity()');`), which are not part of a schema dump. The `extensions` schema and the three extensions the dump needs (pgcrypto, citext, pg_trgm) are created by the restore itself |
| | Sessions and refresh tokens (never backed up), Cloudflare configuration, `.env` values, the domain |
`supabase/config.toml` describes local development only; it does not describe the hosted project's settings. The hosted Auth configuration is a manual checklist and has not been exported anywhere; record it in the Dashboard before relying on recovery.

### Accounts: every reference to `auth.users`
| Column | On delete | Consequence for recovery |
|---|---|---|
| `admin_users.user_id` | cascade | Membership disappears with the account |
| `admin_sessions.user_id` | cascade | Sessions are not restored |
| `admin_activity.actor_id` | **restrict** | Audit rows need their account to exist |
| `content_revisions.actor_id` | **restrict** | Revision history needs its account to exist |
No other table refers to an account. An account that has ever acted cannot be deleted (disable it instead), and content cannot be restored into a project whose `auth.users` lacks the original identifiers.

### Recovery scenarios and their status
| Scenario | Status |
|---|---|
| **Fresh project** (new empty project, the original is gone or you are rehearsing): `restore` loads accounts first, then content, in one transaction | **Implemented. Untested against Supabase.** The drill is the test |
| **Same project, content lost but accounts intact** | **Not implemented.** `restore` deliberately refuses the authoritative project and any target that already has tables or accounts. Doing this would need a manual, reviewed procedure (restore the `public` and `private` data only); none exists or has been tested |
| **Accounts unusable** (restore the content without the original accounts) | **Not implemented, not tested.** The content tables refer to account identifiers that would not exist. A possible manual path is: restore with ordering relaxed, create new administrators in Authentication, insert their `admin_users` rows, accept that old audit and revision rows name accounts that no longer exist. Treat it as unproven |
| **TOTP after a restore into a new project** | **Not promised.** Whether restored enrolment records still verify in another project depends on how the authentication service stores the secrets, which has not been checked. The drill must prove a real administrator sign-in with the existing authenticator and an AAL2 session. If it does not work, administrators must re-enrol, which needs operator access to the drill project |
The backup carries the original identifiers, password hashes and enrolment records, so *if* they restore correctly, administrators return with their own passwords and authenticators and the audit and revision rows stay valid. Everyone must sign in again either way.

### Backup design
**One consistent snapshot.** `dump` opens one `psql` session that starts a `REPEATABLE READ`, `READ ONLY` transaction and exports its snapshot (`pg_export_snapshot`). The row counts, the source description and both `pg_dump` runs (`--snapshot`) use that snapshot while the session stays open, so accounts, content, counts and manifest describe one moment even while the site is being edited. The manifest is the first line of the encrypted payload, so a file and its manifest cannot disagree; a plain copy is written next to the file only for convenience, and `verify` checks it against the file. After encrypting, `dump` decrypts the file, compares it with what was dumped and checks every table's row count in the data against the manifest; any difference removes the file. A failed `pg_dump`, or an exit code other than zero from either run, removes the file. This needs a session pooler (port 5432) or direct connection; whether the hosted pooler allows exported snapshots is unverified until the first dump.
**Reading the snapshot session.** Every value the session reports is converted to single-line `jsonb` text before it is printed, and the parser also accepts a value that spans several lines or ends in CRLF. It requires a hex snapshot identifier, an integer count for every counted table, a server version and complete metadata for `auth.users`, `auth.identities` and `auth.mfa_factors`: each table must be visible with its expected key columns (`users`: id, email, encrypted_password; `identities`: id, user_id, identity_data, provider; `mfa_factors`: id, user_id, factor_type, secret). Anything else, including a connecting role that cannot see an auth table, stops the dump before `pg_dump` runs. The same check is applied to the target before a restore (even with `--accept-auth-schema-difference`) and to the manifest inside a backup.
**Time limits.** `BACKUP_SNAPSHOT_TIMEOUT_SECONDS` (default 60, at most 600) limits how long the snapshot session may take to become ready. `BACKUP_DUMP_TIMEOUT_SECONDS` (default 1800, at most 21600) limits the whole dump: opening, both `pg_dump` runs, encryption, checking and closing the session. A value that is not a positive number within its maximum is refused. When a limit is reached, every child process is killed (the server then rolls the snapshot transaction back when the connection drops), the partial file is removed and nothing is published. The session is closed and the limit re-checked before the file receives its name. Raise the overall limit if a database ever grows large enough to need it.
**TLS.** The connection must use `sslmode=verify-full` (the default; any other mode is refused unless `BACKUP_ALLOW_WEAK_TLS=yes`). `BACKUP_SSL_ROOT_CERT` must name the Supabase CA certificate (Dashboard → Database → Settings → SSL configuration); the file must hold parseable, unexpired certificates including a certificate authority. Optionally pin it with `BACKUP_SSL_ROOT_CERT_SHA256`. Without verification, a network attacker could receive the database password and the whole database.
**Obtaining and checking the CA certificate and its fingerprint.** Download the certificate yourself from Dashboard → Database → Settings → SSL configuration (signed in, over HTTPS) and save it outside the repository with `chmod 600`. Compute its fingerprint with `openssl x509 -in <file> -noout -fingerprint -sha256` (or, with Node, `new crypto.X509Certificate(fs.readFileSync(file)).fingerprint256`) and also read `-subject -issuer -dates`. This document does not state a fingerprint, because none has been verified from an official source; compare yours with any value Supabase publishes, or download the certificate a second time from another device or network and check that both fingerprints are identical. Record the value somewhere outside this device and set `BACKUP_SSL_ROOT_CERT_SHA256` to it if you want later substitution of the file to be detected. The pin is optional; without it, only the host-name check against the file you supplied protects the connection.
**Connection URL.** Only Supabase hosts are accepted: a session pooler (`…pooler.supabase.com`, user `postgres.<ref>`) or `db.<ref>.supabase.co`, port 5432 only (the transaction pooler on 6543 is refused). The reference in the host and in the user must agree. Percent-encode special characters in the password (`@`→`%40`, `/`→`%2F`, `#`→`%23`, `?`→`%3F`, `%`→`%25`), or leave the password out of the URL and put it alone in an owner-only file named by `BACKUP_DB_PASSWORD_FILE` (`BACKUP_RESTORE_PASSWORD_FILE` for a restore). Other URL parameters are refused. Child programs get a clean environment: inherited `PG*` variables are dropped, the password goes only in `PGPASSWORD`, never on a command line, and `--no-password` stops any prompt.
**Which project is authoritative.** Every available source is read and they must agree: `PUBLIC_SUPABASE_URL` in the environment, `PUBLIC_SUPABASE_URL` in `.env` (each only if it has the form `<ref>.supabase.co`), and `supabase/.temp/linked-project.json` (refused if it exists but is unreadable). If two sources name different projects, for example a drill URL left exported in the shell while the linked file names production, both `dump` and `restore` refuse and print both references; unset the wrong one. `BACKUP_AUTHORITATIVE_REF` (comma-separated) can only add protected projects, never remove one. If no source gives a reference, both refuse. A dump must name an authoritative project; a restore must not. With a custom domain for the project, set `BACKUP_AUTHORITATIVE_REF`.
**Directory and file names.** Backups go to `~/commonplace-backups` (or `BACKUP_DIR`), never inside the repository (links are resolved before anything is created). Only directories the script creates are made owner-only; existing directories keep their permissions (a warning is printed if others can write). Names carry a timestamp and random bytes, and a file is never replaced.
**Encryption.** `scripts/backup-crypto.mjs`: AES-256-GCM in 1 MiB frames, key from the passphrase with scrypt (N=2^17, random salt per file, exponent stored in the header and bounded to 2^15–2^18 before any key is derived, files over 256 MiB refused). Every frame authenticates the whole header, its position and whether it is the last, so a changed, reordered, removed, appended or cut-off frame fails, and decryption returns nothing at all unless the whole file is genuine. The passphrase comes only from an owner-only file (`BACKUP_PASSPHRASE_FILE`), at least 20 characters, with at least 10 different characters, no repeated block, no run of five equal characters, not digits only and without common or project words. That is a floor: use five or more random words or 24+ random characters. Plaintext never touches disk.
**Test overrides.** Stand-in tools and test paths are honoured only with `COMMONPLACE_BACKUP_TEST_MODE=1` (which prints a warning); set without it they cause a refusal.

### Weekly procedure (operator, about 10 minutes)
Prerequisites: `pg_dump` and `psql` of at least the server's major version (17 here), the Supabase CA certificate saved outside the repository, the passphrase file (`chmod 600`), and the session-pooler URL from Dashboard → Connect.
```
export BACKUP_PASSPHRASE_FILE=~/.commonplace-backup-passphrase
export BACKUP_SSL_ROOT_CERT=~/supabase-ca.crt
export BACKUP_DB_URL='postgresql://postgres.<ref>:<percent-encoded password>@<pooler host>:5432/postgres?sslmode=verify-full'
node scripts/backup.mjs dump
node scripts/backup.mjs verify ~/commonplace-backups/<file>.sql.enc
```
Then download `/admin/export`, encrypt it (`node scripts/backup-crypto.mjs encrypt < export.json > export.json.enc`, same variables) and delete the plaintext download. Copy the `.enc` files off this device, keep the passphrase in a password manager that does not live only on this device, and note the date and SHA-256 outside the repository. `verify` proves a file is intact and complete as dumped; it does not prove that it restores.
Retention of manual backups: the four latest weekly backups and one monthly backup for three months; remove older files by exact name. The automated workflow (next section) keeps two. Take a backup before any data-changing migration.

### Automated weekly backups (GitHub Actions)
`.github/workflows/weekly-backup.yml` runs every Sunday at 03:23 UTC and on demand (Actions → "Weekly database backup" → Run workflow, from `main`). It runs on a GitHub-hosted runner, so it does not depend on the Android device. It reuses the scripts above: `scripts/backup.mjs dump` (snapshot, encryption, its own decrypt-and-inspect check, TLS `verify-full`, authoritative-project check, time limits, sanitized output), `scripts/backup.mjs verify` again on the finished file, then `scripts/backup-ci.mjs publish`, which only uploads and trims. The workflow only reads the database. It never restores.

**What is already configured, and what is not.**
| Already in place (nothing to repeat) | Still to do in GitHub |
|---|---|
| The `gdrive` rclone remote, authorised on the Android device | Add the six secrets below (`RCLONE_CONF` is copied from that remote, no new Google setup) |
| The folder `gdrive:TheCommonplace-Backups`, holding an uploaded and verified encrypted backup and manifest (`rclone check`: 0 differences, 2 matching files) | Merge the workflow into `main` (it only runs from `main`): done, it is on `main` |
| The backup scripts, passphrase, Supabase CA certificate and session-pooler URL used for manual backups | Run the workflow once by hand and check the result |

**Google Drive authentication.** The workflow uses the existing `gdrive` remote. No new OAuth client, rclone remote or Drive folder is created. GitHub cannot read the Android device, so the remote's configuration is copied once into the `RCLONE_CONF` secret. The workflow writes it to an owner-only file on the runner for the length of the job and deletes it afterwards. It needs only the `[gdrive]` section.

*Copying the existing `[gdrive]` section into the secret without displaying it.* Never paste it into chat, a commit or a log: it contains an OAuth token that gives access to the Drive. Pick one method.
- **A. GitHub CLI in AcodeX Terminal** (if `gh` is installed and signed in with `gh auth status`; `gh auth login` otherwise). The section is written to a private temporary file, sent straight to GitHub, and the file is removed. Nothing is printed. Replace `OWNER/REPO` with this repository.
  ```
  umask 077
  cfg="$(rclone config file | tail -n 1)"
  tmp="$HOME/.gdrive-section.conf"
  awk '/^\[/{on=($0=="[gdrive]")} on' "$cfg" > "$tmp"
  grep -c '^\[' "$tmp"            # must print 1 (only a count is shown)
  gh secret set RCLONE_CONF --repo OWNER/REPO < "$tmp"
  /bin/busybox unlink "$tmp"
  ```
  Do not use `cat`, `echo` or `set -x` on the file, and do not use plain `rm` on this device (see CLAUDE.md). The output of `rclone config file` is only a path.
- **B. Copy and paste in the browser.** Open the path printed by `rclone config file` in the Acode editor, select only the lines from `[gdrive]` up to (not including) the next `[` section header, copy, and paste into GitHub → Settings → Secrets and variables → Actions → New repository secret → name `RCLONE_CONF`. Close the file without editing it, and clear the clipboard afterwards (copy any unrelated word).
In both cases the secret must start with the line `[gdrive]`. GitHub never shows a secret again; to change it, set it again.

*What to know about the copy.* It is a snapshot of the token. Google access tokens last about an hour and are renewed from the long-lived refresh token during each run, which stays valid unless the Google account's access for rclone is revoked or the Google Cloud app that issued it is in "Testing" status (refresh tokens then expire after 7 days). If the workflow's login ever fails while the Android remote still works, copy the section again by the same steps. The Android device and the workflow share one grant, so revoking rclone's access in the Google account's security page cuts off both.

**Secrets** (Settings → Secrets and variables → Actions → Repository secrets; an Environment limited to `main` is a stricter alternative). Nothing is stored in the repository.
| Secret | Content |
|---|---|
| `BACKUP_DB_URL` | Session-pooler URL, `postgresql://postgres.<ref>:<percent-encoded password>@<pooler host>:5432/postgres?sslmode=verify-full`. Use a database user that can read everything (the `postgres` role). Reset the database password to a fresh one dedicated to this job. |
| `BACKUP_AUTHORITATIVE_REF` | The TheCommonplace project reference (the part before `.supabase.co`). The dump refuses a URL naming any other project. |
| `BACKUP_SSL_ROOT_CERT_PEM` | The full text of the Supabase CA certificate (Dashboard → Database → Settings → SSL configuration). |
| `BACKUP_SSL_ROOT_CERT_SHA256` | Optional but recommended: the certificate's SHA-256 fingerprint (see "Obtaining and checking the CA certificate"). An empty secret disables the pin. |
| `BACKUP_PASSPHRASE` | The backup passphrase (at least 20 characters, as `backup-crypto.mjs` requires). Keep a copy in a password manager that does not live only on one device: without it the backups cannot be opened, and GitHub never shows a secret again. |
| `RCLONE_CONF` | The `[gdrive]` section of the existing rclone configuration, copied as described above. |
The runner writes these to owner-only files in its temporary folder, outside the repository, and deletes the files at the end of the job even after a failure. Nothing is uploaded as a workflow artifact, no step prints a secret, and tool output passes through the same sanitizers as local runs. The job runs only from `main`, with `contents: read`, a 60-minute limit, and one run at a time (`concurrency`, never cancelling a run in progress).

**What a run does, in order, and what stops it.**
1. Dump and encrypt (`backup.mjs dump`): any failure leaves no file.
2. `backup.mjs verify` on the finished file and its manifest copy; then `backup-ci.mjs` verifies again and requires the manifest copy's SHA-256 to match.
3. List the Drive folder. A failed login or a missing folder stops the run here, before any upload. The folder is never created by the job.
4. Upload as `weekly-<name>.sql.enc.partial`, download it again, compare its SHA-256 with the manifest copy and run `verify` on the downloaded copy. A mismatch stops the run with the partial file left in place.
5. Rename to `weekly-<name>.sql.enc` (never over an existing file) and upload `weekly-<name>.sql.enc.manifest.json`. A backup counts as complete only with both files.
6. Retention, from a fresh listing: keep the two newest complete automated backups, remove older complete pairs and older interrupted `.partial` uploads, by exact file name, to the Drive trash (recoverable for 30 days). It refuses to delete anything if the new backup is not shown complete and among the newest, or if it would delete more than six files.
A failure at any step fails the run (GitHub emails the repository's notification recipients) and never reaches the steps after it. A failure in step 6 leaves the new, verified backup in place together with extra older ones.

**Which files are managed.** Only names of the form `weekly-commonplace-<UTC stamp>-<8 hex>.sql.enc` and their `.manifest.json` are listed for deletion. Everything else in `gdrive:TheCommonplace-Backups`, including backups you made by hand, is never modified or removed. Retention therefore keeps two automated backups plus whatever else you put there. The older local weekly/monthly retention advice above applies to manual backups only.

**Manual recovery.** Download both `weekly-<name>.sql.enc` and its `.manifest.json` from Drive into one folder (Drive → trash holds deleted ones for 30 days), set `BACKUP_PASSPHRASE_FILE` to a file holding the passphrase, and run `node scripts/backup.mjs verify <file>.sql.enc`. Restoring needs the explicit authorisation and empty isolated project described under "Restore"; the workflow never does it. The automated backups are encrypted, so losing `BACKUP_PASSPHRASE` loses them.

**First run.** Run the workflow once by hand and check: the Drive folder shows the new pair, the log shows "Uploaded and verified", and the second run (a week later, or by hand) keeps both. Until a restore drill has been run, these backups are verified intact, not proven restorable.

**Limits.** GitHub disables scheduled workflows after 60 days without repository activity (a failed or skipped schedule is not reported as a failure; check the Actions tab occasionally). The test suite (`tests/backup-ci.test.ts`) drives the upload and retention against a stand-in rclone whose Drive is a local folder, and reads the workflow file; it cannot prove that the Google login, the PostgreSQL 17 client installation or the Supabase connection work from GitHub. Only a real run does.

### Restore (needs explicit authorisation each time)
`BACKUP_RESTORE_URL` (same rules; `BACKUP_RESTORE_PASSWORD_FILE` optional) names an **empty** target project.
```
node scripts/backup.mjs restore <file>.sql.enc --target-ref <ref> --confirm [--accept-auth-schema-difference]
```
Order of checks: arguments; URL, TLS and project reference; the target is not the authoritative project (and the authoritative project is identifiable); the **whole** backup is authenticated and checked (manifest, structure, both dumps ended, every table's rows against the manifest, no session data) — all before any connection to the target; then the target must hold no `private` schema, no object in `public`, no accounts, a PostgreSQL version not older than the backup's, and the same `auth` columns as the source (otherwise refused unless the flag is given). The restore runs in one `psql` transaction with `session_replication_role = replica` (needed so triggers and constraint ordering do not interfere with a data load; it also means constraints are not checked while loading, so only restore backups made by this tool, which are validated first). If the target's role may not set it, the transaction fails and keeps nothing; that is one of the things the drill must establish. `psql` output is never shown: it runs with SQLSTATE-only error verbosity and no context, and only error codes and `psql:`/`pg_dump:` headline lines are printed, because failing rows can contain password hashes and MFA secrets. After a successful transaction, every table count is compared with the manifest.
After a restore: re-create the retention job, apply the Dashboard settings listed above, and run the checks in the drill.

### Restore drill (not yet run)
1. Operator creates a **temporary second Supabase project** (the Free plan allows two active projects), never `TheCommonplace`; Dashboard settings for it as above; a CA certificate and session-pooler URL for it.
2. Take a dump (`dump`, `verify`), then `restore` into the drill project.
3. Check: every count matches (printed by `restore`); anonymous read through the project's API; `PUBLIC_SUPABASE_URL=https://<drillref>.supabase.co PUBLIC_SUPABASE_PUBLISHABLE_KEY=<drill key> node scripts/verify-phase03-postgrest.mjs` (run the script directly, not the npm script, so `.env` is not read); a real administrator sign-in on a local server pointed at the drill project, including the existing authenticator and an AAL2 session; the retention job re-created.
4. Record the date and results, then the operator deletes the drill project.
A PostgreSQL server cannot be started on this Android device (shared memory is refused), so a local target is not an option here; `pg_dump`, `psql` and `pg_restore` 17 are installed.

### What the tests prove and do not prove
`tests/backup-scripts.test.ts` (40 tests) drives both scripts as child processes against stand-in `pg_dump` and `psql` programs. It proves the scripts' own logic: encryption round trips and every kind of tampering with no output, a forged scrypt exponent refused quickly, passphrase rules, snapshot order (one session, both dumps on the same snapshot, rollback last), counts and manifest agreement, multi-line, CRLF and malformed session output, auth-table metadata checks on source, target and manifest, time limits that kill children and publish nothing, conflicting authoritative-project sources, failure of either dump leaving nothing behind, TLS refusals, URL validation (transaction pooler, wrong port, production host with a drill user, unencoded passwords, extra parameters), fail-closed project identification, refusal of test overrides outside test mode, directory and symlink containment, unchanged permissions of existing directories, no overwrite, validation of the whole backup before any database call, target and auth-schema checks, sanitised error output and post-restore count comparison. They do **not** prove that real `pg_dump` output restores into a real Supabase project, that the pooler accepts exported snapshots, that `session_replication_role` is permitted, that the grants and default privileges load cleanly into a fresh project, or that TOTP survives. Only the first dump and the drill can show those.

A restore test must never overwrite the authoritative `TheCommonplace` project. After launch, recovery actions require explicit authorization and a documented maintenance and rollback plan.

## Migration 20261209100110: direct excerpt attribution (applied, operator-reported 8 December 2026)
A passage is attributed only to its own author. Before applying, apply `20261208100110`, and remove from the author spotlight any passage that does not name the spotlight's author (the migration names them and stops otherwise). After applying, run `supabase/tests/direct_attribution.sql`; it ends in a rollback. Rollback of the migration itself means a new forward migration restoring the earlier function bodies and rebuilding the search index.
