# Phase 09 verification report

> **Note added 8 December 2026.** This document is kept as written. Since then, deletion became independent per record (no blocking by references; bulk actions are no longer all-or-nothing), and release verification uses Chromium only, so Firefox and WebKit are no longer requirements. Current rules: `project-plan.md` 3.11; current state: `PROGRESS.md`.

4 December 2026, updated 6 December 2026. Plan: `docs/phase09-verification-plan.md`. Code: uncommitted working tree on `5d91cf5`. Target: `npm run dev` on localhost with the configured Supabase project, unless stated. **Phase 09 is not complete.**

## Results

### Baseline and CI
| Check | Result | Evidence |
|---|---|---|
| Clean install (`npm ci`) | PASS (5 Dec, isolated copy) | 531 packages added; one deprecation warning (`node-domexception`); npm reported 5 vulnerabilities (1 low, 4 high) |
| Type check (`npm run check`) | PASS (5 Dec, isolated copy) | 252 files, 0 errors, warnings or hints |
| Lint (`npm run lint`) | PASS (5 Dec, isolated copy) | No problems with `--max-warnings=0` |
| Unit tests (`npm test`) | PASS (6 Dec, repository) | 309 passed (294/294, 42 files on 5 Dec in the isolated copy; later work added tests) |
| Production build (`npm run build`) | PASS (5 Dec, isolated copy) | `npm run build` passed in the isolated copy (Cloudflare adapter); the Cloudflare Worker runtime itself was not executed |
| `git diff --check` | PASS (5 Dec) | Run on the repository |
| Browser tests (system Chromium) | PASS (6 Dec) | 20 files, 175 passed, 1 skipped (122/122, 17 files on 4 Dec; later work added files and tests) |
| CI specs (`e2e/`), run locally | PASS locally (5 Dec); not a CI pass | 14/14 on an isolated copy of the working tree with its own `npm ci`, fixtures without a database, system Chromium, one worker, no retries |
| GitHub Actions | FAIL | Latest run `47059300409` on `5d91cf5` (3 Dec, read 5 Dec). The uncommitted working tree has not been run in CI |
| Firefox and WebKit | NOT RUN | CI runs Chromium only |
| Hosted migration records | PASS (5 Dec, operator) | All 22 recorded; they match the 22 repository migration files. Migration rollback procedures were not independently tested |
| Migrations and SQL scripts on local PostgreSQL | PASS (3 Dec) | 22 migrations, 19 scripts, `pg_cron` stubbed; SQL unchanged since |
| Secret scan | PASS | History (34 commits, 3 Dec; head unchanged); build 4 Dec; changed and untracked files 5 Dec |

Limits of the 5 December isolated-copy runs: the copy held the uncommitted working tree without `.env`, `.verification/`, `supabase/.temp/` or `design/template-mockups.png`; no database was configured and `SITE_URL` was a localhost stand-in, so nothing there exercised Supabase, sign-in or real content. They ran on Android/Alpine, not on a CI runner, and are not a CI pass. The browser tests were not rerun.

Separate-session concurrency (6 December) is recorded in its own section below.

Later on 5 December, bounded release-candidate corrections changed book pages, footer colours, comments, test fixtures and documentation. The full runs above predate them; only targeted checks were run afterwards.

### GitHub Actions run 47059300409
Check, lint, unit tests and build passed; `npm run test:e2e` had three failures and one flaky test. No fix is committed or pushed.

| Test | Known cause | Local fix |
|---|---|---|
| `admin-auth`: sign-in page at 200% text | Horizontal overflow | Layout change in `src/styles/global.css` |
| `homepage`: rendering | The "Emily Dickinson" link locator matched several links | Targets the author spotlight link |
| `homepage`: narrow navigation | The "Close menu" locator matched two elements | Targets the header menu toggle |
| `public-pages`: `/authors` (flaky) | `locator('h1')` matched five elements, apparently including development-toolbar headings | Looks for the `h1` inside `main`; the intermittent failure was not reproduced locally |

