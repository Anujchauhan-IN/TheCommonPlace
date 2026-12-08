# Production deployment

Workflow: `.github/workflows/deploy-production.yml` ("Deploy to production"). Started by hand, from `main` only.
Order: tests (`verify`), production build (`build`), approval, upload (`deploy`).

## GitHub settings (set once, by the repository owner)

The workflow naming an environment does **not** protect it. Without these settings a run deploys with no approval.

1. Settings → Environments → New environment → name exactly `production`.
2. In it, enable **Required reviewers** and add yourself. Leave **Prevent self-review** off, or you cannot approve your own run.
   Required reviewers are available for public repositories on all plans; for private ones they need a paid plan.
3. Turn off **Allow administrators to bypass configured protection rules**.
4. Deployment branches and tags → **Selected branches and tags** → add the branch rule `main` only.
5. **Environment secrets** (inside `production`, not repository secrets):
   - `CLOUDFLARE_API_TOKEN`: a token limited to this account and the `digitalcommonplace.com` zone.
   - `CLOUDFLARE_ACCOUNT_ID`: the account that owns the Worker, the domain and the KV namespace.
6. Settings → Secrets and variables → Actions → **Variables** (repository variables; the build job has no environment):
   - `PUBLIC_SUPABASE_URL`: the production project address.
   - `PUBLIC_SUPABASE_PUBLISHABLE_KEY`: its publishable key (`sb_publishable_…`). Never a secret or service-role key.
7. Settings → Rules (or Branches): protect `main`, requiring a pull request and the CI checks.

Secrets must live in the environment: a copy of this workflow edited on another branch then cannot read them.
GitHub shows variables in step logs; both values above are public by design. `SITE_URL` comes from `.env.production`.

## Cloudflare token (starting point; confirm with the first run)
Account: Workers Scripts **Edit**, Account Settings **Read**. Zone `digitalcommonplace.com`: Workers Routes **Edit**.
Add no DNS, billing or user permissions unless a run reports one as missing.

## Cloudflare dashboard checks before the first run
- `digitalcommonplace.com` is listed as a **custom domain of the Worker `the-commonplace`**. The workflow refuses to deploy otherwise.
- That Worker has no Git repository connected (Settings → Build), or it would deploy on push without approval.
- The KV namespace in `wrangler.jsonc` exists in the same account.
- Anything edited in the dashboard on that Worker is replaced by a deployment, including plain-text variables.

## Running it
Actions → Deploy to production → Run workflow → branch `main`. When `deploy` shows "Waiting", check the commit and the
earlier jobs, then Review deployments → approve. The build is kept 3 days. Re-running an old run deploys that old commit.

## Afterwards
Test password and authenticator sign-in and password recovery on the live domain. Rolling back a Worker version does not
undo database migrations.
