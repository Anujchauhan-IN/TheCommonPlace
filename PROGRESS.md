# The Commonplace — Progress

Last updated: 29 November 2026

## Current status
- Current phase: Phase 01 — Visual system and homepage complete
- Authoritative plan: `project-plan.md` (version 1.0; unchanged)
- Approved reference inspected: `design/homepage-reference.png`
- Production mutations: none

## Phase checklist
- [x] Phase 00 — Foundation
- [x] Phase 01 — Visual system and homepage
- [ ] Phase 02 — Public pages
- [ ] Phase 03 — Database and authentication
- [ ] Phase 04 — Content administration
- [ ] Phase 05 — Website administration
- [ ] Phase 06 — Search and reader utilities
- [ ] Phase 07 — Reader participation
- [ ] Phase 08 — Editorial and SEO readiness
- [ ] Phase 09 — Comprehensive verification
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

## Verification results
- `npm run check`: passed with 0 errors, warnings or hints.
- `npm run lint`: passed.
- `npm test`: passed, 4 tests across 2 files.
- `npm run build`: passed using Astro server output and the Cloudflare adapter.
- Default token contrast calculations passed AA: light text ratios 6.39–13.51:1; dark text ratios 8.71–12.74:1; action colours 7.39:1 light and 10.09:1 dark.
- Source scan found no gradients, shadows, background images or external Google Font calls.
- `npm run test:e2e` and screenshot comparison were not rerun locally: Phase 00 established that Cloudflare's Vite plugin cannot start on this Android host because `uv_interface_addresses` returns error 13. The Linux CI workflow remains configured for Chromium.

## Decisions
- `project-plan.md` remains unmodified.
- Phase 01 uses accurately attributed representative fixtures only; no database, authentication, admin or later-phase routes were implemented.
- Theme preference uses the specified `commonplace:v1:preferences` local-storage key and preserves other preference fields.
- The mobile header follows the reference density by keeping search and menu visible; theme selection is inside the menu.
- The Cloudflare adapter continues to use passthrough image handling; no image infrastructure was introduced.

## Genuine blockers and limitations
- No implementation blocker to Phase 02.
- Browser screenshots and Playwright execution remain unverified on this Android host. Run the configured Linux CI browser job and compare 320/360/390/430/768/1280 screenshots before treating visual acceptance as independently browser-confirmed.

## Next phase
Phase 02 — public directories, detail pages, reading view, navigation, pagination and reusable passage interfaces using typed fixtures only, when explicitly requested.