### Access, sessions and security
| Check | Result | Evidence |
|---|---|---|
| Anonymous direct API | PASS (3 Dec) | Private data unreadable; administrative functions and writes refused |
| Administrator AAL1 and non-administrator | PASS (3 Dec, operator) | Administration, private data and writes refused |
| Administrator AAL2 reads | PASS (3 Dec) | Direct API check |
| Non-administrator at AAL2 | NOT RUN live | SQL role checks only |
| 30-minute idle expiry, live | PASS | An idle session lost access to private data and administration |
| No revival of an idle session, live | PASS | The ended session could not be re-established |
| Sign-out revokes and cannot be revived, live | DEFERRED, NOT RUN | Test written, never run |
| Sign-out warning with unsent text | DEFERRED, NOT RUN | Same suite |
| 12-hour absolute limit | PASS locally and hosted | Rolled-back SQL check |
| Session-expiry SQL check on the project | PASS (5 Dec, operator) | No test sessions left behind |
| Public sign-up disabled | PASS | Confirmed in the authentication settings |
| Request forgery protection | PASS | Forged and unauthenticated requests refused |
| Security and cache headers | PASS after fix | See Defects |
| Sign-in rate limits | NOT RUN | The provider's limits are not yet reviewed; the application adds none of its own |

### Data integrity and workflows
| Check | Result | Evidence |
|---|---|---|
| Editorial workflows (`03`) | PASS | 14 passed first run; the 2 failing on a stale selector passed on rerun |
| Homepage, redirects (`04`); placement (`05`) | PASS | 6/6; 5/5 |
| Settings and pages (`06`); bulk deletion (`08`) | PASS | 5/5; 3/3 |
| Populated author, book, topic pages; SEO overrides | PASS (small scale) | `11`: co-authors, BCE year, biography, canonical, JSON-LD |
| Hidden content absent from pages, search, sitemap | PASS | `11`: draft, scheduled, unpublished, recycled |
| Slug change: 301, canonical, sitemap | PASS | `11` |
| Non-first co-author spotlight | PASS (homepage editor) | `11`; the placement page path NOT RUN |
| Bulk authors; bulk published and scheduled; select all within 100 | PASS | `11` |
| Refusal above 100 | PASS | Unit test `phase04-8-bulk` |
| Concurrent delete, restore, retry, publish | PASS, one session | `12`: 7/7, no deadlock, all-or-nothing |
| The same from **separate sessions** (mandatory) | PASS (6 Dec) | `12` with two AAL2 administrator sessions: `p09-sep2` 7/7; `p09-sep1` 6/7 with one test-design failure, corrected. See the section below |
| Second-device editing of one excerpt | NOT RUN | |
| Concurrent homepage and settings saves | NOT VERIFIED | In the plan (Stage 5); no case in `12` |
| Directory search while a related name is edited | NOT VERIFIED | In the plan (Stage 5); no case in `12` |
| `phase09_retention.sql` on the project (and the cron job) | PASS (5 Dec, operator) | `leftover_entries` = 0 |
| `phase04_8.sql` scheduled-recycle additions, hosted | PASS (5 Dec, operator) | Run as an untracked copy, `phase04_8_manual.sql`; both leftover counts zero |
| Earlier SQL rollback scripts, hosted | PASS | Operator-confirmed in phases 03–06 |

