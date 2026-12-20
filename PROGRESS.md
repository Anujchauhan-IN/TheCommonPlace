# The Commonplace — Progress

Last updated: 8 December 2026

## Current status
- Phases 00–06 and 08 are complete. Phase 07 was removed from the approved scope. Phase 09 is in progress.
- Authoritative plan: `project-plan.md` (version 3.12).
- Phase 09 is in progress and not complete. Phase 06.4 (excerpt-to-image generation, plan 3.8) is implemented and awaits the operator's Android review. Open checks and launch blockers are in `docs/phase09-verification-report.md`; mandatory items are also listed under the "Deferred to Phase 09" headings and in the Phase 08 section.
- Approved references inspected: `design/homepage-reference.png`, `design/excerpts-reference.png`, `design/authors-reference.png`, `design/books-reference.png`, `design/topic-reference.png`
- Remote database state (operator-reported, 8 December 2026): `20261208100110` and `20261209100110` are applied. Earlier statements in this file about the remote state describe their own dates.
- Nothing has been deployed. The current state is in the last section.

## Phase checklist
- [x] Phase 00 — Foundation
- [x] Phase 01 — Visual system and homepage
- [x] Phase 02 — Public pages
- [x] Phase 03 — Database and authentication
- [x] Phase 04 — Content administration
- [x] Phase 05 — Website administration
- [x] Phase 06 — Search and reader utilities
- Phase 07 — Reader contact: removed from the approved scope
- [x] Phase 08 — Editorial and SEO readiness
- [ ] Phase 09 — Comprehensive verification (in progress; paused before Stage 4)
- [ ] Phase 10 — Production deployment

## Phase 00 summary
- Established the exact-version Astro SSR, Cloudflare Workers, Tailwind CSS v4, React, Zod, strict TypeScript, ESLint, Vitest and Playwright foundation.
- Added environment templates, CI, required directories, Git initialization, Android guidance and persistent instructions in `AGENTS.md`.

## Phase 01 completed work
- Implemented the approved light and dark design tokens, 1100px page width, 720px reading width, responsive gutters/spacing, square borders, visible focus and 44px controls.
- Self-hosted licensed Source Serif 4 and IBM Plex Sans WOFF2 files with upstream licenses and no external font requests.
- Added reusable base layout, header, navigation, theme toggle, section heading, passage text, attribution and icon components.
- Implemented the complete fixture-backed homepage in the approved order: featured passage, longer reading, subject, author spotlight, bookshelf and ten recently added passages.
- Preserved complete passage text and distinct editorial section compositions rather than generic repeated cards.
- Added compact desktop navigation, a narrow-screen menu, search access, explicit persisted theme selection and system-theme default behavior.
- Added responsive layouts for mobile, tablet and desktop, including stacked compositions below 640px and two-column subject/author/bookshelf arrangements at wider sizes.
- Added fixture integrity tests and expanded Playwright coverage for homepage sections, 320px overflow, mobile navigation and theme selection.

## Android development compatibility fix
- Added the exact compatible official `@astrojs/node` 11.1.14 adapter for local Android SSR development.
- Added shared Astro configuration plus `astro.config.local.mjs`; `npm run dev` now uses the Node adapter and never loads the Cloudflare Vite runtime.
- Added `npm run dev:cloudflare` for Cloudflare-specific development on supported hosts.
- Preserved `astro.config.mjs` as the default Cloudflare configuration, so production builds and deployment remain unchanged.
- Kept the shared application configuration and future Supabase boundaries adapter-neutral; both modes use the same Astro routes, environment variables and request/cookie interfaces.

## Focused Phase 01 visual refinement
- Replaced the CSS hamburger construction with consistent SVG menu and close icons inside a fixed 44px control.
- Converted the dropdown to a fully overlaid, theme-aware panel with no header reflow; integrated appearance controls and omitted duplicate desktop primary links.
- Added synchronized `aria-expanded`/labels, outside-click dismissal, Escape dismissal with focus restoration, native keyboard operation and link-close behavior.
- Increased navigation, attribution and section-label legibility while reducing excessive section-label tracking.
- Improved long-read line-height and paragraph spacing without changing the approved type families.
- Increased tablet/desktop gutters while preserving 16px mobile space.
- Reworked author spotlight breakpoints to avoid narrow passage columns, reduced vertical rules, protected author-name spacing and made the mobile author link compact.
- Standardized homepage arrow icon sizing and editorial link alignment.

## Phase 01 usability and hierarchy refinement
- Added reusable `ExcerptContainer`, `ExcerptAction` and `TopicLabel` components so later public pages can inherit clear content boundaries and explicit navigation language.
- Added semantic hierarchy aliases for excerpt surfaces, borders and identity surfaces using only the approved colour tokens in both themes.
- Separated attribution into a medium-weight sans-serif author line and a smaller italic serif work title; removed continuous dot-separated metadata.
- Added compact rectangular topic labels with borders and 44px interactive height.
- Applied bordered solid excerpt containers to featured, subject, author, bookshelf and recent content while retaining the long reading as a natural article composition.
- Reduced the author spotlight name scale, placed identity in a distinct stronger sage area, separated each passage and added an explicit `Explore author` action.
- Added explicit `Open passage`, `Explore book` and `Browse all excerpts` labels so important navigation no longer depends on unexplained arrows.
- Preserved varied editorial compositions rather than converting the homepage into a uniform card grid.

## Interrupted Phase 01 implementation resumed
- Reviewed the existing modified homepage sources against `design/homepage-reference.png` without reopening settled Phase 01 decisions or expanding scope.
- Preserved the interrupted implementation, including the dark editorial masthead, linked passage compositions, stronger section identities, book icon and responsive homepage coverage.
- Confirmed the duplicate menu script include had already been removed and the new reusable `PassageLink` component was present; no additional source correction was clearly required.
- Skipped local Playwright as required because the documented Android environment does not provide a supported browser executable.

## Phase 02 completed work
- Added a typed public fixture interface for authors, books, topics and excerpts with stable slugs, validated relationships and complete passage text.
- Implemented paginated and filterable excerpt, author and book directories plus the topic directory, following the supplied editorial references without adding backend dependencies.
- Implemented direct author, book and topic detail pages containing actual passages, related works and honest empty states.
- Implemented dedicated excerpt reading views with preserved paragraphs, source relationships, available publication/section metadata, topic tags, related passages and useful 404 responses.
- Connected every homepage passage, author, book, topic, navigation and section action to a corresponding public route.
- Added About, editorial policy, privacy, contact, search, saved, suggestion and 404 page structures; later-phase utilities clearly report their unavailable state instead of presenting nonfunctional controls.
- Added reusable breadcrumbs, directory filtering, pagination, empty-state, public-passage and topic-icon components.
- Refined the hamburger panel into labelled Browse and Utilities groups with selective functional icons and fewer dividers; active navigation now follows the current route.
- Added the reference-led opening quotation mark to the featured homepage passage while preserving the approved homepage composition, colours and typography.
- Added public-page responsive styles, dark-mode token reuse, 44px controls, visible focus behavior and no-store dynamic page responses.
- Added fixture integrity tests and Playwright coverage for public routes, mobile overflow, reading metadata and direct 404 status.

## Phase 03 completed work
- Added four ordered Supabase migrations covering extensions/enums, the complete Phase 03 schema, relationships, checks, indexes, publication visibility, RLS/grants and default configuration records.
- Enforced due-publication visibility for published/scheduled excerpts and excluded drafts, future schedules, unpublished and deleted records from anonymous reads and related-record policies.
- Added least-privilege anonymous SELECT grants, private moderation/audit/draft/session tables, explicit enabled administrator membership, JWT AAL2 checks and database-backed 30-minute idle/12-hour absolute admin sessions.
- Added request-scoped Supabase SSR clients using Astro request/cookie boundaries plus a cookie-free anonymous client that works with both the Node Android development adapter and Cloudflare Workers.
- Added protected `/admin`, login, TOTP enrollment/verification and logout routes with same-origin/CSRF checks, private no-store responses and security headers. Public registration remains absent.
- Added a public repository layer that uses anonymous RLS-backed Supabase queries when configured and retains the existing fixture archive only for unconfigured local visual development.
- Added transaction-rolled-back database integrity/RLS assertions with unique test records, migration contract tests, Supabase auth configuration and detailed dashboard/bootstrap/migration instructions.
- Added exact `@supabase/ssr` and `@supabase/supabase-js` dependencies and updated the lockfile.

## Phase 03 administrator login correction
- Traced the login POST through same-origin/CSRF validation, form parsing, request-scoped `createServerClient`, password sign-in, cookie writes and the MFA redirect.
- Confirmed from the Android Node environment that the configured project hostname resolves over IPv4, the Auth health endpoint returns HTTP 200 with the configured publishable key, and a direct `signInWithPassword` request returns the expected structured `invalid_credentials` response for deliberately false credentials.
- Confirmed the full local Astro form route submits to Supabase and receives the same structured Auth response; the previous page collapsed every Auth, API-key and network failure into the single misleading message `Invalid administrator credentials.`
- Added development-only, credential-free diagnostics for configuration, form validation, password sign-in, TOTP enrollment/verification and administrator-session establishment. Diagnostics include only stage, error class, Supabase error code, HTTP status and low-level network code.
- Added strict paired validation for the canonical Supabase project URL and publishable/legacy anon key, and prevented runtime/build environment values from being mixed variable-by-variable.
- Added explicit missing-field handling and a distinct unavailable-service response while retaining generic production credential errors.
- Corrected TOTP code whitespace normalization from the literal `/s/g` match to `/\\s/g`.
- Repaired administrator UI styles that referenced nonexistent custom properties, restoring visible borders, approved light/dark surfaces, solid buttons, 44px targets and responsive control sizing.
- Added wrapping constraints for narrow screens, enlarged text and long manual TOTP setup keys.
- Added focused environment, safe-diagnostic and administrator-login responsive test coverage without adding Phase 04 functionality.

## Phase 03 Auth transport and administrator recovery correction
- Reproduced a synthetic invalid-credentials POST through the same Astro SSR login route and process; it reached `/auth/v1/token` and returned structured `AuthApiError`, HTTP 400, `invalid_credentials`. This rules out form parsing, selected environment values, request-scoped client construction and all token POSTs as general failures.
- Isolated the remaining real-login discrepancy to the valid-credential response path: Supabase Auth's SDK converts both native fetch rejection and response-body/JSON failures into `AuthRetryableFetchError` status 0 and discards the original native cause.
- Added an adapter-neutral custom fetch boundary to every Supabase client. Auth responses are read once and reconstructed before SDK parsing, while safe traces retain only target category, method, transport/response-body phase, HTTP status, duration, exception class and network code. Request bodies, email addresses, passwords, headers, keys, tokens, URLs and response bodies are never logged.
- Removed obsolete request-local runtime environment probing and now uses the validated Astro environment consistently in Android Node development and Cloudflare builds.
- Changed retryable/status-0/5xx password sign-in failures to HTTP 503 with an authentication-service message; only structured credential failures return HTTP 401.
- Added administrator-only native Supabase password recovery at `/admin/recover`, a token-hash callback, existing-TOTP-only verification and a normally authorized password-reset route.
- Recovery uses generic anti-enumeration responses, bounded inputs, CSRF/origin checks, a short-lived HttpOnly token cookie, one safe invalid/expired/used-link state and Supabase Auth's native recovery email rate limits.
- Recovery cannot enroll or remove MFA, alter `admin_users`, create accounts or grant access by itself. `establish_admin_session` still requires enabled membership and AAL2 before password update.
- Password reset requires confirmation and 12–128 characters with lowercase, uppercase, number and symbol; success revokes the current application session and globally signs out Supabase Auth sessions. Existing access JWTs remain bounded by Supabase's configured expiry.
- Revised `project-plan.md` to version 1.2 under explicit user approval, updated local redirect configuration and documented exact Dashboard URL, email-template, SMTP, password-policy, rate-limit and manual recovery requirements.
- No migration, RLS policy, remote database data or production infrastructure was changed, and Phase 04 was not started.

## Phase 03 administrator TOTP enrollment lifecycle correction
- Corrected factor inspection to use `mfa.listFactors().data.all`, because Supabase's type-specific `totp` collection contains only verified factors and omits interrupted unverified enrollment.
- Added a focused server-side enrollment lifecycle that refuses duplicate factor creation, resumes an existing unverified factor, and recovers safely from `mfa_factor_name_conflict` by re-inspecting current factors.
- Added an explicit CSRF- and same-origin-protected Restart enrollment action that removes only factors observed as unverified through the supported `mfa.unenroll()` API, then requests a fresh TOTP enrollment secret.
- Restart is refused whenever a verified factor exists and is restricted to an AAL1 request, so Supabase's AAL2 requirement for verified-factor removal prevents a concurrent verification from becoming a verified-factor deletion.
- Added a short-lived HttpOnly per-page action token to reject sequential form replays after refresh while retaining the friendly-name conflict as the safe concurrency boundary for simultaneous requests.
- Preserved mandatory TOTP verification, AAL2 promotion, enabled administrator membership, database-backed administrator sessions, CSRF/origin checks, private no-store responses and recovery's existing-factor-only restriction.
- Added recoverable states for refresh/browser closure, incorrect codes, changed factors, expired sessions and list/enroll/unenroll/verification transport failures. Enrollment QR codes and secrets remain response-local and are never included in diagnostics or logs.
- Added focused regression coverage for interrupted enrollment, duplicate submissions, enrollment-name conflicts, verified-factor protection, stale-AAL2 restart protection and fresh-secret restart behavior.
- No dependency, migration, Auth-table, remote data or infrastructure change was made, and Phase 04 was not started.

## Phase 03 administrator recovery callback correction
- Recorded the operator's successful manual administrator login, TOTP authentication and Zoho SMTP recovery-email delivery checks.
- Traced the missing Continue recovery action to the short-lived recovery token cookie being set as `SameSite=Strict` during a cross-site email navigation and then immediately redirected to a clean callback URL; the redirected request could arrive without the cookie.
- Changed only the recovery token cookie to `SameSite=Lax`, retaining HttpOnly, a 10-minute lifetime, callback-only path scope and `Secure` on HTTPS while allowing localhost HTTP development.
- Preserved the exact supported email-template contract `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery`, fixed same-origin callback construction and the exact `verifyOtp({ token_hash, type: 'recovery' })` exchange.
- Kept the token hash out of the cleaned URL, cleared the application token cookie before exchange, retained Supabase's one-time token semantics and preserved same-origin/CSRF protection for the exchange POST.
- Preserved existing verified-TOTP-only recovery, enabled administrator membership, AAL2/admin-session establishment, protected reset route, password policy, session revocation and global sign-out.
- Added focused functional coverage for the callback cookie handoff, exact token exchange parameters, localhost/HTTPS cookie behavior, complete callback-to-reset route contracts and token-free failure logging.
- A local Node-adapter HTTP smoke test followed the token-hash callback redirect with a cookie jar, observed `SameSite=Lax`, callback path scope and the rendered Continue recovery action.
- Updated the Phase 03 Supabase instructions to document why the callback cookie must be `SameSite=Lax`. No Dashboard template or redirect change is required when the exact documented template and callback allowlist are already configured.
- No remote database mutation, migration, dependency or working login/TOTP enrollment change was made, and Phase 04 was not started.

## Phase 03 remaining verification preparation
- Recorded the operator's successful manual verification of administrator login, interrupted TOTP enrollment recovery, TOTP verification, subsequent login, Zoho SMTP recovery-email delivery and the complete password-reset flow.
- Inspected the saved database integrity/RLS test and expanded it to cover unique transaction-only fixtures, edition/work integrity, publication constraints, scheduled visibility, related public records, anonymous access, authenticated non-admin access, administrator AAL1 denial, AAL2 session establishment, authorized writes, session touch/revocation and post-revocation denial.
- The test reads the existing enabled administrator membership but does not modify the administrator Auth account, MFA factors, membership, existing sessions or real content. Its random test content and random administrator session are enclosed in one transaction and end in unconditional `rollback`.
- Identified a focused public RLS gap: an enabled homepage selection could expose the UUID of an author, book or topic with no visible excerpt. Added append-only migration `20261129030500_homepage_selection_visibility.sql` and a regression assertion; the operator must review and apply it before running the saved SQL verification.
- Added exact SQL Editor execution steps, success output and post-rollback cleanup expectations to `docs/supabase-phase03.md`.
- No remote SQL was executed, working authentication code was not modified and Phase 04 was not started.

## Phase 03 authenticated editorial helper permission correction
- Recorded that migrations 01–05 were successfully applied and confirmed in `private.schema_migrations`, then the transaction-scoped database test failed during an authorized author update with PostgreSQL `42501: permission denied for function valid_year`.
- Traced the defect to migration 03's blanket revocation of private-function execution. The exact affected SECURITY INVOKER helpers are `private.valid_year(integer)`, used by author/book/edition year CHECK constraints, and `private.http_url(text)`, used by edition/excerpt/submission URL CHECK constraints.
- Reviewed the remaining write-time helpers. `private.set_updated_revision()` is an existing trigger function and does not require an application-role runtime grant; the excerpt generated hash uses PostgreSQL/extension functions rather than a revoked private helper.
- Added append-only migration `20261129030600_authenticated_validation_helpers.sql`, granting only `authenticated` EXECUTE on the two CHECK helpers while explicitly retaining no anonymous or PUBLIC execution. No SECURITY DEFINER function or broad schema-wide grant was introduced.
- Extended the rolled-back database verification to exercise authorized inserts and updates with years and URLs, revision-trigger execution, generated body-hash recalculation, anonymous helper denial and exact authenticated helper privileges.
- Added a test-namespaced administrator session identifier and a read-only zero-row rollback/cleanup verification query.
- Updated the SQL Editor instructions and expected migration/helper-grant results. Migrations 01–05 were not modified, no remote SQL was executed, authentication code was untouched and Phase 04 was not started.

## Phase 03 final acceptance verification
- Recorded the operator's successful authoritative database verification: migration 06 applied, the complete transaction-scoped integrity/RLS test passed and the read-only cleanup query was executed successfully.
- Added the Dashboard-generated authoritative `database.types.ts` file and integrated `Database` into both the request-scoped SSR client and the cookie-free public client. Removed obsolete unsafe-assignment suppressions and corrected exact-optional fixture mapping exposed by the generated types.
- Documented Dashboard generation as the primary Android-compatible method and the official pinned Linux ARM64-musl Supabase CLI command as an optional credential-controlled alternative.
- Added a direct PostgREST verifier that uses only the publishable key and optional short-lived user JWTs, never logs credentials and makes no successful mutations.
- Anonymous PostgREST verification passed against the authoritative project: public read allowed, private membership read denied and an impossible-ID write denied.
- Non-admin, administrator AAL1 and administrator AAL2 PostgREST checks require short-lived operator-provided tokens. No non-admin Auth user exists for this check, and none was created or deleted.
- Added focused tests for the complete generated schema, RPC contracts, both typed clients and the four-state PostgREST verifier. Working authentication flows and applied migrations were not modified, and Phase 04 was not started.

