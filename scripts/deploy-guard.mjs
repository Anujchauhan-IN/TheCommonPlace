// Checks used by .github/workflows/deploy-production.yml. No value of any variable or credential is ever printed.
/* global AbortSignal */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const WORKER = 'the-commonplace';
export const HOSTNAME = 'digitalcommonplace.com';

/** The values the build bakes into the Worker. A missing one would still build, into a site without its database. */
export function variableProblems(env) {
  const problems = [];
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(env.PUBLIC_SUPABASE_URL ?? '')) problems.push('PUBLIC_SUPABASE_URL is missing or is not a Supabase project address.');
  // Only the publishable form is accepted, so a secret or service-role key cannot be built in by mistake.
  if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '')) problems.push('PUBLIC_SUPABASE_PUBLISHABLE_KEY is missing or is not a publishable key.');
  return problems;
}

const files = (directory) => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  return statSync(path).isDirectory() ? files(path) : [path];
});

/** The generated Worker is the intended one, holds its settings and carries no local secrets file. */
export function buildProblems(root, env) {
  const problems = [...variableProblems(env)];
  const configPath = join(root, 'dist/server/wrangler.json');
  if (!existsSync(configPath)) return [...problems, 'dist/server/wrangler.json was not generated.'];
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  if (config.name !== WORKER) problems.push(`The Worker is not named ${WORKER}.`);
  if (!config.routes?.some((route) => route.pattern === HOSTNAME && route.custom_domain === true)) problems.push(`The custom domain ${HOSTNAME} is missing.`);
  if (!config.kv_namespaces?.some((space) => space.binding === 'SESSION' && space.id)) problems.push('The SESSION KV binding is missing.');
  if (config.assets?.directory !== '../client' || !existsSync(join(root, 'dist/client/.assetsignore'))) problems.push('The static assets are not dist/client.');
  const built = files(join(root, 'dist'));
  if (built.some((path) => /(^|\/)(\.env[^/]*|\.dev\.vars[^/]*)$/.test(path))) problems.push('The build output holds an environment or secrets file.');
  if (!problems.length) {
    const server = built.filter((path) => path.includes('/dist/server/') && /\.m?js$/.test(path)).map((path) => readFileSync(path, 'utf8'));
    const holds = (value) => server.some((text) => text.includes(value));
    if (!holds(env.PUBLIC_SUPABASE_URL) || !holds(env.PUBLIC_SUPABASE_PUBLISHABLE_KEY)) problems.push('The Supabase settings were not built into the Worker.');
    if (!holds(`https://${HOSTNAME}`)) problems.push(`The production SITE_URL https://${HOSTNAME} was not built into the Worker.`);
  }
  return problems;
}

/**
 * Without a terminal, `wrangler deploy` takes over a custom domain or DNS record held by something else. So the upload
 * is allowed only while Cloudflare already lists the domain as this Worker's. Reads only.
 */
export async function domainProblems(env, request = fetch) {
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) return ['CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set in the production environment.'];
  const address = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/workers/domains?hostname=${HOSTNAME}`;
  let status; let body;
  try {
    const response = await request(address, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(30_000) });
    status = response.status;
    body = await response.json();
  } catch { return ['Cloudflare could not be asked which Worker holds the domain.']; }
  if (status !== 200 || body?.success !== true || !Array.isArray(body.result)) return [`Cloudflare refused the domain lookup (HTTP ${status}). Check the token's permissions and the account ID.`];
  const holders = body.result.filter((entry) => entry.hostname === HOSTNAME).map((entry) => entry.service);
  if (!holders.length) return [`${HOSTNAME} is not attached to any Worker as a custom domain. Attach it to ${WORKER} in the dashboard first.`];
  if (holders.some((service) => service !== WORKER)) return [`${HOSTNAME} is attached to another Worker (${holders.join(', ')}). Move it to ${WORKER} in the dashboard first.`];
  return [];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  const checks = { variables: () => variableProblems(process.env), build: () => buildProblems(process.cwd(), process.env), domain: () => domainProblems(process.env) };
  const problems = checks[command] ? await checks[command]() : ['Use: node scripts/deploy-guard.mjs variables|build|domain'];
  for (const problem of problems) console.error(`::error::${problem}`);
  if (problems.length) process.exit(1);
  console.log(`Deployment check "${command}" passed.`);
}