### Public site, accessibility, performance, deployment
| Check | Result | Evidence |
|---|---|---|
| Signed-in and anonymous read-only suites | PASS | 29/29; anonymous 6/6 rerun after the last change |
| Accessibility, 18 public and sign-in routes | PASS | Six widths, two themes, 200% text, keyboard; only the exempt decorative quotation mark |
| Production configuration | PASS | Node build: missing or temporary `SITE_URL` → no canonical, JSON-LD or Share, sitemap 503, logged; no database → 503, no fixtures |
| Cloudflare Workers runtime | NOT RUN | Build passes; `wrangler dev` fails on Android (`uv_interface_addresses` error 13) |
| Multi-batch "Load more", multi-page directories, hosted | NOT RUN | Needs the larger temporary dataset |
| Large-archive timing and export | NOT RUN hosted | `supabase/verification/phase09_scale.sql` proven locally at 500 rows |
| Sitemap time and request count, populated; sitemap index | NOT RUN | Index not built; the sitemap answers 503 beyond 50,000 addresses |
| Export download on Android; Android and TalkBack checklist | NOT RUN | |
| Backup availability and retention | CONFIRMED: none on the Free plan (6 Dec, operator, Dashboard) | No scheduled backups, no point-in-time recovery. The only recovery path is the weekly operator dump (`docs/supabase-phase03.md`, "Backups and recovery"). No dump has been taken yet |
| Backup tooling | IMPLEMENTED, TESTED AGAINST STAND-INS ONLY (6 Dec) | `scripts/backup-crypto.mjs`, `scripts/backup.mjs`, `tests/backup-scripts.test.ts` (40 tests). Two independent reviews (6 Dec) found issues, all addressed in code and tests, including a snapshot-parser and timeout round; the latest changes have not been re-reviewed and has not run against the real project. Not proven: real `pg_dump` output restoring, pooler snapshot export, `session_replication_role`, TOTP after restore |
| Backup restore drill | NOT RUN | Needs a real dump, a temporary second Supabase project and operator authorisation. A local PostgreSQL server cannot run on this device |
| External validators, Lighthouse, HSTS, Secure cookies | NOT RUN | Phase 10, needs the deployed site |

### Separate-session concurrency (6 December 2026)
Suite `harness/e2e/12-concurrency.e2e.ts`, run against `npm run dev` and the configured project with two separately captured administrator sessions (`e2e:session` and `e2e:session -- --second`). Before each run the two saved sessions were checked: both AAL2, `/api/admin/session` returned 200, different user ids and different session ids. Each run printed "two separate administrator sessions". Temporary topics and excerpts only, marker `E2E-<run id>`.

| Run | Result | Notes |
|---|---|---|
| `p09-sep1` | 6 of 7 passed | Scenario 4 failed: a test-design flaw, not a database fault. The test sent one operation identifier from both administrators; the bulk deletion binds an identifier to one administrator and one selection (`20261203060110_bulk_purge.sql`, `22023 operation identifier reused`). One administrator deleted the records once; nothing further was deleted. The final-state assertion did not run because the earlier assertion threw |
| `p09-sep2` | **7 of 7 passed** (136 s) | After the approved correction of scenario 4 only |

Scenarios, in `p09-sep2`: (1) two overlapping bulk deletions in opposite order, exactly one succeeds; (2) bulk delete against a single restore, restoration won, whole; (3) bulk restore against bulk delete, restoration won, whole; (4) two administrators with their own identifiers: administrator 2 won, the other was refused `40001` (serialization failure), the winner's own retry repeated the original result (`true`, 2), reuse of the winner's identifier by the other administrator was refused `22023`, and the refused administrator's own retry was still refused; state read after the overlap and after every retry (two topics gone, the third untouched); (5) single deletion, restoration and retry, deleted exactly once, retry reported as repeated; (6) excerpt delete against restore, deletion won; (7) two simultaneous publishes, published once, retry changed nothing. No deadlock or lock-timeout code (`40P01`, `55P03`, `57014`) appeared. Winner and loser vary between runs by design.

Only scenario 4 was edited (`12-concurrency.e2e.ts`; application code, migrations and database untouched). Logs are kept in the session scratchpad (`concurrency-p09-sep1.log`, `concurrency-p09-sep2.log`).

