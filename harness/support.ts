import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const ASSETS = 'dist/client/_astro';
const SYSTEM_CHROMIUM = '/usr/bin/chromium';

/** Maps the container's source script URLs to the built bundles and adds the built stylesheets. */
function withBuiltAssets(html: string): string {
  const files = readdirSync(ASSETS);
  const css = files.filter((file) => file.endsWith('.css')).map((file) => `<link rel="stylesheet" href="/_astro/${file}">`).join('');
  const linked = html.replace(/src="[^"]*\/(\w+)\.astro\?astro&(?:amp;)?type=script[^"]*"/g, (_match, name: string) => {
    const bundle = files.find((file) => file.startsWith(`${name}.astro_astro_type_script`));
    if (!bundle) throw new Error(`No built script for ${name}. Run npm run build.`);
    return `src="/_astro/${bundle}"`;
  });
  return linked.replace('</head>', `${css}</head>`);
}

/** Chromium only. The system build where present (Android/Alpine); shared by the component harness and the authenticated suite. */
export const launchChromium = (headless = true): Promise<Browser> =>
  chromium.launch({ headless, ...(existsSync(SYSTEM_CHROMIUM) ? { executablePath: SYSTEM_CHROMIUM } : {}), args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });

export interface Harness { url: string; browser: Browser; close(): Promise<void> }

/** Answers `/api/` requests; `null` drops the connection, as when a response is lost. */
export type ApiHandler = (path: string, body: string) => { status: number; body: unknown } | null;

/** Serves rendered pages under the exact middleware CSP and launches Chromium. POSTs echo a stub page. */
export async function startHarness(pages: Record<string, string>, api?: ApiHandler): Promise<Harness> {
  const csp = /'Content-Security-Policy', "([^"]+)"/.exec(readFileSync('src/server/request-middleware.ts', 'utf8'))?.[1];
  if (!csp) throw new Error('Content Security Policy not found in the middleware.');
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://harness').pathname;
    if (api && path.startsWith('/api/')) {
      const chunks: string[] = [];
      request.setEncoding('utf8').on('data', (chunk: string) => chunks.push(chunk));
      request.on('end', () => {
        const answer = api(path, chunks.join(''));
        if (!answer) { request.socket.destroy(); return; }
        response.writeHead(answer.status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(answer.body));
      });
      return;
    }
    const page = pages[path];
    if (page !== undefined) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp });
      response.end(request.method === 'POST' ? 'posted' : withBuiltAssets(page));
      return;
    }
    const file = path.startsWith('/_astro/') ? `dist/client${path}` : `public${path}`;
    if (path === '/' || path.includes('..') || !existsSync(file)) { response.writeHead(404); response.end(); return; }
    const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/javascript';
    response.writeHead(200, { 'content-type': type });
    response.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await launchChromium();
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    browser,
    close: async () => { await browser.close(); server.close(); },
  };
}

export const mobile: BrowserContextOptions = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };

/** Opens a page and records script errors, CSP refusals and the first submitted form body. */
export async function openPage(harness: Harness, path: string, options: BrowserContextOptions = mobile) {
  const context = await harness.browser.newContext(options);
  const page = await context.newPage();
  const errors: string[] = [];
  const posts: URLSearchParams[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content Security Policy|Refused/.test(message.text())) errors.push(message.text()); });
  page.on('request', (request) => { if (request.method() === 'POST') posts.push(new URLSearchParams(request.postData() ?? '')); });
  await page.goto(`${harness.url}${path}`, { waitUntil: 'networkidle' });
  /** Runs an interaction that must submit the form, then waits for the submitted request. */
  const submit = async (interaction: () => Promise<void>) => {
    await Promise.all([page.waitForRequest((request) => request.method() === 'POST', { timeout: 10_000 }), interaction()]);
  };
  return { page, context, errors, posts, submit, close: () => context.close() };
}

/** Clipboard access for a page under test. The page argument is kept for the callers' signature. */
export async function useClipboard(context: BrowserContext, page: Page): Promise<void> {
  void page;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
}
