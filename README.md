# The Commonplace

Astro SSR website for a personal reading space, targeting Cloudflare Workers.

## Requirements
- Node 22.23.4 (see `.nvmrc`)
- npm 10.9.1 or compatible npm 10 release

## Setup
```sh
cp .env.example .env
npm ci
npm run dev
```

Do not place real production credentials in local files or source control.

## Verification
```sh
npm run check
npm run lint
npm test
npm run build
```

Playwright browser binaries may be unavailable on Android. Run `npm run test:e2e` where supported; CI installs Chromium and runs it on pull requests.

`npm run test:e2e:signin` tests administrator sign-in, MFA, session, sign-out and password recovery against a stand-in for Supabase; it needs no account and blocks outside requests. `npm run test:e2e:auth` is different: it is the LIVE signed-in suite, run against your development server and its configured Supabase project with a saved administrator session. Do not run it without deciding to.

Phase 03 uses one authoritative Supabase project named `TheCommonplace` for development and production. Migration order, Dashboard setup, administrator bootstrap, MFA, shared-database test safety and backup instructions are documented in `docs/supabase-phase03.md`. Migrations are never applied remotely by repository commands.

See `project-plan.md`, `AGENTS.md`, and `PROGRESS.md` before making changes.