Independent cleanup check (read-only, administrator and anonymous access, after `p09-sep2`): no match for `E2E-p09-sep`, `e2e-p09-sep` (slugs) or `E2E-p09` in topic names and slugs, author names, book and edition titles, excerpt titles, bodies and slugs, working drafts (`snapshot->>title`, `snapshot->>body`; the table has `excerpt_id`, `snapshot`, `base_revision`, `draft_revision`, `updated_at`, `last_mutation_id`, no `body` column; an earlier query that guessed one failed with HTTP 400), redirects and content revisions. Positive control: the broader pattern matched the six known redirect rows from earlier runs. The run ledgers were gone. The audit log showed two actors and 22 topic creations and 4 excerpt drafts, consistent with two runs. Marked excerpts were not visible anonymously.

Limits: this proves absence of records carrying the marker only; audit entries and revision numbers remain by design; records that predate the runs (four `test*` slugs, four working drafts, four binned excerpts) could not be told apart from earlier data without a baseline; each scenario ran once per run; in scenario 4 administrator 2 won, so the other direction was not exercised; the loser's error code is not pinned; the winner is not logged in scenarios 1, 5 and 7; the scenario 7 retry uses side 0 with the winning identifier, so whether it crossed accounts is not recorded.
Inconsistency (Low, undecided): single permanent deletion accepted the same operation identifier from both administrators and reported a repeat, whereas bulk deletion refuses another administrator's identifier. Neither deletes anything extra.

Completion estimate (6 December): about **50%** of Phase 09 scope (verified 1 point, implemented-not-verified half a point, Phase 10 items excluded); 15 of 49 requirement rows strictly verified (previously 14). An earlier estimate of 60–65% was too generous. Still open: second-device editing of one excerpt, concurrent homepage and settings saves, search during a name edit, and everything listed under launch blockers in `docs/phase09-verification-report.md`.

## Dependency audit (5 December 2026)
`npm audit` and `npm audit --omit=dev`, read-only, in the isolated copy with a lockfile identical to the repository's. No fix was applied. **Current exposure of the deployed application is unverified.** The known findings are primarily associated with development and build tooling.

npm counts five affected packages (1 low, 4 high). They come from two advisories:

| Advisory | Package | Severity | Affected versions | Installed |
|---|---|---|---|---|
| [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr): memory exhaustion (denial of service) through unbounded automatic pong responses | `ws` | High (CVSS 7.5) | `>=8.0.0 <8.23.0` | 8.22.0 and 8.21.0 |
| [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w): prototype keys bypass cache-key weighting in the shared matcher cache | `minimatch` | Low (CVSS 3.7) | `>=11.0.6 <=11.0.9` | 11.0.9 |

**The four high-severity entries are one `ws` advisory reached through several dependency paths, not four independent vulnerabilities.** `minimatch` is a separate, low-severity finding in a development dependency.

| Entry | Installed | Classification in the dependency tree |
|---|---|---|
| `ws` | 8.22.0, 8.21.0 | Transitive; carries the advisory |
| `miniflare` | 5.20261123.1-beta, 5.20261127.1-beta | Transitive; listed because of `ws` |
| `wrangler` | 4.169.1, 4.168.0 | 4.169.1 is a direct development dependency (also a peer of `@astrojs/cloudflare`); 4.168.0 is transitive |
| `@cloudflare/vite-plugin` | 1.70.2 | Transitive through `@astrojs/cloudflare` |
| `minimatch` | 11.0.9 | Development only, through `eslint` |

Dependency paths:
- `@astrojs/cloudflare` → `@cloudflare/vite-plugin` → `ws` 8.22.0
- `@astrojs/cloudflare` → `@cloudflare/vite-plugin` → `miniflare` → `ws` 8.21.0
- `@astrojs/cloudflare` → `@cloudflare/vite-plugin` → `wrangler` 4.168.0 → `miniflare` → `ws` 8.21.0
- `wrangler` 4.169.1 → `miniflare` → `ws` 8.21.0
- `eslint` → `minimatch`

