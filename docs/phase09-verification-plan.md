# Phase 09 verification plan

> **Note added 8 December 2026.** This document is kept as written. Since then, deletion became independent per record (no blocking by references; bulk actions are no longer all-or-nothing), and release verification uses Chromium only, so Firefox and WebKit are no longer requirements. Current rules: `project-plan.md` 3.11; current state: `PROGRESS.md`.

Status: **approved** (3 December 2026); execution recorded in `PROGRESS.md`. Scope baseline: `project-plan.md` 3.6.

Types: **A** automated (no account, no remote change) · **E** authenticated end-to-end on localhost · **M** manual by the operator · **X** external (hosted service, provider dashboard, deployed site). **†** changes remote data and needs approval.

## 0. Findings from planning (before any test run)

| # | Severity | Finding |
|---|----------|---------|
| F1 | High | GitHub Actions is failing. The latest run (`5d91cf5`) has 3 failed and 1 flaky Playwright specs; check, lint, unit tests and build passed on the runner (seen on `08e37a5`). Two failures are strict-mode locator clashes in `e2e/homepage.spec.ts` (likely stale specs). |
| F2 | High, unconfirmed | One of the three: `/admin/login` overflows horizontally at 320px with a 36px root font (200% zoom proxy). WCAG reflow. |
| F3 | High (missing scope) | No activity log view and no account/security page (plan §6, routes `/admin/activity`, `/admin/security` in §14.5). Not listed as removed in §16. |
| F4 | Medium (missing scope) | No excerpt **Duplicate** action (plan §6). |
| F5 | Medium (missing scope) | No scheduled retention job: audit 365 days, daily cleanup (§14.4). Needs a migration. |
| F6 | Low | An administrator Auth user UUID exists in earlier Git history, and the GitHub repository is public. A UUID is not a credential; access still needs password, TOTP and AAL2. No history rewrite proposed. |

| F7 | High | Found in Stage 3: an ended administrator session could be re-established. Fixed by migration `20261203090210` (operator-applied). Verified live for idle expiry (4 December); after sign-out not yet verified live. |

F3–F5 were found by source search.

Decisions: F1–F2 investigate and fix without weakening tests. F3 build a paginated read-only activity log; the account/security page is removed from scope. F4 Duplicate is removed from scope. F5 prepare the migration and stop for approval before applying. F6 accepted if the secret scan finds no credential or token.

Severity: **Critical** private data exposure, auth bypass, data loss or corruption · **High** an approved workflow or release gate fails, serious accessibility barrier · **Medium** degraded behaviour with a workaround · **Low** cosmetic or documentation. Critical and High block Phase 10. Medium is fixed or accepted by the operator. Low is recorded. Fixes stay inside approved scope, add one regression check each, and any migration is proposed separately.

## 1. Stages

### Stage 1 — Baseline and CI (A; no approval needed beyond starting)
- `check`, `lint`, `test`, `build`, `git diff --check`, `test:browser` once.
- Run `e2e/` specs on the system Chromium through a temporary scratchpad config, reproduce F1/F2, fix.
- All migrations (20 when this plan was written; 22 in the repository on 6 December) and every `supabase/tests/*.sql` on throwaway local PGlite (as in earlier phases).
- Secret scan of tracked files, history and the built client bundle (no service-role key, tokens or fixtures).
- CI result is confirmed only after an approved commit and push.

### Stage 2 — Anonymous and read-only checks (A, E)
| Area | Check | Reuse |
|------|-------|-------|
| Direct API | Anonymous access is limited to public content; writes and administrative functions are refused | extend the existing API verification script |
| Routes and headers | Administration refused without sign-in; request forgery protection and security headers | `01-anonymous`, unit tests |
| Public site | status codes, 404s, search/filter/sort, reader utilities, navigation | `07`, `09`, `10` |
| Administration | directories, export, editor, history, placement, settings | `02-readonly` |
| Accessibility | 320/360/390/430/768/1280, both themes, 200% zoom, reduced motion, keyboard order and traps, labels, contrast, 44px targets | one new harness pass over rendered routes; no new dependency |

### Stage 3 — Authorization and sessions (E, M)
- Accounts without full administrator authorization (non-administrator, or without the second factor) are refused by the application and the database. A temporary non-administrator account† is created for this and deleted straight after.
- Session expiry (idle and absolute limits), sign-out revocation and the unsent-text warning.
- Rate limiting: record the authentication provider's limits (X). The application adds none; there are no public write endpoints.
- Password recovery and MFA enrolment were operator-verified earlier. Repeat recovery once on the deployed origin in Phase 10, not here.

### Stage 4 — Mutating workflows† (E)
One approved batch, existing ledger, run identifiers `p09-*`:
- Existing `03` (includes the never-run excerpt recycle redirect, offline recovery, schedule coming due), `04`, `05`, `06`, `08`.
- Added to those files: bulk selection on Authors; select-all-matching within 100 and refusal above it (refusal in the component harness, not by creating 101 records); bulk recycle and restore of published and scheduled excerpts; co-author spotlight with a non-first author; SEO title/description override; draft, scheduled, unpublished and recycled content absent from pages, search, metadata, JSON-LD and sitemap; slug redirect with new canonical.
- `supabase/tests/phase04_8.sql` scheduled-recycle additions on Supabase (M†, rolled back; never run remotely).

