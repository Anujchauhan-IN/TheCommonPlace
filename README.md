# The Commonplace

Foundation for an Astro SSR literary archive targeting Cloudflare Workers.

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

See `project-plan.md`, `AGENTS.md`, and `PROGRESS.md` before making changes.