## Android Astro DNS investigation
- Investigated the reported real-login trace `auth-token (transport, EAI_AGAIN, TypeError)` without changing application networking, DNS settings, TLS or migrations.
- Started six fresh Astro Node development processes and submitted one synthetic invalid-credentials Auth request through each. All six resolved the configured Supabase hostname and returned structured HTTP 400 `invalid_credentials`; the status-0 failure did not reproduce.
- Preloaded a temporary process-only `dns.lookup` probe without changing repository files. It confirmed Astro/Undici resolves the expected Supabase hostname through the operating-system resolver with `AI_ADDRCONFIG`/all-address lookup and received a successful result.
- Confirmed the Astro process uses Node 22.23.4 on Linux ARM64 with musl 1.2.5, no proxy variables, no custom CA variables, no `RES_OPTIONS`, no `LOCALDOMAIN` and the same global fetch implementation used by standalone Node.
- The verified failure layer is Android/Acode Alpine's musl `getaddrinfo` path: `EAI_AGAIN` is a temporary resolver failure before HTTP or TLS. There is no evidence of a wrong outbound hostname, stale Astro environment, custom dispatcher, IPv6 selection issue or application-specific DNS configuration.
- The remaining trigger could not be reproduced while Acode Terminal was foregrounded. The observed difference between successful foreground terminal checks and browser-triggered real login is consistent with Android background/battery/network treatment of Acode's long-running proot process, but that trigger requires operator confirmation in Android UI.
- No source correction was applied because the failure was not reproducible and changing DNS behavior, hardcoding addresses or adding authentication retries without evidence would mask the environment fault. Phase 04 was not started.

## Phase 04 approved implementation refinements
- Add administration navigation links only when the corresponding workflow is available.
- Include a distraction-free excerpt writing mode.
- Prevent overlapping autosave requests and ignore out-of-order responses.
- Provide an explicit Publish changes action for edits to existing published excerpts.
- Explain how source-record edits affect already published content.
- Support explicit add, remove and replace operations for bulk topic assignment.
- Support complete editorial export and selected-excerpt export.
- Display effective publication state accurately after scheduled publication times pass.

## Phase 04.1 completed work
- Replaced the protected `/admin` placeholder with a compact mobile-first editorial shell using the approved masthead, typography, colour tokens, square controls and thin rules.
- Added a dedicated private/no-store, noindex `AdminLayout` with skip navigation, responsive mobile menu, desktop sidebar, theme control, public-site access and CSRF-protected sign-out.
- Exposed only the available Dashboard navigation item; later Phase 04 routes are not linked before their workflows exist.
- Added a focused publishing overview using authenticated, typed Supabase count queries with no mutation. Draft, unpublished and recycled records are distinct; future publication is scheduled; due scheduled records are counted as live.
- Added a safe unavailable state instead of displaying false zero counts when a count query fails.
- Added functional administration icons and responsive styles with 44px or larger controls, 320px-safe layouts and no cards, gradients or shadows.
- Added a conditional Administration section to the existing public hamburger menu with a same-tab Editorial desk link. It renders only after the existing authorization path confirms an enabled administrator, AAL2 and an active administrator session.
- Avoided authentication requests for ordinary anonymous visitors by checking for a Supabase Auth session cookie before invoking administrator authorization; stale or forged cookies still cannot expose the link without full authorization.
- Preserved anonymous public repository queries and added `Vary: Cookie` alongside `Cache-Control: no-store` so administrator-specific navigation cannot be served through shared HTML caches.
- Replaced the administration header's ambiguous public-site icon with a visible same-tab View website link and retained a compact responsive appearance control.
- Identified the homepage inconsistency: `src/pages/index.astro` imported `homepage-fixtures.ts` directly, bypassing the configured Supabase repository used by every public directory.
- Added a typed homepage repository that uses anonymous RLS-backed `homepage_sections`, `homepage_selections` and the existing public archive whenever Supabase is configured; fixture compositions remain only for explicitly unconfigured local development and isolated tests.
- Homepage sections now respect enabled database configuration, headings, modes, rotation intervals, item counts, layout variants and eligible selections, with safe latest fallbacks and duplicate avoidance where alternatives exist.
- Homepage rendering now uses only RLS-visible excerpts and related public records, hides sections without eligible content, and therefore reflects publication, unpublication, scheduling and recycling consistently with public directories.
- Added distinct restrained states: a successful empty database returns HTTP 200 without demonstration content, while query failure returns HTTP 503 with `Retry-After` and no fixture substitution.
- Improved public archive attribution so an excerpt without an explicit author override uses its source work's first ordered author, preserving the documented precedence rule.
- Identified the `ResponseSentError` root cause: `BaseLayout.astro` initiated `authorizeAdministrator()` during layout rendering. When `getUser()` encountered an expired access token, Supabase refreshed it and `@supabase/ssr` called the Astro cookie adapter after response streaming had already committed headers.
- Moved all public administrator-navigation authorization into awaited request middleware before `next()`. Required refresh-cookie writes now complete before Astro renders or streams the page.
- Added typed request-scoped `Astro.locals.showAdministration`; `BaseLayout` and `SiteHeader` now consume resolved state and perform no authentication or cookie mutation.
- Preserved enabled membership, AAL2 and active administrator-session checks by continuing to use the existing `authorizeAdministrator()` path for both protected admin routes and eligible public document requests.
- Limited public authorization work to GET/HEAD HTML document requests carrying a Supabase Auth cookie, so anonymous visitors and asset/API requests do not incur unnecessary authentication calls. Anonymous content continues through the cookie-free public Supabase client.
- No migration, seed data, authentication weakening, remote data mutation, dependency, Phase 05 control or Phase 04.2 functionality was introduced.

## Phase 04.2 completed work
- Added protected administration routes for authors, books, editions and topics using the existing administrator shell, MFA/AAL2 authorization and private/no-store responses.
- Added compact mobile-first searchable lists with active/recycled/all filters, name/recent sorting, 20-record pagination, useful empty/error states and available-only source navigation.
- Added creation and editing forms with technical-only validation, Unicode code-point limits, signed historical years, HTTP/HTTPS-only edition URLs and optional source metadata throughout. No copyright, attribution or publication eligibility requirement was added.
- Added ordered multiple-author book relationships with accessible add, remove and move controls; the complete ordered relationship update is submitted transactionally with the book.
- Added authenticated live previews that use escaped text, preserve paragraph structure and do not independently publish records.
- Added dependency summaries and published-content impact notices. Recycling is blocked for referenced sources instead of silently detaching excerpts, editions, topics or work attribution; unreferenced records can be recycled and restored.
- Added optimistic revision tokens and conflict-safe responses. Source creates, edits, relationship replacement, recycle/restore, revision snapshots and administrative audit events are grouped in transactional PostgreSQL RPCs.
- Added a 50-revision retention helper and append-only migration `20261130040100_source_record_management.sql`; RPC execution is restricted to authenticated users and every mutation independently requires the existing enabled administrator, AAL2 and active-session authorization predicate.
- Added safe public author/book/topic slug changes: only publicly used records write redirects, historical redirect targets are collapsed to avoid chains, conflicting redirect targets are rejected and old public detail URLs resolve through validated same-origin HTTP 301 redirects.
- Added one-MiB form request limits, same-origin/CSRF checks, generic mutation errors and no service-role usage or broad anonymous grants.
- Added transaction-scoped manual SQL verification in `supabase/tests/phase04_2.sql` for ordered authors, revision/audit recording, public slug redirects, stale-write rejection and dependency-protected recycling. It requires an existing enabled administrator UUID and always rolls back.
- Completed a focused pre-application migration review against migrations 01–06. Corrected source-recycle dependency checks to include homepage selections and added row locks that serialize book-author/edition writes with source recycling.
- Expanded `supabase/tests/phase04_2.sql` to verify RPC grants plus anonymous, authenticated non-admin, administrator AAL1 and authorized AAL2 behavior; added unique per-run fixtures, valid publication timestamps, stale-write checks and a forced late revision failure proving row, relationship, redirect and audit rollback.
- Corrected the SQL Editor `42P01` test failure: the test-only unqualified temporary table depended on `pg_temp` resolution after role switching. Fixture IDs now use transaction-local `set_config`/`current_setting` values, eliminating temporary-table ownership, namespace and search-path dependence without changing the applied migration.
- The operator applied migration `20261130040100_source_record_management.sql` and regenerated the authoritative `database.types.ts`, which now includes all five Phase 04.2 RPC signatures. No generated type was manually altered, and no remote content, Auth user, MFA factor or administrator session was mutated by the agent.

## Phase 04.2 remaining manual database instructions
1. Do not rerun the already applied migration. Confirm its existing tracking row only if needed with: `select version, description from private.schema_migrations where version = '20261130040100';`.
2. Save the corrected `supabase/tests/phase04_2.sql`, replace `REPLACE_WITH_EXISTING_ADMIN_USER_UUID` with the existing enabled administrator Auth user UUID, and run the complete script as one SQL Editor execution. Expected result: no raised exception and final `ROLLBACK`; no test source records, redirects, revisions, audit events or session remain committed.
3. The corrected rollback script has since passed (operator-confirmed, 1 December 2026). Keep stale-tab conflict, public-impact warning, redirect, dependency-blocked recycle and unreferenced recycle/restore UI checks pending until each is manually observed.

## Phase 04.3 completed work
- Revised `project-plan.md` to version 1.4 under explicit approval, recording compact administration directories in Phase 04.10, equivalent compact public controls and mobile bottom navigation in Phase 05, complete database-backed search/sort/filter/pagination in Phase 06 and mobile/desktop verification in Phase 09. None of those future-phase features was implemented.
- Added protected `/admin/excerpts`, `/admin/excerpts/new` and `/admin/excerpts/[id]` routes with compact search, status filtering, sorting, 20-item pagination, private/no-store responses and available-only administration navigation.
- Added a responsive writing-first editor with a 100,000-code-point body limit, one-MiB request boundary, optional title/source/reference/context/SEO metadata, generated or manually advanced slugs, character count, escaped private preview, distraction-free writing mode and unsaved-navigation warning.
- Added explicit draft saving, normalized duplicate-body warnings that do not block saving, optimistic revision tokens and preservation of submitted values after validation, stale-write, authorization and incompatible-source failures.
- Added searchable author, work, edition and topic selection plus compact inline creation forms. Inline creation reuses the Phase 04.2 source validation/RPC path, saves to the authoritative source tables, automatically selects the new record, preserves all excerpt values, reports errors in the expanded source section, prevents repeated submit activation and does not delete independently saved sources when an excerpt is abandoned.
- Preserved dependent source integrity: editions are checked against the selected work, incompatible selections are visibly retained rather than silently discarded, and database writes reject recycled, missing or mismatched source references.
- Added append-only migration `20261130040300_excerpt_editor.sql` with the `SECURITY INVOKER` `admin_save_excerpt` RPC, independent administrator/AAL2/active-session authorization, row locks, atomic excerpt/topic writes, stale revision rejection, revision snapshots, audit events, narrow authenticated execution and no service-role use.
- Protected existing published and scheduled excerpts from unsafe direct editing until Phase 04.4 working drafts. Automatic saving, publishing/scheduling, revision-history UI, recycling, bulk operations and import/export were not introduced.
- Added a persistent pen-icon Compose action to public and administration headers. Public rendering uses only middleware-resolved full authorization; layouts perform no authentication or token refresh.
- Added rollback-only `supabase/tests/phase04_3.sql` with unique fixtures for Unicode multiline draft creation, topic association, revision/audit records, stale writes, invalid edition references and unauthorized rejection.

## Phase 04.3 focused pre-application review
- Reviewed migration `20261130040300_excerpt_editor.sql` against the applied core schema, authorization/RLS migration, validation-helper grant and Phase 04.2 source-management RPCs. Migration ordering, tracking version, existing trigger behavior, table constraints and helper dependencies are compatible.
- Confirmed the excerpt save RPC is `SECURITY INVOKER`, independently requires enabled administrator membership, AAL2 and an active application session, and grants execution only to `authenticated`; anonymous, non-admin, AAL1 and inactive-session callers are denied.
- Confirmed excerpt, topic replacement, revision snapshot and audit insertion execute in one PostgreSQL statement transaction. Expected-revision checks reject stale edits, and source row `FOR KEY SHARE` locks serialize excerpt writes with source recycling and edition/work changes.
- Corrected normalized duplicate detection to use a narrowly granted database RPC and the exact PostgreSQL normalization/hash expression used by `excerpts.body_hash`, avoiding JavaScript/PostgreSQL Unicode and whitespace normalization differences. No uniqueness restriction was added.
- Expanded `supabase/tests/phase04_3.sql` to validate migration tracking and grants; anonymous, non-admin, AAL1 and inactive-session rejection; full and body-only Unicode creation; successful editing; duplicate counting; draft isolation; stale revisions; recycled and incompatible references; published/scheduled edit protection; and complete row/topic/audit rollback after a forced late revision collision.
- The rollback test uses unique transaction-local settings, the existing enabled administrator UUID, no temporary tables, no Auth-table mutation and an unconditional final `ROLLBACK`, avoiding the Phase 04.2 `pg_temp` permission failure.
- Focused review tests passed: 17 tests across `phase03-migrations`, `phase04-source-records` and `phase04-excerpts`. No remote SQL or resource mutation was performed. The migration is ready for manual application.

## Phase 04.3 usability refinement
- Brought the approved compact administration directory, source redirect and responsive-header requirements forward from Phase 04.10 and revised `project-plan.md` to version 1.5. Added a binding architecture decision gate for a future offline editorial workspace before Phase 04.4; no offline behavior was implemented.
- Reworked the administration masthead so the full brand retains flexible space and Compose/View website become accessible 44px icon actions below 600px. Removed the redundant Editorial workspace and Private page-header labels while preserving authorized navigation and desktop labels.
- Added reusable `AdminDirectoryControls` to Excerpts, Authors, Books, Editions and Topics. Page headings and creation actions now share a compact row; search debounces for 280ms; sorting and state/status filters submit immediately from a collapsed filter panel; active context, result counts, URL parameters, pagination and recycled-record access remain available.
- Reduced directory heading, divider, control and record-row spacing so real records appear earlier in the mobile viewport without reducing touch targets.
- Standalone source creation and editing now redirect to their directory with clear success feedback. Source save/recycle forms and excerpt actions disable submit controls after valid submission to prevent accidental replay; inline source creation remains inside the excerpt editor.
- Replaced separate excerpt source search/select pairs with reusable searchable radio selectors. Topics now use searchable checkboxes with removable selected-topic controls; new excerpts retain an empty topic selection and inline creation forms remain progressively disclosed.
- Reduced the initial writing-area height while retaining vertical resizing, added a top Save draft action, kept the lower action row, disabled sticky mobile actions to avoid keyboard obstruction and preserved distraction-free writing mode.
- Focused usability regression tests passed: 26 tests across 5 Phase 04 files. `npm run check` passed with 0 diagnostics and `npm run lint` passed. No database migration or remote mutation was introduced.

## Phase 04.3 final usability refinement
- Replaced mobile public and administration header Compose controls with a shared authorized-administrator floating Compose action. It uses a 56px forest-green rounded pencil control, a direct excerpt-creation link, safe-area positioning, reserved content clearance and `--compose-fab-bottom-offset` for the future Phase 05 bottom navigation. It is absent from excerpt composition/editing and authentication screens, while labelled desktop header actions remain unchanged.
- Restored natural public wordmark sizing and administration masthead spacing now that mobile Compose no longer consumes header width. Authorization still comes only from existing middleware/layout state; no authentication request was added.
- Added dedicated Drafts navigation to desktop and mobile administration menus. Dashboard publishing counters are fully clickable and link to effective-state excerpt filters; the excerpt directory now applies the same due/live, future-scheduled and recycled rules used by dashboard counts.
- Added a compact Recent drafts dashboard section using the existing excerpt table, limited to the five most recently edited active drafts with direct editor links and a View all drafts action. No drafts table, publication action or scheduling control was introduced.
- Draft saving continues to return to the editor and now includes clear Drafts links at the top and bottom of the editor.
- Successful source recycling now redirects to the corresponding active directory with feedback instead of leaving an immediate Restore action on the edit page. Existing recycled filters and restoration remain available pending the Phase 04.7 centralized bin.
- Revised `project-plan.md` to version 1.6 with Phase 04.5 publication actions, Phase 04.7 five-type centralized recycling-bin behavior and the three-location authoritative Phase 05 homepage-placement workflow.
- Restored placeholders in both tracked database verification scripts. Prepared ignored ready-to-run copies at `.verification/phase04_2-ready.sql` and `.verification/phase04_3-ready.sql`; these contain the operator-specific administrator value and must remain untracked. Removed the redundant generated-type copy after confirming it was byte-identical, and retained `database.types.ts` as the authoritative generated artifact with both Phase 04.3 RPC signatures.
- Focused final regression verification passed: 29 tests across 5 Phase 04 files. The subsequent floating-Compose refinement passed 23 focused tests across 4 files, `npm run check` with 0 diagnostics and `npm run lint`. No migration, database, authentication account or remote resource was mutated.

## Phase 04.3 interrupted refinement completion (1 December 2026)
- Took over from an interrupted Codex session. Inspected all uncommitted changes against the nine interrupted requirements, kept correct work and completed only defective or unfinished items. No migration, applied migration or remote resource was modified.
- Already correct and preserved: collapsed-by-default directory filter panels (no `open` state, including with active filters); the Drafts directory heading; author/book public empty states distinct from unsuccessful searches; read-only details for authors, books, editions, topics and excerpts with explicit Edit or Continue editing actions, and form routes moved to `/edit`.
- Fixed menu enhancement: `public/scripts/menu.js` is loaded synchronously in `<head>` but had lost its DOM-ready wrapper, so neither the public nor the administration hamburger was enhanced. It now waits for the DOM and closes both menus on backdrop or outside taps, Escape (restoring focus) and link or sign-out selection.
- Fixed the nonfunctional Add author button. Root cause: Astro inlined small component scripts (`SourceRecordForm`, `AdminDirectoryControls`, `AdminRecordDetails`) as inline module scripts, which the `script-src self` CSP blocks. This also disabled debounced directory search, immediate filter submission, duplicate-submit protection, the live source preview and recycle confirmation. `astro.config.shared.mjs` now sets `vite.build.assetsInlineLimit: 0` so every script is emitted as a same-origin `/_astro` file; the CSP was not relaxed. The build output confirms no inlined scripts remain.
- Removed duplicate Compose actions: the Compose item in the public hamburger and the Compose header action in the excerpts directory. Each viewport now has one Compose action (labelled header action on desktop, floating action on mobile). The floating action is hidden on every `/new` and `/edit` form route, including trailing-slash variants.
- Untitled public excerpts no longer show a visible heading derived from the first sentence of the passage above the same passage. The page uses a screen-reader-only heading and title derived from the real author name, and a neutral `Passage` breadcrumb. No text is invented or truncated.
- Public excerpt and topic directories now show an explicit empty-archive state instead of a blank list.
- Verified public source visibility: the public repository uses the publishable key without a session, and RLS exposes authors, books, editions, topics and their relations only through visible published excerpts. Sources without an eligible published excerpt are correctly hidden; no RLS or publication rule was changed.
- Added `tests/phase04-interrupted-refinements.test.ts` and corrected test paths for the relocated edit routes.