### Stage 5 — Concurrency and idempotency† (E, M)
- Second-device editing of one excerpt: conflict copies, stale refusal (two real sessions; M with phone plus a second browser, or two captured sessions).
- Simultaneous bulk and single purge, restore and retry on the same temporary records: all-or-nothing, nothing restored is deleted, repeat deletes nothing, no deadlock. **Done 6 December (`p09-sep2`, 7/7, two separate administrator sessions; see the verification report).**
- Also: double publish and retried operation identifier (**done 6 December**), concurrent homepage and settings saves, directory search while a related name is edited (**still open**; no case in suite 12).
- Method: parallel direct calls with normal administrator permissions, on temporary test records only. This departs from the "through the application" rule of 04.7.1 and needs explicit approval; clicking two browsers cannot guarantee overlap.

### Stage 6 — Realistic data and performance†
- **Populated pages (E†):** about 35 temporary excerpts, 25 authors, 25 books, 25 topics, with co-authors, translator, editions, standalone title, BCE and unknown years, biographies and long or unusual text. Enough for 2+ directory pages, paged detail pages and 3 batches of "Load more", with `/?before=` without JavaScript and publication while paging.
- **Scale (M†, never committed):** one operator-run SQL script that inserts 5,000 and 20,000 synthetic passages, times anonymous search, directories, related, homepage, sitemap reads and export with `explain analyze`, then `rollback`. Nothing becomes public.
- Sitemap: hosted time and request count against the Cloudflare subrequest limit (X). Export size and timeout; Android download (M).
- A sitemap index, or any RLS or index change, is proposed separately.

### Stage 7 — Cloudflare, production configuration, deployment readiness
- Production build with missing or temporary `SITE_URL` and without database variables: omitted addresses, no Share, sitemap 503, 503 with no fixtures (A, Node adapter).
- Cloudflare runtime: statuses, headers, `robots.txt`, sitemap, JSON-LD, auth cookies (X). The Workers runtime has not been run and is unlikely to run on this Android host: add a CI job that serves the build with `wrangler dev`.
- Review the generated `wrangler.json`, which declares a `SESSION` KV binding and has no repository configuration file.
- CI: add Firefox and WebKit for the final gate (§14.6).
- Backup and restore (M, X): provider backup availability and retention; one dump restored into a temporary operator-controlled PostgreSQL target, then destroyed. Never into `TheCommonplace`.
- Deferred to Phase 10 (needs the deployed origin): external structured-data and social-preview validators, Lighthouse mobile, HSTS and Secure cookies, manual-approval deployment workflow. Phase 09 records them as open, not passed.

### Stage 8 — Android and assistive technology (M)
One session on the device against the final build: bulk selection and modals with keyboard; edition create/edit/recycle/restore, selectors, filters, menus, collapsed sections; bottom bar, safe area and Compose; edition work in the editor; share sheet and clipboard; export download; both themes; 200% text; TalkBack on reading view, editor and dialogs.

### Stage 9 — Cleanup and close†
- Exact-ID cleanup through the application; confirm no ledger remains.
- Operator SQL for what has no interface (test redirect rows), by exact ID; audit rows are retained.
- With approval, unpublish `/excerpts/test` and `/excerpts/scheduling-test`.
- `e2e:session -- --logout`; delete the temporary Auth user.
- Update `PROGRESS.md` and `REPORT.md` with run, not-run and accepted limitations.

## 2. Data rules
- Only new records carrying the run marker; identifiers recorded at creation; cleanup limited to them. Existing content is never edited or deleted.
- Homepage and settings tests save the current values first and restore them.
- Published test text is publicly readable for the duration of a run, and leaves audit rows, revision increments and possibly redirect rows.
- A failed run stops further mutation until cleanup is confirmed.

## 3. Approvals
Granted: temporary non-admin account; mutating E2E on isolated temporary records; temporary homepage and settings changes with exact restoration; about 110 temporary records; parallel direct RPC calls with normal authenticated permissions on temporary records only; rollback SQL verification scripts; unpublishing (not deleting) the two test passages at cleanup. Backup restoration only into an isolated environment.

Still needed separately: applying any migration, each commit and push, deployment.

Standing limits: authentication, MFA, RLS and session rules are never weakened for testing; no credential or token is written to a committed file or report.

## 4. Operator involvement (estimate)
| Task | Time |
|------|------|
| Sign in with MFA for E2E (repeats after 30 idle minutes) | 2 min each, about 4–6 times |
| Create and delete non-admin user | 5 min |
| Run SQL scripts in the SQL Editor | 30 min |
| Second-device editing | 15 min |
| Android and TalkBack checklist | 60–90 min |
| Backup and restore drill (needs a machine or service that can run PostgreSQL) | 1–2 h |
| Cloudflare account, plan limits, domain | 20 min |

Machine time on this device is mostly the E2E runs; intermittent DNS failures (`EAI_AGAIN`) may force reruns. Keep Acode in the foreground.