What this does and does not show:
- npm's classification describes the dependency tree, not what is deployed. `--omit=dev` still lists the four high entries because `@astrojs/cloudflare` is a production dependency. That is not confirmed exposure of the deployed application.
- None of the five packages appears among the sources of the 107 build source maps inspected. This does not prove that the Cloudflare Worker is free of runtime exposure.
- The Cloudflare runtime has not been executed or verified.

Possible remediation, **not applied and not tested**: npm suggests `wrangler` 4.171.0 (not a major upgrade) and reports that a fix is available for `@cloudflare/vite-plugin`. This would change `package-lock.json`, and `package.json` for `wrangler`; whether it clears every installed copy, and the `minimatch` finding, is unknown. It needs separate approval and a rerun of the checks.

## Defects
| Severity | Defect | State |
|---|---|---|
| High | Passage cards were labelled "Open passage…", replacing the passage text for screen readers | Fixed 4 Dec |
| Medium | Admin redirects and refusals lacked `private, no-store` and security headers; 404 lacked `no-store` | Fixed |
| Low | The API does not report an idle session as expired (the editor behaves correctly) | Open |
| Low | Menu backdrop is a second "Close menu" control | Open |
| Test only | Recycle-bin selector and privacy sentence were stale | Fixed |
| Test only | The `h1` locators in `e2e/` could also match development-toolbar headings | Fixed 5 Dec, not pushed |

## Deployment blockers
1. GitHub Actions has not passed on the current code (needs an approved commit and push).
2. ~~Separate-session concurrency~~ completed 6 December. Still open: second-device editing and sign-out checks (deferred).
3. Concurrent homepage and settings saves, and search during a name edit, are unverified.
4. No managed backup exists on the Free plan (confirmed). Weekly encrypted dump procedure and tools are ready but no dump has been taken and no restore drill has run.
5. Cloudflare runtime unverified.
6. Populated-archive checks: pagination, "Load more", sitemap, performance and export.
7. Android and TalkBack checklist.
8. Operator confirmations: rate limits, domain ownership, test passages.

Also still open: non-administrator AAL2 live, co-author spotlight through the placement page, Firefox and WebKit, and the Phase 10 checks above.

## Data left on the project
- Six redirect rows from test runs: `.verification/phase09-redirect-cleanup.sql` (exact identifiers; proven locally).
- `/excerpts/test` and `/excerpts/scheduling-test` are still public (to be unpublished, not deleted, at final cleanup).
- Seven non-public passages without a test marker were left untouched.
- Audit entries and revision numbers from test runs remain.
- No test excerpt, author, book, topic, edition or working draft remains (rechecked read-only on 6 December after `p09-sep1` and `p09-sep2`, working drafts included).

## Operator actions
1. SQL Editor: `.verification/phase09-redirect-cleanup.sql`.
2. SQL Editor: `supabase/verification/phase09_scale.sql`, then again with 20000. It ends in an error by design; send the "PHASE09 SCALE RESULTS" line.
3. Confirm the authentication provider's rate limits. (Backup plan confirmed 6 Dec: Free, no scheduled backups.)
3a. Backup workstream: supply the passphrase file and the session-pooler URL in your own terminal, authorise the first dump, then create a temporary drill project and authorise the restore drill.
4. ~~Provide two separate administrator sessions~~ done 6 December. Second-device editing of one excerpt still needs a second device.
5. Confirm the temporary non-administrator account is deleted.
6. Decide: may the populated dataset (about 110 temporary records) be created through direct database calls rather than the interface, which takes hours on this device?

Sign-out verification is deferred by the operator and must not be run until asked.