## Phase 04.3 Android manual-verification corrections (1 December 2026)
Operator Android browser verification found five remaining defects. All are corrected; no database, migration, CSP or later-phase feature was changed.
- **Mobile source creation actions.** Cause: the shared rule `.admin-header-action{display:none}` below 600px in `phase04-source-records.css` hid New author/book/edition/topic beside every directory heading. Removed. The action stays labelled down to 360px and becomes a 44px icon button below 360px, keeping its text as the accessible name. The floating Compose action remains excerpt-only.
- **Directory filter panels.** They were already collapsed initially but never closed except through their own toggle. `AdminDirectoryControls` now closes the panel on an outside tap or Escape (focus returns to the toggle); the toggle still opens and closes it, and taps on controls inside the panel are ignored. Automatic sorting/filtering and URL state are unchanged.
- **Add author.** The previous CSP/inlining fix was genuine for production builds but irrelevant to `npm run dev`, which never inlines scripts. Investigation in headless Chromium 136, under the exact middleware CSP, through both dev-server module delivery and the production `/_astro` bundle, with the real `AdminLayout`, the real `/admin/books/new` route output and realistic UUIDs, showed event initialisation, selector values, ordered form serialisation and server parsing all working. The reported Android failure could not be reproduced without an authenticated session and real data. Two concrete defects were found and corrected:
  1. The script kept Add author disabled until a selection-change event, with no visual or text cue, so tapping it first did nothing. It is now always enabled while authors exist and announces "Select an author before choosing Add author."
  2. Every author control was a `type="button"` that depended entirely on one client module. Any delivery, timing or execution failure left Add, reorder and remove inert. They are now `formnovalidate` submit buttons (`author_action` = `add`, `up:<id>`, `down:<id>` or `remove:<id>`, with the select named `author_to_add`). After CSRF and same-origin checks, the new and edit routes apply them through `applyAuthorFormAction` without saving; unknown, malformed, duplicate and empty selections are rejected with feedback. With JavaScript, the same buttons update the list instantly and never submit. A visually hidden default Save button comes first in the form, so Enter in a text field still saves.
- **Administration navigation icons.** Books and Topics previously used identical open-book paths, and Drafts and Editions shared the bookmark. Added `drafts`, `quote`, `people`, `library` and `tags` icons to the existing `Icon` component. Mapping: Dashboard grid, Drafts document with pencil, Excerpts quotation marks, Authors people, Books open book, Editions library, Topics tags. No trash or homepage-layout icon is used.
- **Administration empty states.** Source directories now distinguish "No {records} yet" (with New action), "No recycled {records}" (with a link to active records) and "No matching {records}" (with Clear search and New action). The excerpt directory distinguishes "No excerpts yet" and "No drafts" (each with Compose excerpt), state-specific empty filters (with View all excerpts) and unsuccessful searches (with Clear search).
- Added `tests/phase04-3-android-corrections.test.ts`, including a no-JavaScript Add author submission body captured from Chromium and replayed through the server fallback.

## Pre-Phase 04.4 approved changes (1 December 2026)
- Books: removed the work-type selectors; new records are saved as `book`, updates keep the stored type, and no existing row or relationship is rewritten. Legacy types appear only in administration details; the public book page no longer shows a type. The form leads with title, authors, publication year and description, with original title and date label collapsed.
- Authors: searchable selector (shared `SearchableSourceSelector`, now self-enhancing) and inline creation (shared `InlineAuthorFields`) that saves the author, associates it and preserves the book form.
- Excerpts: optional classification (NULL = Not specified), source title and source date label in the editor and administration details. Public display of these fields was not part of the approved proposal and is not implemented.
- Append-only migration `20261201040310_excerpt_classification_attribution.sql` adds the enum, three columns and `admin_save_excerpt_v2`; the earlier function remains. `database.types.ts` was initially edited by hand to match and was since replaced by the Dashboard-generated file and verified.
- Fixed a defect where submit handlers disabled the submitter synchronously, dropping its name and value; inline source creation in the excerpt editor therefore submitted as an ordinary draft save. The browser harness reproduces the failure with the old code.
- Added the reusable Chromium harness in `harness/` (`npm run test:browser`). `REPORT.md` is Git-ignored. Replaced a real administrator UUID in `supabase/tests/phase04_3.sql` and one unit test with placeholders.
- Verification: `check` (0 diagnostics), `npm test` (95 tests across 20 files), `npm run build`, 7 browser-harness tests and `git diff --check` passed. `lint` passed after a harness-only ESLint override for `.astro` component imports. All migrations plus the three rollback scripts also passed on a throwaway local PGlite database with stubbed Supabase auth roles.
- Remote verification: migration `20261201040310` is applied and `.verification/phase04_3b-ready.sql` executed successfully (operator-confirmed, 1 December 2026).
- Pending: verify the forms on the Android device.

## Phase 04.3 Android selector and empty-state corrections (1 December 2026)
- Administration directory empty states no longer repeat a creation action: source directories rely on the heading action, and the excerpt directory on the header or floating Compose action. Clear search and view-all links remain.
- The shared source selector is now one collapsed combobox control: one panel open at a time; closes on outside tap, Escape, Tab away and single selection; compact result rows with hidden native inputs; a clear button replaces the listed empty record; arrow keys move without selecting and Enter or Space selects. Without JavaScript the native disclosure, inputs and a Clear selection row remain usable.
- Administration "work" labels and messages, including "Book or work", now say "Book". Public page wording and database or internal names are unchanged.
- No migration, remote change, CSP change or Phase 04.4 work.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (95 tests), 10 browser-harness tests (including the build) and `git diff --check` passed. Android device re-verification is pending.

## Phase 04.3 source selector polish (1 December 2026)
- Single 2px focus ring using the existing focus colour; chevron on selectors.
- Results are an anchored overlay (240px maximum, internal scrolling) that flips above the control when the visible viewport, including keyboard and header, is too small.
- Selecting, clearing and removing no longer move focus, scroll the page or shift fields (topic chips still add their own height). The second-tap keyboard behaviour recorded here was later replaced by the chevron button correction.
- Because the overlay covers the inline-create link, an "Add new" action appears in the panel while searching in the excerpt editor.
- 140ms opening fade, disabled for reduced motion. Without JavaScript the native in-flow fallback remains.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (95 tests) and 15 browser-harness tests passed. Keyboard behaviour was emulated; on-device Android verification is pending.

## Phase 04.3 shared form focus styling (1 December 2026)
- One shared rule in `global.css` gives inputs, textareas, native selects, search fields and the selector disclosure a 2px inset border in the theme focus colour, with no layout change. Buttons, links, checkboxes and radios keep the offset ring.
- Verification: `check` (0 diagnostics), `lint`, 18 browser-harness tests (including both themes) and `git diff --check` passed. Android verification is pending.

## Phase 04.3 selector chevron correction (1 December 2026)
- The chevron is a separate 44px button that opens or closes the results without focusing the text input. Tapping the text input opens results and enables typing immediately; the second-tap behaviour and its placeholder were removed.
- Placeholders are "Search author", "Search book", "Search edition" and "Search topics". Clearing neither opens the panel nor focuses the input.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (95 tests), 23 browser-harness tests and `git diff --check` passed. The on-screen keyboard is inferred from focus in emulation; Android verification is pending.

## Phase 04.3 pending manual database and UI verification
1. Migration `20261130040300` is operator-confirmed as applied; do not reapply it.
2. Completed: the Phase 04.2, 04.3 and 04.3b rollback scripts executed successfully on the authoritative project (operator-confirmed, 1 December 2026).
3. Manually verify authenticated 320/360/390/430px and desktop masthead spacing, natural one-line branding, mobile floating Compose safe-area placement/content clearance, absence on editor/authentication screens, desktop Compose preservation, compact dashboard counts, Drafts navigation/recent drafts, effective-state links, recycling redirects, directory filters, searchable selectors, topic removal, mobile keyboard behavior, writing mode, both themes and authorized/anonymous Compose visibility. The bundled Playwright Chromium is a glibc build that cannot run on this Alpine/musl host, but the system `/usr/bin/chromium` (136) runs headless and was used for component-level checks; the authenticated `e2e` suite remains unrun because it needs an authenticated AAL2 administrator session.
4. On the Android device, against real authenticated data and both `npm run dev` and a production build: confirm Add author adds, reorders and removes book authors and that the saved book keeps that order; with an author selected, Add author works on the first tap; New author/book/edition/topic is visible beside each mobile directory heading; filter panels close on an outside tap, Escape and the toggle but not while their selects are used; the seven navigation icons are distinct; empty and unsuccessful-search directory states are correct; public and administration menus close on outside tap, Escape and link selection; directory search/filters submit automatically; record details show Edit or Continue editing; and the browser console reports no CSP violations.
5. Agree the offline editorial architecture before Phase 04.4, covering local drafts and sources, downloadable readings, synchronization, conflicts and backup/recovery; implementation remains deferred.

## Verification results
- Dashboard-generated `database.types.ts` (1 December 2026) replaced the hand-edited version and is compatible with the implemented schema and RPCs: the three excerpt columns, `excerpt_classification` values and all 18 `admin_save_excerpt_v2` arguments match. The generator types nullable RPC arguments as non-null; the application passes `NULL` through its untyped RPC boundary, which the function accepts. `npm run check` passed with 0 errors, warnings or hints; no correction was needed. Tests and builds were not repeated.
- Remote database verification passed: the operator executed the Phase 04.2, 04.3 and 04.3b rollback scripts successfully on 1 December 2026. This supersedes earlier entries recording them as pending or unverified.
- Android-correction automated verification: focused Phase 04 tests passed, 40 tests across 6 files. Full `npm test` passed, 86 tests across 19 files. `npm run check` reported 0 errors, warnings or hints. `npm run lint` passed. `npm run build` passed with the Cloudflare adapter and no inlined scripts. `git diff --check`, including untracked files, passed.
- Android-correction browser verification (component level, not the authenticated application): headless Chromium 136 at a 360px touch viewport, under the exact middleware CSP, using real component and layout output with production and dev-server script delivery. Add author (including the first tap without a selection), reorder, remove, ordered save serialisation, no-JavaScript Add and Remove submissions, Enter-to-save and all filter-panel open/close/auto-submit behaviours passed with no page errors or CSP violations. Screenshots confirmed the mobile creation action at 320px and 390px and distinct navigation icons. Authenticated end-to-end flows and the operator's Android device were not exercised.
- Phase 04.3 interrupted-refinement focused tests passed: 31 tests across 5 Phase 04 files. Full `npm test` passed: 77 tests across 18 files. `npm run check` passed with 0 errors, warnings or hints. `npm run lint` passed. `npm run build` passed with the Cloudflare adapter and emitted every component script as a same-origin file. `git diff --check`, including untracked files, passed after removing one trailing space. Playwright and manual browser checks were not run on the Android host.
- Phase 04.3 focused verification passed: 17 tests across 3 files covering body-only and optional metadata saves, Unicode multiline preservation, inline author creation with editor-state preservation, stale/unauthorized/incompatible failures, duplicate/preview/writing-mode contracts, atomic migration security and Compose authorization.
- Phase 04.3 `npm run check` passed with 0 errors, warnings or hints.
- Phase 04.3 `npm run lint` passed.
- Phase 04.3 `npm test` passed, 63 tests across 16 files. The first full run exposed one obsolete Phase 04.1 navigation expectation; it was updated for the now-available excerpt route and the complete rerun passed.
- Phase 04.3 `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Phase 04.3 `git diff --check` passed before the final progress update; no remote migration, content or authentication data was changed.
- Phase 04.2 pre-application focused verification passed: 9 tests across 2 files, covering compatibility with the six previously applied migrations, source defaults, optional metadata, generated slugs, ordered-author duplicate rejection, RPC authorization contracts, concurrency locks, rollback-only database verification and migration tracking.
- Operator application of migration `20261130040100` and Dashboard regeneration of `database.types.ts` are confirmed; generated types include `admin_save_author`, `admin_save_book`, `admin_save_edition`, `admin_save_topic` and `admin_set_source_recycled`. The first transaction-scoped SQL test passed its migration-row, grant, anonymous, non-admin and AAL1 denial stages before failing on the test-only `phase04_sources` temporary relation; the transaction aborted and did not permanently retain its administrator session or fixtures.
- The temporary-table defect was corrected by storing fixture IDs in transaction-local settings. Direct static checks confirmed no temporary table/reference, preserved authorization and rollback assertions, no embedded administrator UUID, no Auth-table mutation and a final `ROLLBACK`; the corrected SQL Editor rerun remains unverified.
- Manual Phase 04.2 UI testing confirmed that duplicate author names are allowed and produce legitimate collision suffixes such as `george-orwell-2`. It also confirmed that supplied administration screenshots used Chrome desktop mode, so the visible desktop sidebar is not evidence of a mobile defect.
- Manual testing identified post-submit navigation, feedback, duplicate-submission, listing context, filter-label, icon, field-label, slug-control, preview, revision-display and recycling-bin discoverability refinements. These are approved for Phases 04.6, 04.7 and 04.10 rather than immediate Phase 04.2 code changes.
- Phase 04.2 `npm run check` passed with 0 errors, warnings or hints.
- Phase 04.2 `npm run lint` passed.
- Phase 04.2 `npm test` passed, 54 tests across 15 files.
- Phase 04.2 `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Phase 04.2 `git diff --check` passed.
- Android Node-adapter smoke verification returned HTTP 303 from anonymous `/admin/authors` to `/admin/login`, HTTP 200 for `/authors`, HTTP 404 for an unknown author and no authentication response-lifecycle exception.
- Authenticated visual/end-to-end source mutation verification remains partly manual because the Android host has no supported Playwright browser executable; only the explicitly recorded manual observations are confirmed.
- Authentication response-lifecycle focused tests passed: 8 tests across 2 files, covering anonymous bypass, expired-token refresh ordering, refresh with denied AAL2 navigation, authenticated public navigation state and layout-only locals consumption.
- Authentication lifecycle `npm run check` passed with 0 errors, warnings or hints.
- Authentication lifecycle `npm run lint` passed.
- Authentication lifecycle `npm test` passed, 50 tests across 14 files.
- Authentication lifecycle `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Android Node-adapter lifecycle smoke verification sent three public homepage requests with a synthetic expired session and invalid refresh token. All returned HTTP 200, refresh handling completed before rendering, and logs contained no `ResponseSentError` or late-cookie exception.
- Cloudflare compatibility was verified through the successful production adapter type check and build; Cloudflare local runtime execution remains a supported-host check under the existing Android constraints.
- Homepage content-source focused tests passed: 6 tests across 2 files, covering empty database handling, eligible-content-only selection, invalid-selection fallback, section omission and fixture isolation.
- Homepage consistency `npm run check` passed with 0 errors, warnings or hints.
- Homepage consistency `npm run lint` passed.
- Homepage consistency `npm test` passed, 46 tests across 13 files.
- Homepage consistency `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Configured Android Node-adapter smoke verification queried the authoritative empty project, returned HTTP 200, rendered the restrained empty state and contained none of the previous demonstration passage or author text.
- Phase 04.1 navigation refinement focused tests passed: 8 tests across 2 files, covering session-cookie gating, full authorization wiring, anonymous omission, cache separation, same-tab navigation, effective publication counts and responsive shell contracts.
- Phase 04.1 navigation refinement `npm run check` passed with 0 errors, warnings or hints.
- Phase 04.1 navigation refinement `npm run lint` passed.
- Phase 04.1 navigation refinement `npm test` passed, 42 tests across 12 files.
- Phase 04.1 navigation refinement `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Android Node-adapter smoke checks confirmed anonymous `/` and `/excerpts` responses contain no rendered Administration section or Editorial desk link and return `Cache-Control: no-store` with `Vary: Cookie`.
- Authenticated navigation rendering remains for manual visual review because no administrator browser session was automated on the Android host.
- Phase 04.1 focused tests passed: 4 tests covering effective publication counts, query-failure handling, available-only navigation, CSRF sign-out, noindex and responsive control contracts.
- Phase 04.1 `npm run check` passed with 0 errors, warnings or hints.
- Phase 04.1 `npm run lint` passed.
- Phase 04.1 `npm test` passed, 38 tests across 11 files.
- Phase 04.1 `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Phase 04.1 Android Node-adapter smoke check started successfully; `/` returned HTTP 200 and unauthenticated `/admin` returned HTTP 303 to `/admin/login`.
- Authenticated visual browser verification remains for review because the Android host has no supported Playwright browser executable and no administrator session was automated.
- Phase 03 final acceptance: operator reported migration 06 applied, the complete database integrity/RLS test passed against the authoritative project, and the cleanup query completed successfully.
- Phase 03 final acceptance: authoritative Dashboard-generated database types passed strict integration checks for all 21 public tables, three administrator-session RPCs and both Supabase clients.
- Phase 03 final acceptance: `npm run check` passed with 0 errors, warnings or hints.
- Phase 03 final acceptance: `npm run lint` passed.
- Phase 03 final acceptance: `npm test` passed, 34 tests across 10 files.
- Phase 03 final acceptance: `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Phase 03 final acceptance: anonymous PostgREST checks passed; non-admin/AAL1/AAL2 HTTP checks were skipped because short-lived tokens were not supplied.
- Phase 03 validation-helper correction: isolated gate using the current open `supabase/tests/phase03.sql` buffer passed `npm run check` with 0 errors/warnings/hints, `npm run lint`, `npm test` with 28 tests across 8 files, and `npm run build` with the Cloudflare adapter.
- Phase 03 validation-helper correction: focused migration coverage passed 4 tests, including exact narrow grants and authorized year/URL/revision/generated-column write assertions.
- The first focused test attempt in the main workspace read the editor's previously saved SQL rather than its current unsaved buffer and failed the new buffer-content assertion; no application or migration test failed in the isolated current-buffer gate.
- Migration 06 and the corrected SQL verification were not executed remotely by the agent; the operator subsequently completed both successfully.
- Phase 03 remaining verification preparation: focused migration/test safety coverage passed, 4 tests.
- Phase 03 remaining verification preparation: `npm run check` passed with 0 errors, warnings or hints.
- Phase 03 remaining verification preparation: `npm run lint` passed.
- Phase 03 remaining verification preparation: `npm test` passed, 28 tests across 8 files.
- Phase 03 remaining verification preparation: `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- The remote migration and rolled-back SQL Editor test were not run by the agent.
- Resume verification: `npm run check` passed with 0 errors, warnings or hints.
- Resume verification: `npm run lint` passed.
- Resume verification: `npm test` passed, 4 tests across 2 files.
- Resume verification: `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- `npm run dev -- --host 127.0.0.1 --port 4321`: started successfully on Android using `@astrojs/node`; `/` and `HEAD /` returned HTTP 200, with topic labels and explicit author/book actions present in rendered HTML.
- `npm run check`: passed with 0 errors, warnings or hints.
- `npm run lint`: passed.
- `npm test`: passed, 4 tests across 2 files.
- `npm run build`: passed and explicitly reported `adapter: @astrojs/cloudflare`.
- Default token contrast calculations passed AA: light text ratios 6.39–13.51:1; dark text ratios 8.71–12.74:1; action colours 7.39:1 light and 10.09:1 dark.
- Source scan found no gradients, shadows, background images, new colour values or external Google Font calls.
- Playwright coverage includes the hierarchy containers, topic treatment, explicit author/book actions, menu state, fixed header dimensions, Escape/outside-click dismissal, 320px overflow, theme selection and desktop duplicate-link behavior. It remains unrun locally because the Android host has no Playwright Chromium executable (`ENOENT`); Linux CI remains configured to install Chromium and run it.
- Phase 02 final `npm run check` passed with 0 errors, warnings or hints after correcting two diagnostics found by earlier gate attempts.
- Phase 02 final `npm run lint` passed.
- Phase 02 final `npm test` passed, 6 tests across 3 files.
- Phase 02 final `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Phase 03 final `npm run check` passed with 0 errors, warnings or hints.
- Phase 03 final `npm run lint` passed after correcting the single remaining typed RPC diagnostic.
- Phase 03 final `npm test` passed, 9 tests across 4 files.
- Phase 03 final `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- The first Phase 03 gate attempt exposed cookie-adapter typing and a malformed test string; the corrected gate passed check/test/build, then the focused lint rerun passed. No result is reported as passing before its successful run.
- Single-project infrastructure revision: `npx vitest run tests/phase03-migrations.test.ts` passed, 3 tests; unaffected application checks were not repeated.
- Migration 03 correction verification: PostgreSQL parser accepted all 63 migration-03 statements and all 7 migration-04 statements; focused migration tests passed, 3 tests.
- Android Node-adapter smoke verification returned HTTP 200 for the homepage, directories, representative excerpt/author/book/topic details, informational pages and later-phase utility placeholders; an unknown author returned HTTP 404.
- Smoke verification confirmed `Cache-Control: no-store` on dynamic public HTML.
- Local Playwright was skipped because the documented Android host still has no supported Playwright browser executable.
- Administrator login correction: `npm run check` passed with 0 errors, warnings or hints.
- Administrator login correction: `npm run lint` passed.
- Administrator login correction: `npm test` passed, 12 tests across 5 files.
- Administrator login correction: `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Android Auth connectivity diagnostic passed: DNS resolved over IPv4; `/auth/v1/health` returned HTTP 200 with the configured publishable key.
- Direct Android `signInWithPassword` diagnostic reached Supabase Auth and returned `AuthApiError`, HTTP 400, code `invalid_credentials` for deliberate false credentials.
- Local Astro login-form smoke test returned HTTP 401 with development stage `password-sign-in` and code `invalid_credentials`; server output contained the safe diagnostic and did not contain the submitted email.
- Focused Playwright administrator-login coverage was attempted but could not launch because the Android host lacks the expected Chromium executable (`ENOENT`).
- Auth transport/recovery correction: `npm run check` passed with 0 errors, warnings or hints.
- Auth transport/recovery correction: `npm run lint` passed.
- Auth transport/recovery correction: `npm test` passed, 18 tests across 7 files.
- Auth transport/recovery correction: `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Synthetic Astro password POST returned HTTP 401 with structured `invalid_credentials` and safe fetch trace `auth-token (response, HTTP 400)`; submitted credentials were absent from server logs.
- Recovery route smoke checks confirmed the request page, HTTP 200 generic response for invalid email syntax without an outbound Auth request, and the shared invalid/expired/used callback state.
- Focused login/recovery Playwright coverage was attempted; all three tests were unrun because Chromium could not launch on Android (`ENOENT`).
- TOTP enrollment lifecycle correction: `npm run check` passed with 0 errors, warnings or hints.
- TOTP enrollment lifecycle correction: `npm run lint` passed.
- TOTP enrollment lifecycle correction: `npm test` passed, 24 tests across 8 files, including 6 focused enrollment lifecycle regressions.
- TOTP enrollment lifecycle correction: `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Real Supabase enrollment/restart was not automated because Auth-user lifecycle and MFA-reset tests are prohibited against the shared project; the administrator must manually confirm the corrected flow.
- Recovery callback correction: `npm run check` passed with 0 errors, warnings or hints.
- Recovery callback correction: `npm run lint` passed.
- Recovery callback correction: `npm test` passed, 27 tests across 8 files, including 6 focused administrator recovery tests.
- Recovery callback correction: `npm run build` passed using the `@astrojs/cloudflare` production adapter.
- Recovery callback HTTP smoke test passed on the Android Node adapter: the token-hash URL returned a 303 cleanup redirect, set the callback-scoped HttpOnly `SameSite=Lax` cookie, and rendered Continue recovery after following the redirect.
- The real recovery token was not exchanged and the administrator password was not changed by the agent; full recovery remains a manual operator check.

