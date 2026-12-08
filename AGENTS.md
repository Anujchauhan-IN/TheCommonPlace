# The Commonplace — Persistent Agent Instructions

## Authority and workflow
- Read `project-plan.md`, this file, and `PROGRESS.md` before each phase.
- `project-plan.md` is frozen and authoritative. Never edit it without explicit approval.
- Execute only the requested phase, keep changes reviewable, update `PROGRESS.md`, run the phase gate, then stop.
- Do not reopen settled product decisions, invent content, expand scope, or claim checks that were not run.
- Never mutate production infrastructure or data without explicit authorization. Never commit secrets.

## Architecture contract
- Node 22 LTS and npm with exact package versions and a committed lockfile.
- Astro SSR using the Cloudflare Workers adapter; strict TypeScript; Tailwind CSS v4 through its Vite plugin.
- Server-render public content. Use React islands only for meaningful client interaction and hydrate deliberately.
- Zod validates environment and request boundaries. Supabase PostgreSQL/Auth/RLS and PostgreSQL search arrive only in their planned phases.
- Use request-scoped Supabase clients, least-privilege public reads, explicit admin membership and MFA/AAL2. Never expose or routinely use a service-role key.
- Dynamic HTML/API responses are `no-store`; only fingerprinted static assets receive long immutable caching. Admin and preview responses are private/no-store.
- Use the single Supabase project named `TheCommonplace` throughout development and production; do not introduce separate development, staging or production database projects. Public and server-only variables must stay clearly separated.

## Design contract
- `design/homepage-reference.png` is the approved visual direction. Phase 01 must compare real screenshots against it.
- Preserve the editorial masthead, pale blue-grey canvas, muted sage surfaces, thin rules, serif reading typography, varied section compositions, and immediate reading content.
- Fixed light defaults: canvas `#DFE7EA`, surface `#C4CFC5`, ink `#191D22`, muted `#48534E`, action/focus `#344D3A`, rules `#939E99`, control border `#64736B`.
- Fixed dark defaults: canvas `#202725`, surface `#303D36`, ink `#E7ECE8`, muted `#BAC7BF`, action/focus `#C0D9BE`, rules `#68766E`, control border `#89988E`.
- Self-host Source Serif 4 and IBM Plex Sans WOFF2 files; no external fonts. No gradients, shadows, photos, illustrations, glass effects, ornamental quote marks, oversized hero, or repetitive generic cards.
- Meet WCAG 2.2 AA, 44px touch targets, visible focus, 320px no-overflow, 200% zoom, reduced motion, and responsive checks at 320/360/390/430/768/1280 CSS px.

## Product constraints
- The homepage is a reading destination. Show complete passages; never truncate homepage excerpts or fabricate biographies, dates, sources, or text.
- No public accounts, comments, likes, follows, rankings, messaging, analytics, ads, service worker or offline editorial workspace, public submission or reporting forms, bulk import, bulk publication or metadata editing, custom navigation, redirect management, maintenance mode, administrator theme, font or width customization, separate search service, Express server, VPS, image storage, external AI API, raw HTML/CSS editing, or general page builder.
- Reader bookmarks and preferences (light/dark, font size) remain device-local, without import/export. There is no reader suggestion or correction workflow; the contact page shows the configured contact email.
- Preserve autosave, IndexedDB draft recovery and the temporary network-interruption safeguards.
- Publishing never assigns featured or longer-reading content; homepage placement is explicit.
- Items in section 16 of `project-plan.md` are optional future enhancements: do not build them without approval; do not remove existing functionality, tables or migrations for them.
- Plain Unicode text with paragraph breaks is the content format; render escaped text.
- Preserve stable slugs, correct HTTP semantics, private-content exclusion, and all validation/security/retention rules in the plan.

## Development conventions
- Prefer Astro components and server-first code. Keep browser JavaScript minimal.
- Put pages in `src/pages`, shared UI in `src/components`, layouts in `src/layouts`, validation/config in `src/config`, domain/data code in `src/lib`, and server-only code in `src/server`.
- Unit tests live in `tests`; Playwright tests live in `e2e`. Database migrations will live in `supabase/migrations` from Phase 03.
- Required scripts: `dev`, `dev:cloudflare`, `build`, `preview`, `check`, `test`, `test:e2e`, `lint`.
- `test:e2e:auth` (and `e2e:*`) act on the configured Supabase project with a saved administrator session: never run them without the operator's explicit approval. `test:e2e:signin` is the stand-in suite that CI runs.
- Keep dependencies minimal and verify current peer/engine compatibility before adding any.

## Android/Acode/Termux
- All routine commands must work from a POSIX shell with Node/npm on Android ARM64 where package support permits.
- `npm run dev` uses `astro.config.local.mjs` with the official Node adapter so Android development does not load the Cloudflare Vite runtime.
- `npm run dev:cloudflare` uses `astro.config.mjs` for Cloudflare-specific local verification on supported hosts. `npm run build` always uses the Cloudflare production adapter.
- Keep server code adapter-neutral where practical. Future request-scoped Supabase clients must use standard Astro request/cookie boundaries and the same validated environment variables in both development modes.
- Avoid desktop-only scripts, global package assumptions, Docker requirements, and unnecessary native dependencies.
- Use `npm ci` after the lockfile exists. Database tests against the shared Supabase project must use uniquely named records and transaction rollback; never run destructive, backup-restore, Auth-user lifecycle or MFA-reset tests against it. Release verification uses Chromium only; Firefox and WebKit are not testing requirements (operator decision, 8 December 2026). Report unrun checks explicitly.

## Filesystem safety (permanent)
On this device `/bin/rm` (what plain `rm` runs) is a custom script that deletes **through** directory symlinks, even without `-r`. On 3 December 2026 removing a scratchpad link emptied this project's `node_modules`.

- Never create symlinks from scratchpads into live project directories.
- Never use the environment's custom `/bin/rm` for deletion, including plain `rm`, `rm -f` and `rm -rf`.
- Use BusyBox utilities explicitly for filesystem cleanup, by full path (`/bin/busybox find`, `unlink`, `rmdir`), not shell functions of the same name.
- Inspect symlinks and their targets before deleting directories. Remove a link with `/bin/busybox unlink`, with no trailing slash.
- Never recursively delete an unverified directory tree.
- Never clean a parent directory containing references to project files.
- Keep generated mockups and temporary test artifacts inside isolated directories without links to live dependencies.

## Agent working rules
- Inspect only relevant files; avoid broad scans and repeated reads.
- Reuse existing components, utilities and tests before adding new ones.
- Do not use subagents unless explicitly requested.
- Minimize planning narration and progress messages.
- Run focused tests during development and full verification (`check`, `lint`, `test`, `build`, `git diff --check`) at phase boundaries. Do not repeat a successful check unless affected code changed.
- Update only relevant documentation.
- Browser verification: on Android/Alpine use the system Chromium at `/usr/bin/chromium` (the bundled Playwright Chromium is a glibc build and does not run). Maintain one reusable browser-testing harness and verify actual interactions under the real CSP; distinguish component-level harness results from authenticated end-to-end and on-device verification. The harness lives in `harness/`; run it with `npm run test:browser`.
- Save reports to the single reusable, Git-ignored `REPORT.md`, under 200 words unless significant findings require more. Report only changes, verification, blockers, necessary manual actions and Git commands.
- Never sacrifice correctness, security or necessary verification to save tokens.