## Navigation flicker (6 December 2026)
- **Reproduced: yes.** Public pages are full-document loads (no view transitions, no client router). In Chromium, sampling the masthead on every frame after clicking Authors on the built pages showed the header drawn twice: first in the fallback serif, then resized when Source Serif 4 arrived. Mobile 360px: wordmark 225.3 to 213.2px wide, header 66.8 to 67.8px high. Desktop 1280px: 388.4 to 367.4px wide, 127.8 to 128.8px high. This happened even with no network delay.
- **Cause:** `font-display: swap` with fonts that were only requested after the stylesheet was parsed (no preload). Not the cause: scrollbar, theme (theme.js is a blocking head script), hydration, animations.
- **Fix:** `src/layouts/BaseLayout.astro` preloads the two faces the masthead and navigation use (Source Serif 4 regular and semibold). No JavaScript, no animation, no change to transitions or font loading rules.
- **After:** with the fonts available, the header has one box for every sampled frame on mobile and desktop. **Remaining limit:** with an artificial 250 ms font delay (a first visit on a slow link) one swap still occurs; that is inherent to `swap`, and later navigations use the cached files. Real-device and Safari/Firefox behaviour NOT RUN.
- **Regression test:** `harness/nav-stability.browser.ts` (3 tests, passing).
- **Gate:** `check` 0 errors, `lint`, `npm test` 349 passed (45 files), `build`, `git diff --check` clean; browser suite 21 files, 178 passed, 1 skipped.
- Not committed, pushed or deployed.

## Dynamic informational pages, SEO and readiness (6 December 2026)
- **Feature:** see the PROGRESS.md entry of the same date. The four seeded pages (About, Editorial policy, Privacy, Contact) follow the same rules as pages an administrator adds; only the application's routes and files are reserved.
- **Tests:**
  - `tests/phase09-info-pages.test.ts`: address rules and reserved-list parity with the migration, validation, every administrator operation, and the full lifecycle for each of the four seeded pages (edit, rename, publish, unpublish, hide, restore, move, delete, Utilities, direct access); Contact indexing rule; migration text checks (no per-page rule, no protected column).
  - `tests/phase09-sitemap-pages.test.ts`: sitemap from the database, Contact rule, built-in fallback only before the migration.
  - `tests/site-search.test.ts` additions and `tests/phase08-seo.test.ts` updates.
  - `harness/info-routes.browser.ts`: route level, for each seeded page: served; 404 when unpublished, hidden or deleted; 301 after rename while the target is public and 404 otherwise; application routes can never be claimed; the Utilities menu; Contact with and without an address.
  - `harness/info-pages.browser.ts`: page manager at 320px, delete only after typing DELETE, the seeded About page offered every action.
  - `supabase/tests/phase09_info_pages.sql`: database lifecycle for all four seeded pages, reserved addresses, RLS, anonymous, non-administrator and AAL1 denial. Passed on PGlite only.
  - `harness/e2e/06-settings.e2e.ts` updated (Contact stays after the email is cleared); it needs a live project and was not run.
- **Local read-only probes (dev server, before the final correction):** `/create-image` `noindex, follow` with no canonical; unknown and reserved addresses 404; sitemap without `/create-image`, `/search`, `/saved`, `/admin`. `/excerpts/test` and `/excerpts/scheduling-test` are in the sitemap (existing test content, left untouched, owner cleanup).
- **Admin security probes:** all `/admin/pages*` requests without a session redirect to login (303); a cross-origin POST is refused (403); admin responses are `private, no-store` and noindex; CSRF cookie HttpOnly, SameSite=Lax, Secure on https. AAL2, session expiry and RLS are covered by the existing suites and the SQL test, and were not re-run against production.
- **Configuration (presence only):** Supabase URL valid and matching the linked project; publishable key valid; `SITE_URL` in `.env` is a development value and must be the production origin in Cloudflare; `.env` git-ignored. Owner actions: production variables, backup, migration after review.
- **Backup risk:** the Free plan has no scheduled backups; take a manual dump (docs/supabase-phase03.md, Backups) before applying the migration or deploying. No restore drill was run.
- **Unverified:** Firefox and WebKit (CI only; run by a pull request, a push to main, or Run workflow on the Actions tab), TalkBack, real-device Safari, the live admin lifecycle against Supabase (needs the migration), the 13 authenticated suites in `harness/e2e/` and the `e2e/` Playwright specs.