## Single Supabase project infrastructure revision
- Adopted one authoritative Supabase project named `TheCommonplace` for both development and production; separate development, staging and production database projects are explicitly prohibited.
- Revised `project-plan.md` to version 1.1 under explicit user approval for the single-project decision, then to version 1.2 under explicit user approval for administrator-only native Supabase password recovery.
- Added private, atomic migration tracking to all four existing migrations. Applied migration files remain append-only; future schema changes require new ordered migrations, backup review and safe forward-fix planning.
- Revised the database test to use transaction-scoped unique slugs and unconditional rollback when run as one SQL Editor execution.
- Documented tests that are unsafe on the shared project: destructive restores, Auth-user lifecycle automation, MFA resets, retention cleanup, real-content destructive operations and committed concurrency/load fixtures.
- Documented pre-launch test-record inspection/removal, managed and operator backups, isolated restore verification and safe post-launch schema-change procedures.
- No migration or remote data mutation was performed.

## Migration 02 generated-column correction
- Identified the sole generated column expression in the migrations: `public.excerpts.body_hash` used `convert_to(...)`, whose PostgreSQL volatility is not immutable and is therefore rejected for a stored generated column.
- Replaced `digest(convert_to(normalized_body, 'UTF8'), 'sha256')` with the immutable text overload `extensions.digest(normalized_body, 'sha256')`, retaining normalization, hexadecimal SHA-256 output and `excerpts_body_hash_idx`.
- Scanned the remaining migrations: there are no other generated columns or function-based expression indexes; the remaining indexes are column, composite or immutable partial-predicate indexes.
- Preserved migration `20261129030100` unchanged because it is already applied.
- Documented a read-only catalog query that must return no core-schema tables and no `20261129030200` tracking row before retrying. Migration 02 is wrapped in `begin`/`commit`, so PostgreSQL rolls back its DDL and tracking insert on failure.
- Migration 02 was subsequently saved and applied successfully by the operator.

## Migration 03 authorization correction
- Renamed the reserved composite-function parameter `row` to `excerpt_row` and changed every field reference to explicit `(excerpt_row).field` syntax.
- Added the minimum private-schema usage/function execution grants required for anonymous publication policies and authenticated administrator policies after the migration-wide private-function revocation. RLS predicates and MFA/session authorization requirements remain unchanged.
- Thoroughly inspected migration 03 function declarations, signatures, policy dependencies, grants and the dynamic policy block. Inspected migration 04 conflict targets, enum/default dependencies and seed values; no migration 04 correction was required.
- Installed PostgreSQL 17 locally and attempted two isolated cluster initializations. Android's kernel rejected PostgreSQL shared-memory allocation during `initdb` (`shmget: No space left on device`), including an mmap/low-memory configuration, so engine execution could not proceed.
- Parsed the saved migrations with PostgreSQL's extracted parser (`libpg_query`): migration 03 parsed as 63 statements and migration 04 as 7 statements.
- Documented a read-only recovery query that checks for migration 03 functions, policies, enabled RLS state, private-schema grants and its tracking row; it must return zero rows before retrying.
- No remote SQL was executed by the agent, and migrations 01 and 02 were not modified.

## Decisions
- The approved Phase 04 plan includes available-only administration navigation, distraction-free writing, serialized autosave with stale-response protection, explicit Publish changes, published-impact notices for source edits, add/remove/replace bulk topic operations, complete and selected-excerpt exports, and effective due-schedule state display.
- Phase 04.3 must add a persistent authorized-administrator Compose action to public content headers and administration headers, open the excerpt editor directly, consume middleware-resolved authorization only, and support state-preserving inline source creation with automatic selection of the new record. It was intentionally not implemented in Phase 04.2.
- Phase 04.6 owns the dedicated revision-history interface and removal of prominent raw revision numbers from routine lists/forms while preserving optimistic concurrency, audits, comparison and safe restoration.
- Phase 04.7 owns the centralized searchable recycling bin for excerpts and all source types, including restoration, deletion dates, dependency-safe permanent deletion and explicit confirmation.
- Phase 04.10 owns standalone source submission redirects/feedback, duplicate-submit prevention, directory return after recycle/restore, richer listing context, dashboard/navigation clarity, responsive filter corrections, distinct icons, simplified field labels, advanced manual slug controls, narrow-screen previews and logical administration navigation groups.
- Duplicate author names remain valid editorial data. Collision suffixes are expected slug behavior and must not be replaced with a unique-name restriction.
- Phase 05 adds mobile public bottom navigation for Home, Excerpts, Authors, Books and Topics while preserving desktop navigation, secondary hamburger destinations, header utilities and strict separation from administration navigation.
- Token-dependent non-admin, administrator AAL1 and administrator AAL2 PostgREST checks are explicitly deferred to Phase 09 as mandatory pre-launch verification. The existing transaction-scoped SQL role/JWT checks do not replace this required HTTP-path evidence, and no Auth user will be created solely for the check without explicit authorization.
- `project-plan.md` version 1.3 incorporates the explicitly approved Phase 04.3, 04.6, 04.7, 04.10, Phase 05 mobile-navigation and Phase 09 regression refinements without changing the approved development sequence. Schema, RLS, enabled-membership and MFA/AAL2 requirements remain unchanged.
- Phase 01 and Phase 02 representative fixtures remain available only as an unconfigured local visual-development fallback; configured environments use the anonymous Supabase repository and RLS. Phase 03 adds authentication infrastructure only, not Phase 04 editorial CRUD.
- Search, bookmarks and suggestions have honest page structures only; their functional controls remain assigned to Phases 06 and 07.
- Theme preference uses the specified `commonplace:v1:preferences` local-storage key and preserves other preference fields.
- The mobile header follows the reference density by keeping search and menu visible; theme selection remains inside the overlaid menu.
- The Cloudflare adapter continues to use passthrough image handling; no image infrastructure was introduced.
- Adapter selection uses Astro's supported `--config` CLI option: Node config for `npm run dev`, default Cloudflare config for `dev:cloudflare`, checks, preview and production builds. No runtime monkey-patching or `node_modules` changes are used.

## Genuine blockers and limitations
- Direct anonymous PostgREST verification passed. Non-admin, administrator AAL1 and administrator AAL2 PostgREST checks remain manual because no existing non-admin account or short-lived administrator tokens were provided; they are mandatory Phase 09 pre-launch checks and are not a blocker to preparing or implementing Phase 04. Do not create a user solely for this check without explicit authorization.
- The transaction-scoped SQL verification already passed the equivalent non-admin/AAL1/AAL2 database roles and JWT claims, but it does not replace the remaining HTTP-path evidence.
- Administrator login, interrupted TOTP enrollment recovery, TOTP verification, subsequent login, Zoho SMTP recovery-email delivery and the full existing-TOTP password-reset flow were manually verified successfully by the operator.
- Supabase global sign-out revokes refresh sessions, while already issued access-token JWTs remain valid until their configured expiry; keep JWT lifetime short as documented.
- Automated non-admin Auth-user lifecycle, MFA-reset, destructive restore, retention cleanup and committed concurrency/load tests are intentionally prohibited against the shared project; any required non-admin check must use a clearly named temporary Dashboard user that is deleted immediately.
- Playwright Chromium remains unavailable on the Android host; browser authentication UI checks remain a supported-host/CI task.

## Phase 04.4 autosave and working drafts (1 December 2026)
- Approved architecture with corrections: `docs/phase04-4-architecture.md`. The service-worker exception was added to `AGENTS.md` and the plan; no service worker was implemented.
- Added autosave to private working drafts, an IndexedDB recovery buffer with a device list, conflict copies, one editing tab per excerpt, same-administrator resume, discard and delete actions, the draft and session endpoints, and uncommitted-change markers in listings.
- **Save draft** now commits through `admin_commit_working_draft`; published and scheduled excerpts are editable as private working drafts only.
- Append-only migration `20261201040410_excerpt_working_drafts.sql` and rollback-only `supabase/tests/phase04_4.sql` prepared. No remote change.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (119 tests, 21 files), `npm run test:browser` (36 tests, including the build; 13 cover autosave against a stand-in API) and `git diff --check` passed. All migrations and the five rollback scripts passed on a throwaway in-memory PostgreSQL (PGlite) with stubbed Supabase auth.

### Remaining verification
1. Apply the migration **before** running or deploying this code; without it autosave and Save draft fail.
2. In the SQL Editor run `select version from private.schema_migrations where version = '20261201040410';` (expect no row), apply the whole migration file once, then run `supabase/tests/phase04_4.sql` with the administrator UUID substituted in an untracked copy (expect no error; it ends in `ROLLBACK`, then a final row with two zero counts).
3. Regenerate `database.types.ts` from the Dashboard, then run `npm run check`.
4. Authenticated Android check: new draft autosave and reload recovery, airplane-mode typing, browser closure, two tabs, sign-in expiry and resume, Save draft, inline source creation, discard, delete, a published excerpt remaining unchanged publicly, both themes and the mobile keyboard.
5. Not exercised: real endpoints and editor routes against Supabase, and the sign-out warning.

## Phase 04.4 pre-application migration review (1 December 2026)
- Reviewed the unapplied migration, `phase04_4.sql` and the persistence code. Authorization (membership, AAL2, active session), narrow grants, invoker security and published/scheduled protection were confirmed by inspection and script.
- Fixed: discard could remove the preserved working text of a recycled excerpt; a retried commit could be rejected as a reused identifier if its automatic slug base had since been freed.
- Extended the SQL script: unauthorized commit, failed-commit atomicity (including a forced late failure), recycled discard, statement and lock timeouts and a post-rollback count.
- Verification: all migrations and rollback scripts passed on local PGlite; the extended script fails when the recycled-discard guard is removed; `npm test` (120 tests), `check`, `lint` and `git diff --check` passed. Browser tests were not repeated (no client change).
- Concurrent-request behaviour (per-excerpt advisory lock and receipts) was reviewed by inspection only; the local engine has a single connection.

## Phase 04.4 Android verification corrections (1 December 2026)
Operator-confirmed: migration `20261201040410` applied and `database.types.ts` regenerated.
- "Sign in required" when disconnected: the server treated any failure to reach Supabase as signed out. Network and provider failures now return 503 (no login redirect, no access granted); the editor shows "Saved on this device" only after a confirmed IndexedDB write, otherwise "Not saved".
- Autosave retries on reconnection, focus and return to the page (backoff up to 30s). A paused sign-in resumes only after the same administrator and a valid session are confirmed. Offline periods beyond the 30-minute idle limit still require sign-in.
- Recovery: device drafts are also listed on the dashboard; unreachable editor pages no longer open an editor that could misjudge a device copy.
- Inline creation: "Add new" appears in every open excerpt selector; its buttons no longer require a passage; Enter creates the source.
- Drafts directory: edit and delete icons with confirmation. Delete moves to the recycle bin; no permanent deletion. Saved drafts can also be deleted from the editor and detail page.
- Never-published detail pages show the latest working copy. Revision numbers and the excerpt slug are in collapsed technical details.
- Restored the placeholder in `supabase/tests/phase04_4.sql`, which held the administrator UUID; that copy is now the ignored `.verification/phase04_4-ready.sql`.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (138 tests, 22 files), `npm run test:browser` (45 tests) and `git diff --check` passed; all migrations and rollback scripts passed on local PGlite. The Android device was not exercised.

### Verification status (2 December 2026)
- Operator-confirmed: migration `20261201040510` applied and `supabase/tests/phase04_4b.sql` passed (no error, `leftover_excerpts = 0`).
- Operator-confirmed: all Phase 04.4 Android checks passed (offline typing and status, automatic resumption, browser closure and recovery of saved and never-saved drafts, inline author/book/topic creation, deletion from directory, editor and detail page, detail contents and technical details).
- Operator regenerated `database.types.ts` from the Dashboard and `npm run check` passed. `admin_recycle_excerpt_draft` is typed `Args: { p_id: string; p_revision: number; p_draft_revision: number }`, `Returns: undefined`, matching the migration and the call in `src/server/working-drafts.ts`.
- **Phase 04.4 is closed.**

### Deferred to Phase 09 (mandatory before launch)
- Sign-out warning: not exercised in Phase 04.4.
- Second-device concurrent editing of one excerpt (conflict copies, server revision checks, per-excerpt locking against real concurrent connections): not exercised; the local engine used for scripts has a single connection.
- Phase 04.8, Authors bulk selection and recycling: not exercised end to end.
- Phase 04.8, "Select all matching" (within 100, and refusal above it) on each directory and the recycle bin: not exercised end to end.
- Phase 04.8, bulk recycling of published and scheduled excerpts and restoration without publishing or rescheduling: not exercised end to end.
- Phase 04.8, Android visual checks of bulk selection and the confirmation modals, including the on-screen keyboard: not performed.
- Phase 04.10, Android edition management on the Book editing page and edition selection in the excerpt editor: not performed.
- Phase 04.9, large-dataset export performance: export a large archive (many excerpts, each with up to 50 revisions and working drafts) and verify completion within the database statement timeout, Worker memory and CPU limits, and file size on a mobile device; not measured.
- Phase 04.9, live export refusal for signed-in non-administrator and AAL1 sessions, and Android download and opening of the file: not performed.

## Phase 04.5 publication and scheduling (2 December 2026)
- Approved plan refinements recorded in `project-plan.md` (version 2.2).
- Added append-only migration `20261202040610_excerpt_publication.sql`: `private.excerpt_effective_state`, `admin_publish_excerpt` (publish now, schedule, update scheduled content, publish changes) and `admin_set_excerpt_state` (unpublish, return to draft, reschedule). Both are invoker-security and check membership, AAL2 and the active session. Under the per-excerpt lock they recheck effective state, committed revision and working-draft revision, apply the working snapshot read from the database, preserve the first publication time and live address, record one revision and an idempotent audit receipt keyed by the operation identifier, and keep working changes during state-only changes. No table, column or policy changed; due scheduled content stays visible through the existing `now()` predicate (no job; public pages remain `no-store`).
- Server: `src/server/publication.ts` and `POST /api/admin/excerpts/{id}/publication` (same-origin, CSRF, 4 KiB cap, administrator-bound). Client: one confirmation dialog (`src/lib/publication/client.ts`) flushes pending autosaves first, binds the confirmation to the saved versions, reuses the operation identifier on retry and offers the public link. Editor: primary action plus menu. Drafts directory and draft detail: Publish icon. Directory and detail pages now show effective states and IST times.
- Publication needs JavaScript, like discard and delete. Re-publishing an unpublished excerpt sets a new live time (first publication time kept). A live excerpt's slug cannot change.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (162 tests), `npm run test:browser` (56 tests; 11 cover publication) and `git diff --check` passed. All migrations and every rollback script passed on local PGlite (`phase04_5.sql` fails when the reschedule guard is weakened). The Android device and real endpoints against Supabase were not exercised. The first browser run exposed an inverted editor lock; it was fixed and the tests were not changed.

### Verification status (2 December 2026)
- Operator-confirmed: migration `20261202040610` applied and `.verification/phase04_5-ready.sql` passed (`leftover_excerpts` and `leftover_drafts` both 0).
- Operator-confirmed: Android publication and scheduling work.
- Regenerated `database.types.ts` inspected: `admin_publish_excerpt` (8 arguments) and `admin_set_excerpt_state` (6 arguments) match the migration and the calls in `src/server/publication.ts`. `npm run check` reports 0 diagnostics.
- Android UI corrections: the three-dot menu now closes on an outside tap or focus change, Escape (focus returns to the toggle), choosing an action and a second toggle; the confirmation dialogs were top-left because the global reset removed the dialog's automatic margins, and are now centred horizontally and vertically with a 12px margin, internal scrolling and no horizontal overflow. Transitions are unchanged; an effectively published excerpt still cannot be rescheduled. Applied migrations were not modified.
- Verification of the corrections: 17 publication browser tests (6 new: menu closing and focus, keyboard, centring at 360px, 320px and 1280px, short-viewport scrolling), `check`, `lint` and `git diff --check` passed. Unrelated tests were not repeated.
- Not exercised on the device: the corrected menu and dialog positions.

