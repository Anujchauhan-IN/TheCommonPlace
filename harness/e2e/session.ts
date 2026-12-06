import { existsSync, readFileSync, rmSync } from 'node:fs';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test';
import { projectRef, Refused, SESSION_FILE, targetOrigin, writePrivate } from './config.ts';

type State = Awaited<ReturnType<BrowserContext['storageState']>>;
interface Saved { origin: string; project: string; savedAt: string; state: State }

export const VIEWPORT: BrowserContextOptions = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };
export const EXPIRED = 'No valid administrator session. Run `npm run e2e:session` again (sessions end after 30 idle minutes).';

export async function saveSession(context: BrowserContext, path = SESSION_FILE): Promise<void> {
  const state = await context.storageState();
  const project = projectRef();
  if (!state.cookies.some((cookie) => cookie.name.startsWith(`sb-${project}-auth-token`))) throw new Refused('The signed-in session does not belong to the configured project. Nothing was saved.');
  writePrivate(path, { origin: targetOrigin(), project, savedAt: new Date().toISOString(), state } satisfies Saved);
}

/** The saved state, only if it was captured for this target and this project. */
export function loadSession(path = SESSION_FILE): State {
  if (!existsSync(path)) throw new Refused(EXPIRED);
  const saved = JSON.parse(readFileSync(path, 'utf8')) as Saved;
  if (saved.origin !== targetOrigin() || saved.project !== projectRef()) throw new Refused('The saved session is for a different target or project. Capture it again.');
  return saved.state;
}
export const forgetSession = () => rmSync(SESSION_FILE, { force: true });

/** Asks the application whether the session is still an active administrator session. */
export async function sessionIsValid(page: Page): Promise<boolean> {
  const response = await page.goto(`${targetOrigin()}/api/admin/session`);
  // A 503 says nothing about the session: the application could not reach the sign-in service.
  if (response?.status() === 503) throw new Refused('The application cannot reach the sign-in service just now. Try again; the saved session was not judged.');
  return response?.status() === 200 && new URL(page.url()).pathname === '/api/admin/session';
}

export const INLINE_REFUSAL = 'inline script refused';

/** The development server injects one toolbar script that the policy refuses; production never serves it. Anything else fails. */
export async function policyProblems(page: Page, errors: string[]): Promise<string[]> {
  const inline = await page.locator('script:not([src]):not([type="application/ld+json"])').evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').includes('__astro_dev_toolbar__')));
  const toolbar = inline.filter(Boolean).length;
  let allowed = toolbar;
  const problems = errors.filter((error) => !(error === INLINE_REFUSAL && allowed-- > 0));
  return inline.length > toolbar ? [...problems, 'application inline script'] : problems;
}

export interface Authenticated { context: BrowserContext; page: Page; errors: string[]; save(): Promise<void>; close(): Promise<void> }

/** Opens a context from the saved session after confirming it, and keeps the rotated tokens saved. */
export async function openAuthenticated(browser: Browser): Promise<Authenticated> {
  const context = await browser.newContext({ ...VIEWPORT, storageState: loadSession() });
  const page = await context.newPage();
  if (!await sessionIsValid(page)) { await context.close(); throw new Refused(EXPIRED); }
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Only the category is kept: console text could quote page content.
  page.on('console', (message) => { if (/Content Security Policy|Refused to/.test(message.text())) errors.push(message.text().includes('execute inline script') ? INLINE_REFUSAL : 'Content Security Policy refusal'); });
  const save = () => saveSession(context);
  await save();
  return { context, page, errors, save, close: async () => { try { await save(); } finally { await context.close(); } } };
}

export async function requireServer(): Promise<void> {
  try { await fetch(`${targetOrigin()}/admin/login`, { redirect: 'manual', signal: AbortSignal.timeout(60_000) }); }
  catch { throw new Refused(`No server at ${targetOrigin()}. Start it with \`npm run dev\` first.`); }
}