### Phase 05 requirements recorded (operator, 2 December 2026)
- Publishing, scheduling or a schedule coming due must never assign an excerpt to a featured or longer-reading section automatically.
- Homepage placement is controlled explicitly by the administrator, with appropriate empty-section behaviour and duplicate prevention.
- Featured passages remain title-free as currently designed.
- These are not yet in `project-plan.md` (frozen); add them there only with approval.

## Save draft navigation and plan updates (2 December 2026)
- Explicit Save draft now redirects to the Drafts directory with a "Draft saved" notice (and the duplicate warning) for draft excerpts, from both the editor and `/new`. Published, scheduled and unpublished excerpts stay in the editor. Failed saves still render the submitted values with the message; autosave never navigates; the existing flush-then-submit-once handler and idempotent mutation identifier are unchanged. A POST to `/new` for an excerpt that autosave already created now redirects to its own editor (its latest text is in the working draft) instead of committing through `/new`.
- Verification: `tests/phase04-save-navigation.test.ts` (3, source-level), `check` and `lint` passed. Not exercised: the redirect against Supabase or on the device (the browser harness cannot follow a server redirect).
- `project-plan.md` is now version 2.3: Save draft and `/new` rules added to Phase 04.4; Phase 04.6 requirements expanded; mandatory Phase 04.8 (bulk selection) added after Phase 04.7.
- Proposal awaiting approval: `docs/phase04-6-architecture.md`.

## Phase 04.6 revision history (2 December 2026)
- Approved architecture: `docs/phase04-6-architecture.md`.
- Append-only migration `20261202040710_excerpt_revision_history.sql`: nullable `content_revisions.action`; updated `admin_commit_working_draft`, `admin_publish_excerpt`, `admin_set_excerpt_state` and `admin_recycle_excerpt_draft` (same signatures and grants) that label revisions and create none for an identical explicit save or an unchanged publish; new `admin_restore_excerpt_revision`, which writes only the private working draft (row, topics, slug and publication state untouched), is idempotent per operation and needs the named committed and working-draft versions. Autosave is unchanged and still creates no history.
- Pages: `/admin/excerpts/{id}/history` (version number, IST time, action, View, Compare, Restore), `/history/{revision}` and `/history/compare` (paragraph diff and field changes, including against the working copy). A visible **Version history** button is in the editor toolbar and on the detail page, outside Technical details and the publication menu.
- Restore: confirmation, then the replaced working text is stored as a kept device copy and read back; if that fails nothing is restored. The editor opens the restored text as unsaved work with a notice. Restore never moves the public address.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (179 tests), `npm run test:browser` (70 tests; 8 new) and `git diff --check` passed; all migrations and rollback scripts passed on local PGlite, and `phase04_6.sql` fails when the no-op, restore-guard or unchanged-publish logic is weakened. Not exercised: Supabase and Android. `database.types.ts` was edited by hand for `content_revisions.action`; regenerate it.
- `project-plan.md` 2.3 also corrects the Phase 04.5 wording that a test requires.

### Remaining verification
1. Apply `supabase/migrations/20261202040710_excerpt_revision_history.sql` once (first `select version from private.schema_migrations where version = '20261202040710';` returns no row), then run the ignored `.verification/phase04_6-ready.sql` (no error; both counts 0).
2. Regenerate `database.types.ts` and run `npm run check`.
3. Android: Version history on editor and detail page; list, view, compare, restore with and without working text; storage-failure abort if reproducible; public content unchanged after restore; identical Save draft leaves history unchanged.

## Phase 04.7.1 recorded (2 December 2026)
- Operator approved authenticated localhost end-to-end testing, scheduled immediately after Phase 04.7, and `project-plan.md` (version 2.4) records it. Feasibility findings: the system Chromium and the harness launcher are reusable; session state from a manual login and MFA can be saved git-ignored; the 30-minute idle limit and short JWT lifetime mean expired sessions need a manual re-login; `Secure` cookies on plain localhost need checking; cleanup is limited to recycling until Phase 04.7 permits permanent deletion. Nothing is implemented. Correction (2 December 2026): saved browser session state contains authentication tokens, so it is a credential; it must be protected, git-ignored, never logged or printed and deleted when no longer needed (`project-plan.md` corrected).

## Phase 04.7 centralized recycle bin (2 December 2026)
- Remote Phase 04.6 SQL verification passed (both final counts 0), per the operator.
- Append-only migration `20261202040810_recycle_bin.sql` (invoker security, authenticated only, no table or policy changes): `admin_recycle_bin` (one searchable, type-filterable, paged list of all five record types with a blocker count), `admin_restore_excerpt` and `admin_purge_recycled`. Restoring an excerpt keeps drafts as drafts and makes anything published or scheduled unpublished, keeps working changes attached to the new revision, labels the revision and audits it; sources restore through the existing `admin_set_source_recycled`. Permanent deletion needs the typed word DELETE and the displayed revision, is refused while any record still references the target (nothing is unlinked), takes the record's revisions and working draft (and a book's author links) with it, and is audited and idempotent per operation.
- Page `/admin/recycle` with a sidebar entry: search, type filter, deletion date in IST, Restore, and a typed-confirmation Delete permanently that works without JavaScript. The existing icon test reserved the trash icon for this bin; it now allows it only there.
- Verification: `check` (0 diagnostics), `lint`, `npm test` (188 tests), `npm run test:browser` (70 existing tests, none specific to the new page) and `git diff --check` passed; all migrations and rollback scripts passed on local PGlite; `phase04_7.sql` fails when the restore status, dependency or confirmation guards are weakened (the book-link dependency check is also enforced by a foreign key, so removing it alone is not caught). Not exercised: Supabase, Android, and a browser test of the new page.
- Completion (2 December 2026): published, scheduled and unpublished excerpts can be recycled from the excerpt detail page (`Move to recycle bin`, with a required confirmation box that works without JavaScript). New `admin_recycle_excerpt` in the same unapplied migration checks the confirmed effective state and revision and, in one transaction, leaves the row unpublished and recycled, discards a pending schedule (a never-live schedule keeps no publication time), keeps working drafts and history, labels the revision and audits it idempotently; restoration never publishes or reschedules. Entry points: excerpt drafts (row, editor and detail Delete), other excerpts (detail page), authors, books, editions and topics (their detail and edit pages, blocked while referenced).
- Verification of the completion: `check` (0 diagnostics), `lint`, `npm test` (192 tests), `git diff --check` and `phase04_7.sql` on local PGlite passed; the script fails when schedule cancellation is removed. Browser tests were not repeated; database-backed workflow tests are deferred to Phase 04.7.1.
- Limits: `database.types.ts` has no entries for the four new functions (called through a typed wrapper); originating directories keep their own recycled views.

### Remaining verification
1. Apply the migration once (first `select version from private.schema_migrations where version = '20261202040810';` returns no row), run the ignored `.verification/phase04_7-ready.sql` (no error; both counts 0), regenerate `database.types.ts` and run `npm run check`.
2. Android: delete a draft, then restore it; recycle a published, a scheduled and an unpublished excerpt and restore them (none becomes public); restore and delete each source type; a referenced record refuses deletion; wrong confirmation refuses; search and type filter.

## Phase 04.7.1 authenticated localhost E2E (2 December 2026)
- `harness/e2e/`: reuses the system Chromium launcher from `harness/support.ts`; drives `npm run dev` over loopback only; refuses another target or Supabase project; session saved owner-only (0600) in git-ignored `.verification/e2e/`, validated through `/api/admin/session`, rotated tokens re-saved, never logged. No authentication, CSP or cookie setting changed. No tracing, screenshots or service-role key.
- No display exists on this device, so manual sign-in and MFA are typed into hidden terminal prompts that fill the real login pages (`--headed` uses a browser window where a display exists). `project-plan.md` says headed browser; it is unchanged pending approval of this wording.
- Suites: anonymous (2) and signed-in read-only (10) checks; 8 ordered single-record workflows (autosave and Save draft redirect, identical save, offline resume, publish/publish changes/unpublish/schedule/reschedule/return to draft, compare and restore with kept copy, recycle published and scheduled, directory draft delete and restore, topic recycle/restore/wrong-word refusal). Mutations need `E2E_MUTATE=yes` and `E2E_RUN_ID`; each created identifier is recorded; cleanup removes only those, through the interface, with the typed DELETE.
- Run here: anonymous checks passed against the real dev server; without a session the signed-in suite fails with the sign-in instruction; mutations reported skipped; `check`, `lint`, `npm test` (197) and `git diff --check` passed. **Not run:** capture/logout with a real account, signed-in checks and all workflows, so their selectors are unverified end to end. This Node build cannot run TypeScript, so the commands load through Vite (`harness/e2e/run.mjs`). The dev toolbar's inline script is refused by CSP in development only; the read-only check allows exactly that.
- Commands (dev server running in another terminal): `npm run e2e:session` (also `-- --status`, `-- --logout`); read-only `npm run test:e2e:auth -- 01-anonymous 02-readonly`; mutating, with approval, `E2E_MUTATE=yes E2E_RUN_ID=run-0001 npm run test:e2e:auth`; leftover cleanup `E2E_MUTATE=yes E2E_RUN_ID=run-0001 npm run e2e:cleanup`.
- Mutating runs publish marked test text briefly to the single project and leave audit rows. They need migrations through `20261202040810`.
- Still manual: second-device concurrency and the sign-out warning (Phase 09), edition/author/book bin cycles, and Android visual checks.

## Scope revision (2 December 2026, project-plan.md 3.0)
- Approved by the operator. 04.8: bulk selection, recycling and restoration only (100-record limit); no bulk publication or metadata editing. 04.9: complete structured export; no import. 04.10 unchanged. 05: fixed layout with explicit featured, long-read, spotlight, ordering and visibility control; essential settings; no layout building, navigation or redirect management or maintenance mode; automatic slug redirects stay. 06: no bookmark/preference import/export or extensive typography customization. 07: contact email only. 08: automated SEO. 08.5 removed. 09–10 retained.
- Omitted items are section 16 optional future enhancements. No functionality, table or migration was removed. Terminal password/MFA prompts are approved as an alternative to headed login.
- To confirm before Phase 05: theme colour, font and width controls were not listed for removal and remain in scope. `AGENTS.md` still mentions the Phase 08.5 service-worker exception and reader suggestions; it was not edited.
- Operator-confirmed: migrations through `20261202040810` applied and SQL verification passed. Database-mutating E2E runs are approved.

## Phase 04.7.1 authenticated verification (2 December 2026)
- Passed against `npm run dev` and the configured project: anonymous checks (2), signed-in read-only checks (10) and all 11 workflows (10 in one run, the author/book/edition cycle in a following run after correcting its step order). Covered: autosave without history, Save draft redirect and identical save, offline resume, recovery after closing the page offline, publish/publish changes/unpublish/schedule/reschedule/return to draft, a schedule coming due, compare and restore, recycling published and scheduled excerpts, directory draft delete, topic/author/book/edition recycle and restore, wrong-word refusal, dependency protection and typed permanent deletion.
- Defect fixed: **Save draft** did nothing when nothing was waiting to autosave (the browser ignored `requestSubmit` during the original submit event). Regression test added.
- Defect fixed: publishing reported "scheduled" and offered no public link, because `publish_at` is stamped after the server read its clock. A record stored as `published` now tolerates five minutes of clock difference; schedules do not. Regression tests added.
- Suite corrections: save click timeout, confirmation listeners detached after use, a 503 no longer reported as an expired session, edition removed before its book is recycled.
- Cleanup: every run's records were removed by exact identifier (no ledger remains). A read-only search of the excerpt, source and recycle-bin directories and the public home and excerpt pages found no `E2E-` records. Audit rows are retained.
- After the fixes: `check`, `lint`, `npm test` (199), publication, history and autosave browser tests and `git diff --check` passed.
- Not covered: second-device concurrency and the sign-out warning (Phase 09); Android visual checks; session sign-out through the suite (`--logout`) not exercised.
- `project-plan.md` 3.1 removes administrator theme colour, font-family and layout-width customization from Phase 05; `AGENTS.md` reflects the revised scope. Border radius and spacing controls are listed with them as optional future enhancements.

## Phase 04.8 bulk selection, recycling and restoration (2 December 2026)
- Append-only migration `20261202040910_bulk_recycle_restore.sql` (**not applied**): `admin_bulk_recycle` (excerpts in any active state, authors, books, topics) and `admin_bulk_restore`. Invoker security, authenticated only, 1–100 records, one transaction. They reuse the single-record functions, check shown revisions, working-draft revisions and publication state, refuse referenced sources, homepage-placed excerpts and restorations that would leave a recycled dependency, keep working drafts, add one bulk audit receipt and are idempotent per operation.
- **Select** mode on Excerpts (including Drafts), Authors, Books, Topics (active records) and the recycle bin via `BulkSelection.astro`: individual, this page, all matching (only up to 100, every one listed), deselect, count, confirmation; a refused action keeps the selection. Changing page, search or filter clears it. Editions are not included. Recycling is blocked while a selected excerpt has unsent text in this browser.
- Themed modal `src/lib/confirm-dialog.ts` replaces every `window.confirm`/`alert` (recycle, restore, discard, device-copy removal, sign-out, bulk) and the inline permanent-deletion forms (typed DELETE kept). Cancel is focused first; Escape declines; focus returns to the opener. Bulk actions and permanent deletion now need JavaScript. The browser's leave-page warning stays native, and the excerpt detail page's checkbox recycle form is unchanged.
- Outdated "restoring is not available" messages removed; wording is "Move to recycle bin".
- Verification: `check`, `lint`, `npm test` (205), `build`, browser tests for bulk, autosave, history and publication (51; modal width, 44px buttons, 320px, cancel, Escape and focus return covered in the bulk file) and `git diff --check` passed; `phase04_7.sql` and `phase04_8.sql` pass on local PGlite with a stubbed auth schema. E2E workflows and helpers updated for the modals plus two bulk workflows: **not run**. Not exercised: Supabase, Android.

### Remote verification (closed)
- Operator-confirmed: migration `20261202040910` applied, remote SQL verification passed, database types regenerated (so the "not applied" and "not run" notes above are superseded).
- Authenticated E2E, run `p048-a1` against `npm run dev` and the configured project: 23 passed (10 read-only, 13 workflows). Covered bulk recycle and restore of drafts, bulk recycling of topics, whole refusal of a stale bulk recycle and a stale bulk restore, refusal for a referenced book, selection preserved on refusal, and the modal-based regression workflows. Skipped as unaffected: offline recovery and the schedule coming due. No defect found.
- Cleanup removed the run's records by exact identifier (no ledger remains); a read-only search of the excerpt, source and recycle-bin directories found none with the run marker. Audit rows are retained.
- `check`, `lint` and the database-types tests passed after the type regeneration and new E2E cases.
- Not covered by E2E: bulk selection on Authors, "select all matching" and bulk recycling of published or scheduled excerpts. At remote verification the SQL script covered published bulk recycling only; scheduled coverage was added afterwards (below).
- Added to `supabase/tests/phase04_8.sql`: bulk recycling of a never-live and a previously published scheduled excerpt (pending publication cancelled, working drafts kept, wrong state refused whole) and bulk restoration without rescheduling. Passed on local PGlite and fails when schedule cancellation is removed; **not yet run on Supabase**. The ignored `.verification/phase04_8-ready.sql` is updated. No implementation change.
- Android and the E2E gaps above are mandatory Phase 09 items.

**Phase 04.8 is closed.**

## Phase 04.9 structured content export (2 December 2026)
- Append-only migration `20261202041010_content_export.sql` (**not applied**): `admin_export_content()`, read-only, invoker security, authenticated only; one statement returns all 17 content and configuration tables (including recycled rows, revisions, working drafts and the unused submission/report tables) as one consistent snapshot. Never read: `admin_users`, `admin_sessions`, `admin_activity`, `abuse_limits`, auth data; revision `actor_id` is removed.
- `/admin/export` (sidebar entry): a CSRF-checked form downloads `commonplace-export-<UTC>.json` (`format`, `schema_version` 1, `exported_at`, `data`), `private, no-store`; no file is produced if anything is missing. No import or automation. Device-only text is not included.
- A test fails if a public table is neither exported nor deliberately excluded.
- Verification: `check`, `lint`, `npm test`, `build` and `git diff --check` passed; `phase04_9.sql` passed on local PGlite. Added an export download check to `harness/e2e/02-readonly.e2e.ts`: **not run**. Not exercised: Supabase, Android download, export size or statement timeout on the real data.

### Remote verification (closed)
- Operator-confirmed: migration `20261202041010` applied, remote SQL verification passed (including denial of anonymous, non-admin, AAL1 and inactive-session calls to the function) and database types regenerated (superseding "not applied" and "not run" above).
- Authenticated read-only E2E against `npm run dev` and the configured project: 3 passed. The Export page loads; the real download is versioned JSON with 17 sections and `private, no-store`, with no account or session keys, excluded table names, administrator identifier or cookie values (the file was deleted after reading); an anonymous POST is redirected to sign-in with no file.
- Focused tests: the real middleware and authorization code refuse anonymous, AAL1, non-administrator and inactive sessions before the export page runs (Supabase answers simulated); a database error, timeout or incomplete result creates no file. Those tests, the database-types tests, `check` and `lint` passed.
- Not covered: signed-in non-admin and AAL1 accounts against the live application (already a Phase 09 item), export performance on large data and Android download.

**Phase 04.9 is closed.**

## Phase 04.10 edition management integration (2 December 2026)
- Scope was the operator's edition list. No schema, migration or database-function change.
- Editions left the admin navigation. The Book editing page has an Editions section (`BookEditions.astro`, `src/server/book-editions.ts`): view, create, edit, move to the recycle bin (confirmation, blocked while excerpts use it) and restore, all optional fields, existing validation and functions, revision-checked, refused for another book's edition. Unsaved book changes are named before an edition action reloads the page.
- `/admin/editions` and its pages still work; saving, recycling or restoring there returns to the book, breadcrumbs lead through Books and Books is highlighted. `EditionFields.astro` is shared.
- The excerpt editor's edition selector and inline creation are inside "Reference and context", which opens for an edition error or an incompatible selection.
- Verification: `check`, `lint`, `npm test` (215), `build`, browser tests for book editions, admin forms and autosave, one authenticated read-only E2E check of a real book page and the editor, and `git diff --check`. Not run: mutating E2E, Android.

## Phase 04.10 usability refinement and closure (2 December 2026) — closed
- Navigation is grouped Workspace / Library / Management (site settings belong in Management). Dashboard links Authors, Books and Topics directly; "In bin" opens the recycle bin.
- Directory rows show related counts, book authors and year, and the updated date (`src/server/source-listing.ts`). Sort labels name their order, a single-option sort is hidden, and the filter summary no longer truncates.
- Distinct writing-mode, drafts and history icons. Optional/Required marks, preview privacy text and revision numbers removed. Manual slug sits under Advanced; source preview is collapsible (open on wide screens). Slug generation and collision suffixes are unchanged.
- Selector overlays stay inside the visible part of a scrolling column and above sticky actions.
- Recycling an excerpt now returns to the Excerpts directory. Source redirects were already correct. No schema or database-function change.
- Verification: `check`, `lint`, `npm test` (218), `build`, browser tests, `git diff --check`; authenticated read-only E2E (16, including overlay hit-testing at 360px and 1280px); approved mutating E2E for edition management and redirects (runs `p0410-a1`, `p0410-a2`) with exact-ID cleanup complete; light and dark screenshots.
- Not run end to end: the new excerpt recycle redirect (its tests publish or schedule test text, outside the edition approval); the E2E helper is updated and a static test covers it.
- Temporary screenshot files written by mistake to `/` were verified and removed.

### Deferred to Phase 09 (mandatory before launch)
- Phase 04.10, Android: edition create/edit/recycle/restore, edition selection and inline creation, selector overlays, sort and filter controls, navigation menu, collapsed sections.
- Phase 04.10, excerpt recycle redirect in the mutating E2E.

## Phase 05.1 homepage management and slug redirects (2 December 2026) — closed
- Approved decisions are in `project-plan.md` 3.2. Subphases: 05.1 (this), 05.2 placement shortcuts, 05.3 site settings, 05.4 mobile navigation and directory controls.
- Append-only migration `20261202050110_homepage_and_redirects.sql` (**not applied**): refuses to apply over duplicate placements; unique one-placement index; `admin_save_homepage`; shared redirect rule and slug triggers on excerpts, authors, books and topics. No table, column or row change.
- `/admin/homepage` (Management): content, order, visibility, unsaved preview, atomic publish, reset to saved; works without JavaScript except the reset confirmation. The public homepage shows only saved choices (no fallback, no topic section; cards are excerpt and author).
- Until the migration is applied the editor can preview but not publish, and no new redirect rules exist. The public homepage already shows only Recently added unless selections exist.
- Redirects are followed only to a public target; slug generation skips addresses that redirect elsewhere.
- Redirect history limitations (accepted; no column records when a source was first public):
  - An author, book or topic whose published excerpts were all unlinked or permanently deleted before its first rename is not recognised as previously public, so that rename creates no redirect.
  - A former address stays reserved even if its record is later permanently deleted: no other record can take that slug, and the old link returns 404.
  - Slug changes made before migration `20261202050110` have no redirect unless one was already recorded; history is not reconstructed from revisions.
  - There is no manual redirect management, so a reserved or unwanted redirect can only be removed in the database.
- Verification: `check`, `lint`, `npm test` (226), `build`, browser tests (80, including the homepage editor at 320px) and `git diff --check` passed. All migrations, all rollback scripts including `phase05_1.sql`, and the precheck ran on local PGlite with a stubbed auth schema.
- Run order: `supabase/tests/phase05_1_precheck.sql`, the migration, then `.verification/phase05_1-ready.sql`; regenerate `database.types.ts`.
- Not run: Supabase, authenticated E2E, Playwright `e2e/` specs (updated for the removed section), Android.

### Remote verification and closing items
- Operator-confirmed: migration `20261202050110` applied, remote SQL verification passed and database types regenerated (superseding "not applied" above).
- Added a confirmation modal before publishing the homepage (the server refuses an unconfirmed publish, so publishing needs JavaScript) and removed the dashboard's Library section; navigation and management pages are unchanged.
- Focused checks passed: `check`, `lint`, homepage, dashboard and E2E-guard tests, build and the homepage browser test (4).
- Authenticated mutating E2E, run `p051-a1` against `npm run dev` and the configured project: 6 passed (preview and reset, ordering, visibility, duplicate and stale-save refusal, unpublished-content handling, redirects for excerpts, authors, books and topics, refusal of a redirected address). The saved homepage was restored; a read-only check found it as before (nothing selected, default order, all shown) and no test excerpt, author, book or topic.
- Three earlier attempts of that run failed on this device before passing: Supabase DNS lookups intermittently fail (`EAI_AGAIN`) under load. Each was cleaned up by exact identifier. The test now retries page loads, saves and publication; one console check was corrected. No application defect was found.
- Five test redirect rows have no interface for removal: run `.verification/phase05_1-e2e-cleanup.sql` (exact identifiers).
- Not covered: Android visual checks and the Playwright `e2e/` specs (Phase 09).

**Phase 05.1 is closed.**

## Phase 05.2 homepage placement shortcuts (2 December 2026)
- No schema or database change; placements are saved with `admin_save_homepage`.
- The excerpt editor, the admin excerpt page and (for a verified administrator only) the public excerpt page show current placements and link to `/admin/excerpts/<id>/placement`.
- That page places in or removes from featured, longer reading, author spotlight or bookshelf. Moving, replacing a passage in a full section and replacing a spotlight each need an explicit choice, then a confirmation (needs JavaScript). Only published excerpts can be newly placed; a saved unpublished placement can be removed. Nothing is published or deleted.
- Verification: `check`, `lint`, focused unit tests, build, placement and homepage browser tests (6, 320px), one authenticated read-only E2E check of all three entry points, and `git diff --check`.
- Approved authenticated mutating E2E (`harness/e2e/05-placement.e2e.ts`), run `p052-a2`: 5 passed (add with cancel and confirm, status on admin, editor and public pages, full-section replacement, move, spotlight replacement, removal including an unpublished excerpt; replaced and removed excerpts stayed published). Homepage restored and no test records left. Run `p052-a1` was cut off in setup by the session ending and was fully cleaned up.
- A read-only check found no test redirect rows remaining, so the 05.1 cleanup is complete.
- Not covered: Android (Phase 09).

**Phase 05.2 is closed.**

## Phase 05.3 site settings

- Administrators edit brand name, description, footer text, contact email and the About, editorial policy, privacy and contact texts at `/admin/settings`, with unsaved preview, confirmed reset and confirmed save. (Since 5 December 2026 there is no public footer, so the footer text is not shown publicly; the field and its preview remain.)
- No migration. Each save is one revision-checked, single-row update under the existing RLS policies; a stale form changes nothing. This replaces the earlier proposal for a new database function.
- Limitation: the `admin_activity` entry is written after the save, not in the same transaction; the page says if it fails.
- The public layout, header, homepage eyebrows and information pages use the saved values. Blank values show the built-in text; the Contact menu link and address appear only when an email is saved. Page headings are fixed.
- The built-in privacy text now describes actual practice (no reader accounts, analytics or tracking; no cookies on public reading; theme choice in local storage; hosting logs; administrator sign-in, cookies, activity log and device drafts). Development wording removed from public pages. Revisit this text when bookmarks, hosting or contact features change.
- **Known limitation, non-atomic activity logging:** a settings save and its `admin_activity` entry are two separate statements. If the second fails, the change stands without an audit entry; the page reports this, and nothing retries. A database function would be needed to make them atomic.
- Verified: type check, lint, 236 unit tests, 320px browser test, authenticated read-only check, `phase05_3.sql` locally and against the configured project (operator).
- Approved mutating E2E (`harness/e2e/06-settings.e2e.ts`), run `p053-a1`: 5 passed (preview, reset with cancel and confirm, save with cancel and confirm, public rendering, blank-page fallback, stale-save refusal, contact link shown and hidden). Settings and pages restored, confirmed identical by public read. Revision numbers advanced and the run's activity entries remain.

**Phase 05.3 is closed.**

## Phase 05.4 mobile navigation and directory controls

- Below 640px a fixed bottom bar offers Home, Excerpts, Authors, Books and Topics, marking detail pages too. Content, focused controls and the floating Compose action stay above it. Wider screens keep the header navigation; administration and sign-in pages have no bar.
- The hamburger no longer repeats primary destinations and now includes Editorial policy and Privacy.
- Authors, Books and Topics have a compact search that filters as you type, in place, with a result count; Topics search is new. Excerpts keeps its two sort links. No new sort options, excerpt text search or database-backed search (Phase 06).

## Phase 05 consolidated verification

- Type check and lint clean; 236 unit tests; 87 browser tests (includes the build; after one focus-style fix the two affected files were rerun); read-only run of the navigation against the running app (`harness/e2e/07-navigation.e2e.ts`).
- Not repeated, already passed in their subphases: homepage, redirect, placement and settings mutating E2E; Phase 05 SQL verification.
- Limits: only excerpts had published content, so author, book and topic detail pages were not visited live (active state is covered by the component test and shared logic). The Playwright specs in `e2e/` were not run. No physical Android or screen-reader check (Phase 09).

**Phase 05.4 is closed. Phase 05 is complete.**

## Bulk permanent deletion (before Phase 06)

- Recycle bin selection now offers Delete selected permanently beside Restore selected: themed confirmation with the count and typed DELETE, buttons disabled while in progress, list reloaded and selection cleared on success, selection kept on refusal. Plan version 3.3.
- Append-only migration `20261203060110_bulk_purge.sql` (**not applied**): `admin_bulk_purge`, invoker security, authenticated only, 1–100 records, one transaction. Approved because separate single deletions could not be atomic. It calls `admin_purge_recycled` for each record in the order excerpt, edition, book, author, topic.
- All records are locked first in identifier order (as bulk restore does). The operation identifier is bound to the administrator and the exact selection; reuse otherwise is refused.
- A lost reply is reported as unconfirmed, not as "nothing deleted".
- Verified: type check, lint, focused unit tests, bulk browser tests, `supabase/tests/phase05_bulk_purge.sql` and all earlier SQL scripts on local PGlite (the new script fails when the ordering or either identifier binding is removed).
- Operator applied `20261203060110`, ran the rollback verification against the configured project (passed) and regenerated `database.types.ts`; type check passes.
- Approved mutating E2E (`harness/e2e/08-bulk-purge.e2e.ts`), run `p055-a2`, temporary records only: 3 passed (select, deselect, cancel, select all matching; whole refusal when a record was restored meanwhile; one batch of all five record types deleted, list reloaded with no selection, a book outside the selection untouched). No test records remain. Run `p055-a1` stopped in setup on a wrong test assumption and cleaned up fully.
- **How far dependencies can arise:** a source cannot be recycled while any excerpt or edition, recycled or not, still references it, and no save accepts a recycled source. So the interface does not put a record and its dependency in the bin together; delete the referencing record first, then recycle the source. The deletion order and dependency refusal in `admin_bulk_purge` are safeguards against states reached by races or direct SQL.
- Dependency refusal and rollback after earlier deletions are therefore verified by the SQL script only (local and configured project), not end to end.
- Simultaneous purge, restore and retry from separate sessions is **mandatory Phase 09 verification** (recorded in the plan). Completed 6 December 2026; see "Phase 09 separate-session concurrency" below.

**Bulk permanent deletion is closed.**

## Phase 06.1 search, filtering and pagination (3 December 2026) — closed
- Plan version 3.4 records the approved Phase 06 decisions.
- Append-only migration `20261203070110_public_search.sql` (applied by the operator, who also passed `phase06_1.sql` on the configured project and regenerated `database.types.ts`): `excerpt_search` (tsvector and names, GIN and trigram indexes, public-read RLS), refresh triggers (the only definer functions), and invoker functions `search_excerpts`, `search_directory` and `random_excerpt` (used from 06.2). `database.types.ts` is hand-extended until regenerated. The index is excluded from content export.
- `/search` and `/excerpts` share one filter form with collapsed filters, quoted phrases, partial names, four sorts and 20 per page. Directories search and page in the database.
- Public reads page through every row; standalone source titles are shown; a co-authored passage is listed under each of its authors, though attribution still names the first.
- Verified: type check, lint, 247 unit tests, 91 browser tests (includes the build), all 16 SQL scripts on local PGlite, and five deliberate defects each detected by `phase06_1.sql`.
- Measured on local PGlite (Android), 5,000 synthetic passages, anonymous: browse about 50 ms, keyword 120 to 150 ms, partial author 150 to 200 ms, book directory 60 to 140 ms, author directory 550 to 740 ms.
- **Measured limitation:** anonymous queries do not use the GIN indexes under RLS (confirmed with sequential scans disabled; the owner role does use them). Reading the authors table alone took about 480 ms at that size because of the existing `authors_public_read` policy.
- Closing changes: every attributed author is shown in the work's order; the homepage and detail pages load only their own records; detail pages are paged at 20; the homepage's "Load 10 more" link (which skipped passages once pages held 20) is now "More recent passages".
- Read-only E2E on the configured project (`harness/e2e/09-discovery.e2e.ts`): 2 passed. Only 2 passages and no public authors, books or topics exist, so author, book and topic detail pages, partial names and author filters were not exercised there.
- Hosted medians (7 runs, anonymous, same tiny archive): REST baseline 171 ms; search 117 to 122 ms; directories 82 to 129 ms. These say nothing about larger archives. RLS unchanged.

## Phase 06.2 reader utilities (3 December 2026) — closed
- Reading view: text size (16 to 24px, default now 18px), save, copy with known attribution only, share with copy fallback, page reference and source URL (the edition's when the excerpt has none).
- `/saved` reads identifiers from this browser and fetches 20 at a time from `/saved/passages`. `/random` is linked from the menu, `/excerpts` and `/search`; only the menu link on a passage excludes that passage.
- Theme preference is preserved beside the new `fontSize`. Built-in privacy text updated; no saved privacy text overrode it on 3 December 2026.

## Phase 06 consolidated verification
- Type check and lint clean; 254 unit tests; 95 browser tests (includes the build); read-only E2E 09 and 10 (2 and 2 passed); `git diff --check`. SQL scripts not repeated (migration unchanged).
- Not covered: Android share sheet and on-device clipboard, screen reader, Firefox and WebKit, the Playwright `e2e/` specs, co-authored and standalone-source records on the configured project (unit tests only).

Two omissions were found after this verification; see the corrections below.

## Scalability and Phase 09 items from Phase 06
- Anonymous search does not use the GIN indexes under RLS, so it scans the search table.
- `authors_public_read` is the slow part of author listing (about 480 ms for 300 authors and 5,000 passages on local PGlite). Re-measure on a populated hosted archive; changing the policy needs approval.
- `/search` and `/excerpts` load every public author, book and topic as filter options.
- Author pages read the identifiers of all of that author's passages in their own works to list the works.
- Related passages are chosen from the newest 20 of each relation, so an older, closer match can be missed.
- Admin homepage and placement pages still load the whole public archive.
- Page-number paging can shift when content is published while a reader pages through.
- Directory searches and refresh triggers have not been tested under concurrent edits (include with the Phase 09 concurrency checks).

## Phase 06 corrections (3 December 2026) — closed
- "Recently added" loads older passages in place, 10 at a time. Paging is keyed on publication time and identifier, so publishing meanwhile causes no repeats or skips. Without JavaScript the same link opens `/?before=…`. Visible placements stay excluded; a placement changed while a reader is paging can still alter what the later batches leave out.
- The author spotlight accepts any co-author; an explicit excerpt author still replaces the work's authors. Placing from an excerpt keeps a spotlight already on one of its co-authors, otherwise uses the first author and asks before replacing, as before.
- Append-only migration `20261203080110_spotlight_coauthors.sql` (applied by the operator), needed because `admin_save_homepage` itself compared only the first author. It replaces that function with two checks changed; no table, policy, grant or data change, and generated types are unaffected.
- Verified (focused): type check, lint, build, recent-paging, homepage and placement unit tests, 8 browser tests, `phase06_3.sql` and `phase05_1.sql` on local PGlite (`phase06_3.sql` fails against the previous function), and a read-only check of the paging filter against the configured project (2 public passages).
- Operator-confirmed: migration applied and rollback verification passed on the configured project with zero leftover rows.
- Not run: multi-batch paging and co-author spotlight saving through the application on the configured project (Phase 09).

**Phase 06 is closed.**

## Deferred to Phase 09 from Phase 06 (mandatory before launch)
- **Realistic dataset verification:** repeat search, filter, sort, paging, related-passage, "load more" and reader checks on a populated archive with co-authored works, standalone source titles, translators, BCE and unknown years, and more than one batch of recent passages.
- **Populated directory testing:** authors, books and topics directories and detail pages with enough records for several pages, including co-authors.
- **Search scalability checks:** measure hosted search, directory and homepage times at realistic and large sizes, including the unused GIN indexes under RLS and the `authors_public_read` cost; changing a policy or the architecture needs approval.
- **Multi-batch homepage pagination:** on the configured project with more than two batches of recent passages, check "Load more" and the `/?before=` fallback without JavaScript for order, repeats and gaps, including publication while a reader is paging.
- **Hosted co-author spotlight:** through the application on the configured project, choose a non-first co-author in the homepage editor and the placement page, confirm warnings, save and public rendering, then restore the saved homepage.
- Records for these checks must be isolated test data created with approval; existing content is never deleted.

## Next phase after Phase 06
Phase 08 (Phase 07 was removed from the approved scope).

## Phase 08 editorial and SEO readiness (3 December 2026) — closed
- Plan version 3.5: Phase 07 removed from scope; Phase 08 decisions recorded. No migration, dependency, RLS or publication-rule change. Redirect code unchanged.
- Generated titles, descriptions, canonical URLs, Open Graph and text-only Twitter tags, and JSON-LD (`Quotation`, `ProfilePage`/`Person`, `Book`/`CreativeWork`, `BreadcrumbList`). Saved per-excerpt SEO title and description override generated ones.
- `/sitemap.xml` (anonymous reads, every listing page, XML-escaped, 503 instead of a partial file) and `/robots.txt`. Errors and administration send `X-Robots-Tag: noindex`.
- Production uses only a permanent HTTPS `SITE_URL` (fixed at build time). Otherwise canonical, sharing, sitemap and structured-data addresses are omitted, the Share button is hidden and the problem is logged.
- Fixtures load only in development and tests; shared types moved to `src/lib/public-content.ts`. Production without a database configuration answers 503.
- Source metadata: author biography, original title, book description, cited editions, edition publisher and date and standalone source dates are now public; BCE and one-sided years display correctly. Admin forms already held every field.
- Policy pages: footer Contact link when an address is configured; the suggestion notice no longer says "yet". Unused Phase 07 variables removed from `.env.example`.
- Verification: type check and lint clean; 274 unit tests; 99 browser tests (includes the build); no fixture text in the production bundle; `git diff --check`.
- Read-only HTTP check of a Node-adapter production build against the configured project (stand-in `SITE_URL`): status codes and tags as expected; all 7 sitemap addresses returned 200, indexable, canonical matching. Run before the browser test file and documents were added; no application code changed afterwards.
- Not verified: author, book and topic detail pages on the configured project (none public; covered by a browser test with substitute data, so their new database reads have only been type-checked); the Playwright `e2e/` specs; the Cloudflare runtime; external structured-data or social-preview validators.
- Two test passages are public on the configured project (`/excerpts/test`, `/excerpts/scheduling-test`) and appear in the sitemap. They were not changed.
- Follow-up (approved): removed the "Suggest" menu item and the `/suggest` page, which now answers 404, and updated the instruction in `AGENTS.md`. The contact page and email are unchanged; no database record, table or migration changed.

### Sitemap performance and large-archive limits
- Hosted, 2 passages: median 276 ms (7 requests, from the device).
- Building only (synthetic rows on the device, no database): 5,000 passages, 6,534 addresses, 38 ms, 0.7 MB; 20,000 passages, 26,108 addresses, 63 ms, 2.7 MB.
- One file holds 50,000 addresses; 40,000 synthetic passages produced 52,208, and the sitemap then answers 503.
- Each request reads every public excerpt, source and relationship, 1,000 rows per database request: at least 8 requests, more as tables grow (`excerpt_topics` fastest). Nothing is cached.
- Database time at realistic and large sizes is unmeasured.

### Deferred to Phase 09 from Phase 08 (mandatory before launch)
- **Populated detail pages:** on the configured project, visit public author, book and topic pages with biographies, original titles, descriptions, editions, co-authors and several pages of passages. Their new database reads have only been type-checked. Check display, metadata, canonical URLs, JSON-LD and sitemap entries.
- **Overrides and exclusion on real data:** confirm saved SEO title and description overrides, and that draft, future-scheduled, unpublished and recycled content, and sources used only by it, appear in no metadata, structured data or sitemap.
- **Redirects:** change the slug of an isolated public test record and confirm the 301, the new canonical and sitemap address, and no redirect to non-public content.
- **Production configuration:** confirm the build has the permanent `SITE_URL`; on a production build with a missing or temporary one, confirm omitted addresses, no Share button, sitemap 503 and the logged error; without database configuration, confirm 503 and no fixtures.
- **Cloudflare runtime:** repeat status codes, headers, `robots.txt`, sitemap and JSON-LD under the Content Security Policy.
- **Browser specs:** run the Playwright `e2e/` specs, including the development fixture path, and check the CI result.
- **External validation:** validate structured data and social previews on the deployed site.
- **Sitemap performance:** time `/sitemap.xml` on a populated hosted archive and count its database requests against the per-request subrequest limit of the chosen Cloudflare plan.
- **Sitemap size:** add a sitemap index before the archive can reach 50,000 addresses (needs approval).
- **Test content:** `/excerpts/test` and `/excerpts/scheduling-test` are public; remove or unpublish them with approval before launch.
- Records for these checks must be isolated test data created with approval; existing content is never deleted.

## Phase 09 comprehensive verification (in progress)
- Plan: `docs/phase09-verification-plan.md` (approved 3 December 2026). `project-plan.md` 3.6 removes Duplicate excerpt and the account/security page and makes the activity log read-only.
- Added `/admin/activity` (paginated, read-only; never reads metadata or the actor). Not yet opened with a real session.
- Migration `20261203090110_activity_retention.sql` (`pg_cron`, 365 days; operator-applied) with `supabase/tests/phase09_retention.sql`.

### Stage 1 — baseline and CI (done locally; CI unconfirmed until a push)
- Defect, High: public pages and sign-in scrolled sideways at 320px with doubled text (masthead, headings, directory rows, book profile). Fixed in `global.css`; the bottom bar now scales with text.
- Defect, Medium: the wordmark ran into the search button at 320px at normal size. Fixed.
- Defect, High: homepage passage links had `aria-label="Read passage by …"`, which replaced the passage text for screen readers. Removed.
- Stale tests: homepage author-link and menu locators; an outside-tap step that the later menu backdrop blocked. Rewritten with the same or stronger assertions; a 200% text spec was added.
- Weak test: a publication browser test could pass on the page's existing link. Scoped to the dialog.
- Passed: `check`, `lint`, `npm test` (278), `test:browser` (98, then the corrected file 17/17), `e2e/` specs (14, system Chromium, no database), all 21 migrations (22 in the repository since) and 18 SQL scripts on local PGlite (`pg_cron` stubbed).
- Secret scan: no credential or token in 34 commits or in the built bundle; hits are test dummies and placeholders. F6 (administrator UUID in history) accepted.
- Low, not changed: the menu backdrop is a second control named "Close menu". The CI-only flaky `/authors` overflow was not reproduced.

### Stage 2 — done (3 December 2026)
- Direct API check on the configured project passed: anonymous access (private data unreadable, public content limited to what is visible, writes and administrative functions refused) and fully authorized administrator reads.
- End to end against `npm run dev`: 01, 09, 10 anonymous (6) and 02, 07 signed in (23) passed, including the new activity page and 11 admin pages at 320px with doubled text. Two assertions that counted JSON-LD data blocks as inline scripts were narrowed.
- Accessibility pass on 18 public and sign-in routes (fixture server): six widths, both themes, doubled text, names, targets, contrast, keyboard order, reduced motion. Fixed: homepage had no `h1` (Low); footer, wordmark and some text links were under 44px (Medium). Remaining: the decorative, hidden quotation mark's contrast (exempt).
- No public author, book or topic exists on the configured project; those paths wait for Stage 6.

### Stage 3 — access checks passed; items remaining
- Defect, High: an administrator session that had ended (idle limit or sign-out) could be re-established; the 12-hour limit held. Reproduced on a local database. Fix prepared in migration `20261203090210_admin_session_no_revival.sql`, with a rolled-back SQL check; the sign-in page returns to login for an ended session. Operator-confirmed applied; at the time not yet verified on the live project.
- The session tooling gained checks for accounts without full administrator authorization.
- Operator-run against the configured project (3 December 2026), all PASS: anonymous, administrator without the second factor, and non-administrator access was refused for administration, private data and writes; fully authorized administrator reads passed. The non-administrator was tested without a second factor; the non-administrator with a second factor is covered by SQL role checks only.
- Not confirmed: deletion of the temporary non-administrator account.
- Remaining at the time (current status in the 5 December section): the two rollback scripts on the configured project; live verification that an ended session stays ended; live idle expiry; the sign-out warning (no automated test existed); the authentication provider's rate limits to be recorded. The 12-hour limit is covered by the SQL check.

## Phase 06.4 excerpt-to-image (awaiting review)
- Create image on the public reading view only: `src/lib/quote-image/`, lazy-loaded; no dependency, migration or CSP change.
- Watermark is on by default and removable (added at implementation; `project-plan.md` 3.7 does not yet mention that it is optional).
- Verified 3 December 2026: lint, type check, build, 9 image and 7 reader unit tests, 14 image and reader browser tests (system Chromium), and a dev-server check on the two public passages. Review images: `.verification/review-06-4/`.
- Rounded corners hold less text (about 600 characters in a square, against 850).
- Not verified: Android device, real share sheet and downloads, screen reader.

## Reading view refinement (3 December 2026, awaiting review)
- The toolbar follows the passage as icon controls; text-size controls moved with it. Title, attribution, breadcrumbs, source details and related passages are quieter than the passage.
- Missing author or source renders nothing on the reading view, including its related passages. Directories and homepage are unchanged. `project-plan.md` 14.2 still says to display "Unknown author/Unknown source"; not edited.
- Passed: check, lint, build, 5 focused unit files, browser tests (reading page, reader, image, SEO), reader end-to-end (read-only). Not run: `e2e/` specs, 09-discovery, Android.

## Phase 06.4 and reading refinements, final policy (3 December 2026, awaiting Android review)
- Plan 3.8: images only up to 1,000 characters; passage selection removed. Copy takes the passage text only and confirms on its button. Missing author or source renders nothing on every public page. The footer is compact and darker (the footer was removed on 5 December 2026; see below).
- Fixed: at large text sizes the pinned image preview covered the dialog's controls and was cut off on wide layouts.
- Earlier entries above about passage selection, rounded-corner capacity, attributed copy and "plan 14.2" are superseded.
- Not run: Android, `e2e/` specs, `09-discovery`.

## Footer position and colour (4 December 2026; superseded)
- Superseded on 5 December 2026: the footer was removed (see "Site footer removal"). The entries below are historical.
- Public pages are a full-height flex column, so the footer rests at the foot of short pages and follows long ones, just above the bottom navigation. Signed in on a phone, the Compose button's room moved inside the footer; at 600 to 639px the bar no longer covers it.
- Footer colour uses approved design tokens only (5 December 2026): the light theme's ink value as the ground in both themes, with canvas and surface text in light mode and ink and muted text in dark mode. This replaces the earlier cool slate values added beside the tokens; light mode is now noticeably darker. Targeted footer browser checks passed on 5 December.
- Verified: new `harness/footer.browser.ts`, public browser suites, a one-off check that header and content positions were unchanged. Not run: Android.

## Site footer removal (5 December 2026)
- `project-plan.md` 3.9: the site footer is removed from all pages, with the styles that existed only for it. About, Editorial policy and Privacy (and Contact when configured) remain in the menu. The header, menu and mobile bottom navigation are unchanged.
- The admin "Footer text" setting and its preview remain; the text is no longer shown publicly.
- Verified in an isolated copy without a database: lint, type check, 294 unit tests, build, and the footer-absence, reading-page and phone-navigation browser tests. Not run: `e2e/` specs, the authenticated settings suite, Android.

## Header search and Excerpts archive layout (5 December 2026, awaiting Android review)
- `project-plan.md` 3.9: the header search icon opens a field inside the header (`public/scripts/search.js`); ×, the icon or Escape closes it. Without JavaScript the icon remains a link to `/search`. The header menu and mobile bottom navigation are unchanged.
- The search fields on `/excerpts` and `/search` are removed; filters, sorting and the random link remain. Searches go to `/search` with `q`; from `/excerpts` or `/search` the active filters and sort order are kept. Unapplied filter choices are not sent. Existing `/excerpts?q=` addresses still work.
- Phones (below 640px), `/excerpts` only: compact heading, description, sort row and count; Filters and the random link share a row. At 360×740 with sample data the first passage text moved from 555px to 337px from the top.
- Verified in an isolated copy without a database: build, type check, lint, 294 unit tests, search, homepage, reading-page, footer-absence and phone-navigation browser tests, and temporary layout checks from 320px to 1280px.
- Open: at 640px with doubled text the desktop navigation links make pages scroll sideways (present without the search row). Not run: `e2e/` specs, authenticated suites, Android.

## Site-wide search and directory search fields (5 December 2026, awaiting Android review)
- `project-plan.md` 3.10. Authors, Bookshelf and Topics no longer show a search field (superseding the directory filtering recorded earlier). `DirectorySearch.astro` is kept but unused, so its live-filter browser test is skipped. Authors and Bookshelf are compacted below 640px; a `?q=` directory address still filters and offers "Clear filter".
- `/search?q=` shows Excerpts (existing search, unchanged), Authors, Books, Topics and Information pages, each with a count (`src/lib/site-search.ts`). All reads use the anonymous client under existing row-level security. No migration, schema or dependency change.
- Limits: excerpt body text matches whole words only (partial matching there needs a change to the database search function); 20 results per other group, without paging; at most 8 words; books found through an author's name are capped at 200 for each word.
- Verified in an isolated copy: build, type check, lint, 301 unit tests, and search, phone-navigation, footer-absence, SEO and reader browser tests with sample data. Read-only checks against the configured project: punctuation and operator queries returned without errors, and filter escaping matched the public passages. It held 2 public passages and no public authors, books or topics, so those three groups are not verified against real data.
- Not run: `e2e/` specs, authenticated suites, Android.

## Information pages (4 December 2026, awaiting review)
- Built-in About, Editorial policy and Privacy text rewritten for readers (`src/lib/site-settings.ts`). Administrator operations removed; search words, on-device images and the sign-in page's cookie are disclosed; no retention period is claimed. Contact sentences appear only when an address is set.
- Text saved in Settings still takes precedence. Revisit the privacy text when hosting or contact arrangements change, and confirm log retention with the providers before launch.

## Phase 09 continuation (4 December 2026)
- Full check-by-check results, defects, blockers and operator actions: `docs/phase09-verification-report.md`. Phase 09 is not complete.
- Passed live: idle expiry and no revival (the Stage 3 session fix), mutating suites 03-06 and 08, new suites 11 (populated pages, visibility, bulk) and 12 (concurrency, one session).
- Fixed: passage-card labels that hid text from screen readers (High); missing cache and security headers on redirects, refusals and 404 (Medium).
- Pending operator: redirect-row cleanup, hosted SQL scripts, rate limits, two sign-ins, backup drill, Android.

## Phase 09 verification (5 December 2026)
- Hosted database, operator-run: `phase04_8_manual.sql` (both leftover counts zero), the retention check (no test entries left behind) and the session-expiry check (no test sessions left behind) passed. All 22 migrations are recorded and match the 22 repository files.
- Migration rollback procedures were not independently tested; the three scripts above verify behaviour and end in `ROLLBACK`.
- Isolated working-tree copy: `npm ci`, `check` (0 diagnostics), `lint`, `npm test` (294 tests, 42 files) and `npm run build` passed. No database was configured and `SITE_URL` was a localhost stand-in, so these do not exercise Supabase, sign-in or real content. The Cloudflare Worker runtime itself was not executed. Browser tests were not rerun.
- Dependency audit (read-only; full detail in the report): npm lists 5 affected packages (1 low, 4 high) from two advisories.
  - High, GHSA-37g9-w4hg-h9qr, `ws` `>=8.0.0 <8.23.0` (installed 8.22.0 and 8.21.0). The four high entries (`ws`, `miniflare`, `wrangler`, `@cloudflare/vite-plugin`) are this one advisory reached through several paths, not four independent vulnerabilities.
  - Paths: `@astrojs/cloudflare` → `@cloudflare/vite-plugin` → `ws`, also through `miniflare` and through `wrangler` 4.168.0 → `miniflare`; and direct development dependency `wrangler` 4.169.1 → `miniflare` → `ws`.
  - Low, GHSA-3924-r96c-gp9w, `minimatch` `>=11.0.6 <=11.0.9` (installed 11.0.9): separate, development only, `eslint` → `minimatch`.
  - Exposure of the deployed application is unverified; the known findings are primarily associated with development and build tooling. npm's dependency-tree classification (`--omit=dev` still lists the four high entries) is not confirmed exposure.
  - None of these packages appears among the sources of the 107 inspected build source maps. This does not prove the Cloudflare Worker is free of runtime exposure, and the Cloudflare runtime has not been executed or verified.
  - Possible remediation, not applied or tested: `wrangler` 4.171.0 and the available `@cloudflare/vite-plugin` fix; needs separate approval.
- Local E2E specs: 14/14 passed on an isolated copy of the uncommitted working tree (fixtures without a database, system Chromium, one worker, no retries). This is not a CI pass.
- GitHub Actions: the latest run (`5d91cf5`, 3 December) failed with three E2E failures and one flaky test. Local fixes are neither committed nor pushed; details are in the report.
- Backups: the CLI listed no physical backup and showed point-in-time recovery disabled. Dashboard retention is unconfirmed and no restore has been tried, so recovery is unverified.
- Deferred and not to be run: sign-out verification. Unverified: concurrent homepage and settings saves, and search during a name edit.
- `project-plan.md` 3.8 is approved. Phase 09 is not complete.

## Image text, archive previews and Homepage Manager (5 December 2026, awaiting Android review)
- Homepage passages show a three-line preview with "See more"; `/excerpts` cards now do the same. The card opens the passage; author and book links keep their own destinations; "Open passage" is removed there (`/search` is unchanged).
- Create image: editable image-only text (the passage is unchanged), × button, closes on an outside press, no flicker on design changes, keyboard-aware layout, status line below the buttons.
- Admin heading and menu label are "Homepage Manager" (route unchanged); its buttons have shade, edge and hover, focus, pressed and disabled states. Fixed: the publish button was unreadable while pressed and looked enabled while disabled.
- Open: `project-plan.md` and `AGENTS.md` do not record the previews or editable image text; `AGENTS.md` still says never to truncate homepage excerpts. Needs approval.
- Verified on the working tree: `check`, `lint`, `npm test` (301), `build`, `git diff --check`, and all browser files in groups (system Chromium, sample data). Not run: `e2e/` specs, authenticated suites, Android.

## Previews on every passage list; author name with edited image text (5 December 2026, awaiting Android review)
- Every public passage card now has the three-line preview and opens its passage: also search results, topic, author and book pages, the Bookshelf, related passages and My Commonplace (superseding "`/search` is unchanged" above). "Open passage" is removed. Preview behaviour moved to `src/lib/preview-text.ts`.
- Create image: editing the text leaves the author out unless "Keep author name" is ticked; every further edit clears the tick. Text restored exactly to the passage shows the author again, with no checkbox.
- Open: the `project-plan.md` and `AGENTS.md` conflict noted above now covers all passage lists.
- Verified: `check`, `lint`, `npm test` (301), `build`, `git diff --check`, all 19 browser files in groups (168 passed, 1 skipped; system Chromium, substitute data). Not run: `e2e/` specs, authenticated suites (09 and 10 updated for the new card link), Android.

## Kept author choice, image dialog and excerpt header (5 December 2026, awaiting Android review)
- "Keep author name" is no longer cleared by typing (superseding the entry above); only the reader changes it, and it is remembered if the text is restored and edited again. The checkbox is smaller, and the sentence under the editor about image-only edits is removed.
- Excerpt page: compact header with author, work and small topic pills in a wrapping row; from 1024px "Source details" stands beside the passage.
- Verified: `check`, `lint`, `npm test` (301), `build`, `git diff --check`; all 19 browser files run singly (the files rendering the excerpt page were rerun after the last stylesheet change); read-only dev-server check of three public passages at 360, 740 and 1280px. Not run: `e2e/` specs, authenticated suites, Android, a real share sheet.

## Create Image page, Bookshelf and plain directory headings (6 December 2026, awaiting Android review)
- New public page `/create-image`, last in the primary navigation (the bottom bar reads "Create"; its accessible name is "Create Image") and in the sitemap. It shares the dialog's editor (`mountQuoteEditor`); empty text, no author, nothing sent or stored.
- `/books` lists books only (superseding the preview cards recorded above) and no longer loads preview passages. Book, author and topic pages keep theirs.
- Content totals are removed from the Excerpts archive, directories and author pages; search and My Commonplace keep theirs. "Archive", "Directory" and "Topics" eyebrows are removed; the Topics heading is "Topics". Detail-page type labels are kept.
- Open: `project-plan.md` does not record the page or the sixth navigation item; needs approval to edit.
- Verified: `check`, `lint`, `npm test` (301), `build`, `git diff --check`, all 20 browser files run singly (sample data), read-only dev-server page checks. Not run: `e2e/` specs, authenticated suites (07 and 09 updated), Android, a real share sheet.

## Public page performance and blank image preview (6 December 2026, awaiting review)
- Cause of multi-second stalls on the development device: its resolver delays or fails paired IPv4/IPv6 lookups (`EAI_AGAIN`); IPv4-only lookups did not stall. Not fixed by application changes. The library's 1/2/4s retries added to it.
- Passage sets and Bookshelf load with embedded queries (row-level security unchanged); site settings load once, beside page data. Requests per page: home 8 to 5, excerpts 9 to 6, passage 14 to 9. Old and new builds rendered 16 pages identically.
- Public reads: up to four attempts with short pauses, none started after 12s, 15s limit per attempt. Administrator and sign-in requests are unchanged.
- `/create-image` shows the chosen design bare while there is no usable text; the passage dialog is unchanged.
- Verified: `check`, `lint`, `npm test` (309), `build`, `git diff --check`, 20 browser files (175 passed, 1 skipped). Not run: `e2e/` specs, authenticated suites, Android, production (nothing deployed).
- Open: detail pages answer a generic 500 when the database is unreachable; search still makes 11 requests with some repeats.

## Phase 09 separate-session concurrency (6 December 2026)
- The mandatory separate-session check is complete. Two administrator accounts were signed in separately (both AAL2, different user and session ids, verified before each run). Details and logs: `docs/phase09-verification-report.md`, section "Separate-session concurrency".
- `p09-sep1`: 6 of 7 passed. Scenario 4 failed because the test reused one operation identifier from two administrators; the database correctly refused it (`22023`) and deleted nothing extra. Test-design flaw, not a defect.
- Scenario 4 of `harness/e2e/12-concurrency.e2e.ts` was corrected (each administrator's own identifier; own retry repeats the original result; cross-administrator reuse is refused; final state always asserted). `p09-sep2`: **7 of 7 passed**. No deadlock; delete-versus-restore outcomes vary run to run and are always whole.
- Independent read-only cleanup check: nothing carrying `E2E-p09-sep` remains (topics, authors, books, editions, excerpts, working drafts, redirects, revisions); positive control matched the six known older redirect rows. Limits: marker-based only; audit entries and revision numbers remain; no pre-run baseline for the older `test*` slugs, working drafts and binned excerpts.
- Limitations of the suite: one execution per scenario; administrator 2 won scenario 4 (other direction untested); loser's error code not pinned; winners not logged in scenarios 1, 5, 7. Low, undecided: single deletion accepts another administrator's operation identifier; bulk deletion refuses it.
- Completion estimate about 50% (15 of 49 requirement rows strictly verified); the earlier 60–65% was too generous. Still open in Stage 5: second-device editing, concurrent homepage and settings saves, search during a name edit.
- Not changed: application code, migrations, database records, Git state. Nothing staged or committed.

## Phase 09 navigation flicker (6 December 2026)
- Reproduced and fixed the public-page header flicker: full-document navigation drew the header in the fallback face and resized it when the web font loaded (wordmark -12px mobile, -21px desktop, header +1px). Fix: preload Source Serif 4 regular and semibold in `src/layouts/BaseLayout.astro`. Regression test `harness/nav-stability.browser.ts`. Details: `docs/phase09-verification-report.md`.
- Verified: check, lint, npm test (349), build, git diff --check, browser suite (178 passed, 1 skipped). Not run: Firefox/WebKit, on-device Android.
- Other Phase 09 items are unchanged and still open; Phase 09 is not complete. Nothing staged or committed.

## Phase 09 dynamic informational pages and readiness (6 December 2026, awaiting review)
- Informational pages are managed at `/admin/pages` (list with publish/unpublish, hide/restore, up/down order and typed-confirmation delete), `/admin/pages/new` and `/admin/pages/<slug>` (title, address, text, search title and description). The existing `pages` table is reused. About, Editorial policy, Privacy and Contact are ordinary pages with identical rules: each can be edited, renamed (the old address redirects), published, unpublished, hidden, restored, reordered and deleted. Nothing is protected except the application's own routes: Search, My Commonplace, Random passage and Appearance (code, never rows), the main navigation (a different table, never touched) and route or file names, reserved in both `src/lib/info-pages.ts` and the database.
- All informational pages are served by `src/pages/[slug].astro`; the four static page routes were removed. Missing, unpublished, hidden and deleted pages answer 404; a renamed address redirects (301) only while its target is public. Without a readable database the four built-in texts still show.
- The Utilities menu is built from published, visible pages in saved order. Contact is an ordinary entry: only its own published and hidden state decide whether it is listed; clearing the contact email does not remove it. It never claims an address that is not configured, and while it has neither an address nor text it is `noindex, follow` and left out of the sitemap (`isIndexablePage`). Site search reads the pages the database returns; `/admin/settings` page sections tolerate a renamed or deleted page and point to Pages.
- Migration `supabase/migrations/20261206100110_informational_pages.sql` is PREPARED, NOT APPLIED. It has no protected column or per-page rule; it adds publish, hide and position columns, address format and reserved-address checks, an end-of-list trigger, redirect handling for renames, deletes and reused addresses, public reads limited to published and visible pages, and `admin_move_info_page`. The rollback-wrapped `supabase/tests/phase09_info_pages.sql` (needs the administrator UUID) passes on a local PGlite, with mutation checks. PGlite is real PostgreSQL but not Supabase: it has stubbed auth functions and roles, so live compatibility is unverified.
- `/create-image` is `noindex, follow` with no canonical, and not in the sitemap.
- Default site description and About/Editorial copy changed in code. The stored production description (`site_settings.description`, id 1; Admin → Settings → Site details) still has the old text: owner action.
- Cross-browser: `HARNESS_BROWSER` selects the engine in the harness; Playwright has firefox, webkit and webkit-phone projects; CI has a chromium/firefox/webkit matrix job (also runnable by hand through `workflow_dispatch`). None of it has run: Firefox and WebKit do not run on this device. Playwright WebKit is not iPhone Safari.
- Not done: applying the migration, any production read or write, the authenticated live suites, TalkBack, real-device Safari, sign-out verification, restore drill. Phase 09 is not complete. Nothing staged or committed.

## Independent deletion and recycle bin (7 December 2026, awaiting review)
- Every record (author, book, edition, topic, excerpt) is recycled, restored and permanently deleted on its own. Nothing is blocked by, or deletes, a record that refers to it. Migration `supabase/migrations/20261207100110_independent_deletion.sql` is PREPARED, NOT APPLIED to any hosted database.
- Database: restrictive foreign keys became `ON DELETE SET NULL` (editions.book_id is now nullable); only link rows cascade. New `recycled_links` remembers released links so a restore relinks only what still exists. Bulk recycle/restore/purge process each record in its own sub-transaction and return `{processed, skipped, repeated}`; stale or ineligible records are skipped with a reason.
- App: confirmation only for permanent deletion (typed DELETE); batch results list skipped records; lists refresh and selections clear; editions can be bulk-recycled; blocker messaging removed.
- Verified: check, lint, build, unit tests (468), DB script on PGlite (`supabase/tests/independent_deletion.sql`), Chromium browser files `deletion` and `bulk`. Updated old tests that asserted blocking; live e2e specs (03, 08) edited but NOT run. Not run: Firefox/WebKit, hosted DB, all other browser files this session.
- Nothing staged or committed.

## Deployment preparation (7 December 2026)
- Migration `20261207100110_independent_deletion.sql` is APPLIED to the hosted project and `supabase/tests/independent_deletion.sql` passed there (both reported by the owner). This supersedes "PREPARED, NOT APPLIED" above. Do not edit that migration again.
- That SQL script must not create tables: the hosted SQL Editor appends row-level-security statements after the final rollback.
- Pages and Settings no longer duplicate each other: Settings holds site details only; all informational page text is edited under `/admin/pages` (now with preview and save confirmation). Old `?section=` links redirect to Pages.
- Added a self-contained `500` page; `debug/` is ignored by Git.
- Not run: authenticated live suites, public Playwright suite (a dev server was already running), Firefox/WebKit, real devices. Nothing committed or deployed.

## Production configuration and pre-deployment fixes (8 December 2026, awaiting review)
This section supersedes earlier statements about what has been applied, run, configured or required.

### Decisions (operator)
- Recycling an author leaves their published excerpts published without that attribution; restoring puts valid attribution back; permanent deletion leaves them published without it. No book or excerpt is deleted or unpublished.
- Chromium is the only browser used for release verification. Firefox and WebKit are excluded from the testing requirements. `.github/workflows/ci.yml` still runs them in its `browsers` job; it has not been changed.

### Fixes completed (in the working tree)
- Administrator sign-in cookies: HttpOnly, SameSite=Lax, Secure in production, 12 hours (the database session limit) instead of 400 days.
- Sign-out: the app's fetch wrapper turned Supabase's 204 reply into an error, so sign-in cookies were never cleared. Fixed.
- Drafts naming recycled or permanently deleted authors, books, topics or editions, and missing authors in recycled-book history: fixed by migration `20261208100110`. History entries already written without authors are not repaired.

### Migration state
| Migration | Prepared | Tested locally | Applied to production |
|---|---|---|---|
| `20261207100110_independent_deletion` | yes | yes | yes (operator-reported; its SQL script passed there) |
| `20261208100110_draft_references_and_book_history` | yes | yes | **no** |

Applying `20261208100110` changes stored data once: draft references to removed sources are emptied, and recycled ones are remembered in `recycled_links`. No excerpt row is changed.

### Deployment configuration (not deployed)
- Cloudflare Worker `the-commonplace`, `wrangler.jsonc`: compatibility date 2026-11-23; custom domain `digitalcommonplace.com`; `workers_dev` on as a fallback; observability on; KV binding `SESSION` -> `THECOMMONPLACE_SESSIONS` (`8fd6a6550c3e49a48dcdb0616fe9c41c`). Preview versions have no namespace ID.
- `.env.production` (public values only): `SITE_URL=https://digitalcommonplace.com`. `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_PUBLISHABLE_KEY` are fixed at build time from the local environment; the Worker needs no variables or secrets.
- Commands: `npm run deploy:dry-run`, `npm run deploy` (builds, then Wrangler; runs no tests). `build` sets `CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false` so `.env` is neither copied into `dist/` nor allowed to override `.env.production`. `.dev.vars` is ignored by Git.

### Verified locally (8 December 2026)
- Check, lint, unit tests (484), production build, Wrangler dry run.
- Chromium: component harness 221 passed, 1 skipped (25 files); public Playwright suite 14 passed.
- Database, on in-memory PostgreSQL with stand-in sign-in (not Supabase): all migrations from empty; `draft_references.sql` and `independent_deletion.sql` pass. Seven older scripts fail the same way with and without the new migration (`phase04_2`, `04_7`, `04_8`, `05_bulk_purge` expect superseded deletion rules; `phase04_3`, `06_1`, `09_retention` need hosted-only objects or grants).

### NOT verified in production
- `20261208100110` and its SQL script on Supabase.
- The deployed site: nothing is deployed, and the Cloudflare Workers runtime cannot run on this device.
- Sign-in, MFA, session refresh, sign-out cookie removal and password recovery against the real service; the signed-in browser suites.
- Custom domain attachment, Supabase Auth URL and email-template settings, real devices, backup restore drill.
- CI for the current working tree: nothing is committed or pushed.

### Known limitations (from review of `20261208100110`)
- A reference removed from a draft is not announced; the field is simply empty.
- A draft published while its source is recycled, where the excerpt was never explicitly saved with that source, does not regain it on restore.
- If a source was named only by a draft, an editor opened while it was recycled can, on its next save, empty the reference that restoring had just put back.
- Restoring can put an edition into a draft without checking that the edition still belongs to the draft's book; saving or publishing would then be refused until the edition is changed.
- A source removed other than through the application (no `recycle.purged` record) is still refused.
- Homepage placements removed by recycling are not put back by restoring.

### Before deploying
1. Take and verify a backup. Apply `20261208100110`, then run `supabase/tests/draft_references.sql` once, as a whole file.
2. Supabase Authentication: Site URL `https://digitalcommonplace.com`; allow `https://digitalcommonplace.com/admin/recovery/callback`; recovery template as in `docs/supabase-phase03.md`.
3. Commit, push and get CI passing. Nothing is staged, committed or deployed.

## Attribution, Chromium CI, dependencies, backup review and sign-in tests (8 December 2026, awaiting review)
This section supersedes the section above where they differ.

### Completed (working tree only; nothing staged, committed or deployed)
- Attribution: an excerpt is attributed only to its own author. Application code, sitemap and tests changed. An excerpt has a single `author_id`; there are no multiple direct authors.
- CI: Chromium only. Job `verify`: check, lint, unit tests, build, public end-to-end, sign-in end-to-end. Job `components`: component tests. This replaces the `browsers` job mentioned above. CI has not run on these changes.
- Dependencies: `ws` pinned to 8.23.1 by an override (GHSA-37g9-w4hg-h9qr; 4 high entries cleared). `ws` reached the project only through development and deploy tooling; no ws server code was found in the built Worker. One low advisory remains: `minimatch` (GHSA-3924-r96c-gp9w), used by lint tooling only.
- Sign-in tests: `npm run test:e2e:signin`, 15 Chromium tests against a stand-in for Supabase.

### Pending
| Item | State |
|---|---|
| `20261209100110_direct_excerpt_attribution` | applied (operator-reported; see below). `supabase/tests/direct_attribution.sql` not run on Supabase |
| `20261208100110` | NOT applied |
| Published excerpts relying on book authorship | will show no author; not counted or changed |
| Backup | contents reviewed from the scripts; see "Backups and recovery" in `docs/supabase-phase03.md`. No run log or Drive file inspected; no restore drill |
| Sign-in against real Supabase (password, TOTP, session limits, recovery email, RLS) | NOT verified |
| Older checks expecting inherited co-authors (`phase05_1`, `phase06_1` SQL; `harness/e2e/11-phase09.e2e.ts`) | not updated |

### Incident: live signed-in suite run by mistake
While adding the sign-in tests, `npm run test:e2e:auth` (the live suite) was run once against the development server and the configured Supabase project, contrary to the operator's instruction. The mutation and sign-out variables were unset: 19 passed, 5 failed, 53 skipped. The saved session was used and re-saved. Expected effects on the project: session activity timestamps and token refresh, reads, one content export (deleted from disk after being read by the test) and one unsaved settings preview. No create, update or delete test ran. This is not counted as verification of anything.

### Verified locally (8 December 2026, after the changes above)
Check (0 errors), lint, unit tests 494/494 (53 files), production build, Wrangler dry run, Chromium component tests 221 passed and 1 skipped (25 files), public end-to-end 14/14, sign-in end-to-end 15/15. None of this is production verification.

## Restore corrections 1–4 (8 December 2026, approved; awaiting review)
- Implemented in `scripts/restore-guard.mjs` and `scripts/backup.mjs` (restore path only). Item 5 (security fingerprint in the manifest) is not implemented.
- Tested with stand-in tools and synthetic dumps; the generated SQL was also run on an in-memory PostgreSQL engine. No Drive backup was opened and no Supabase restore was run, so recovery remains unverified.
- Open: see "Known gaps" under Backups and recovery in `docs/supabase-phase03.md`.
- `scripts/backup.mjs` now imports `scripts/restore-guard.mjs`: commit both together, or the weekly backup job fails.

## Restore: default privileges, definition checks and engine tests (8 December 2026, awaiting review)
- A real `pg_dump` 17 with the backup's options writes `ALTER DEFAULT PRIVILEGES` for `supabase_admin` when such defaults exist, and the ordinary `postgres` role cannot run them. Restore now skips one only after finding the target identical.
- Added definition and privilege checks (`CPR06`, `CPR07`) and `tests/restore-engine.test.ts` with two pinned development dependencies (`@electric-sql/pglite` 0.4.6, `@electric-sql/pglite-tools` 0.3.6).
- No Drive backup was opened, no Supabase project was touched and no real restore was run.
- `package.json`, the lockfile and the new files must be committed together, or CI and the weekly backup job fail.

## First restore drill on a hosted Supabase project (8 December 2026)
- Backup `commonplace-20261206T090413Z-06f74967` (manual, from Google Drive): offline `verify` passed.
- Restored with the unchanged restore code into a temporary project (`gkyxomfbfopzfhfeoxnz`), which was then deleted. Production was not connected to.
- Matched the backup: 1510 rows in 24 tables (every value), 427 schema statements, 23 foreign keys with no orphans, 22 migration history rows.
- Needed afterwards: `notify pgrst, 'reload schema'`; until then the REST API answered `PGRST205` for every table. Not yet part of the restore code.
- Not tested: password and TOTP sign-in, the application against the restored project, applying later migrations (`20261206100110` onwards), the retention job, Dashboard settings.
- No weekly backup run exists yet; the first scheduled one is due Sunday 13 December 2026, 03:23 UTC.

## Direct excerpt attribution: correction before apply (8 December 2026, awaiting review)
- Fixed: `admin_save_homepage` skipped the author check for passages already in the author spotlight.
- Added: the migration refuses to apply, naming the excerpts, while the spotlight holds a passage that does not name its author. Remove them in the Homepage Manager, then apply. No data is removed by the migration.
- After apply, a saved spotlight passage that later loses its author blocks every homepage save until removed.
- Tested: `tests/direct-attribution-migration.test.ts` (PostgreSQL 17 engine, made-up content), which also runs `supabase/tests/direct_attribution.sql`. Not Supabase.
- Apply order: `20261208100110` (not applied), then `20261209100110`.
- Not updated: `phase05_1` and `phase06_1` SQL scripts and `harness/e2e/11-phase09.e2e.ts` still expect inherited co-authors.

## Direct attribution: application follow-up (8 December 2026, awaiting review)
- Operator reports `20261209100110` applied, with ledger, function definitions, security settings and index counts checked (0 eligible, 0 indexed excerpts). This replaces "NOT applied" in the section above.
- Author spotlight editor offers only authors a public passage names; the present choice stays listed.
- `phase05_1` and `phase06_1` SQL scripts and `harness/e2e/11-phase09.e2e.ts` now expect direct attribution. The two SQL scripts pass on the in-memory engine; the live suite was not run.

## Release branch prepared (8 December 2026)
- Local branch `release/production`: the earlier work in this file, committed by topic on top of the attribution commit. Not pushed, merged or deployed; the operator pushes.
- Operator confirms `20261208100110` and `20261209100110` are applied and verified. This replaces the "NOT applied" notes above. Production was not queried in preparing the branch.
- Fixed: an author's "public excerpts use this source" count now includes only excerpts naming the author; a co-author without one is still described as public through the book.
- Verified locally: check, lint, unit 552/552 (also on a clean export), build, deploy dry run, component tests 222 passed and 1 skipped, public end-to-end 14/14, sign-in end-to-end 15/15. Database and restore tests use an in-memory PostgreSQL 17, not Supabase. One low advisory (`minimatch`).
- Not run: the live signed-in suite (it changes real data), CI, and any check against production.
- Still open: restore does not yet run `notify pgrst, 'reload schema'`; password and TOTP sign-in on a restored project are untested.

## Homepage description and author lifespan — 20 December 2026
- The homepage description is the saved site description. The built-in text now describes the archive, and a saved copy of the original seed sentence is treated as not customised. No database change.
- The author lifespan label is generated from the years on save (`src/lib/lifespan.ts`); the manual field is gone from New and Edit Author. Stored labels are unchanged until a record is saved. A hand-written label on a record with no years is kept. No migration.
- "Create new author" (book and excerpt forms) takes birth and death years instead of a manual label.
- Admin creation and editing forms mark fields with "*" or "(Optional)" in place of instructional sentences; `harness/admin-labels.browser.ts` checks the markers against what each field requires (Settings is not covered).
- Not run: the Cloudflare runtime, the authenticated suite, and saving against the real database.
- Admin forms have tighter vertical spacing below 800px; required markers now match their labels. Awaiting an on-device check.
- Sign-in page: every failed attempt shows only "Invalid administrator credentials."; causes go to the development log. Status codes and authentication are unchanged. Other recovery and MFA pages still show development diagnostics.

## Reading page hybrid layout — 20 December 2026 (awaiting review)
- One centred 42rem column (breadcrumbs, placement note, reading view, related passages). The passage is always full width in it; the wide-screen source-details sidebar is gone.
- From 48rem: Editorial Context and Source Details side by side, and the publication facts may share the head's row. Below it they stack.
- Under 360px the controls keep one row by hiding the visible size number (still announced).
- Verified: check, lint, unit 573/573, build, `git diff --check`, component tests 225 passed and 1 skipped, public end-to-end 14/14 on built-in content (`.env` not loaded). Not run: sign-in end-to-end, live suite, a real device.

## Reading page final refinement — 20 December 2026 (awaiting review)
- Size bug: there was no CSS rule for the 18px choice, so it fell back to the screen default (22px below 640px). Added. Editorial Context no longer follows the size control; only the passage does.
- Passage on a sage tint; rule under the head removed; breadcrumbs on one line (current item cut short where needed).
- Verified: check, lint, unit 573/573, build, `git diff --check`, component tests 226 passed and 1 skipped, public end-to-end 14/14 on built-in content. Not run: sign-in end-to-end, live suite, a real device.
