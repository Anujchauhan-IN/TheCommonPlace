import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import AuthorsPage from '../src/pages/authors/index.astro';
import { launchChromium, startHarness, type Harness } from './support';

const archive = vi.hoisted(() => ({ authors: ['Ada', 'Bertrand', 'Clara'].map((name) => ({ slug: name.toLowerCase(), name })), getExcerptsByAuthor: () => [] }));
vi.mock('../src/lib/content-repository', () => ({ loadPublicArchive: () => Promise.resolve(archive) }));
vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));

let harness: Harness;
beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (path: string) => container.renderToString(AuthorsPage, { partial: false, locals: { showAdministration: false } as App.Locals, request: new Request(`http://localhost${path}`) });
  harness = await startHarness({ '/home': await render('/'), '/authors': await render('/authors') });
});
afterAll(async () => { await harness?.close(); });

// Samples the masthead on every frame from the start of the destination page.
const sample = `(() => { window.__boxes = new Set(); let n = 0;
  const tick = () => { const w = document.querySelector('.wordmark'); const h = document.querySelector('.site-header');
    if (w && h) { const r = w.getBoundingClientRect(); window.__boxes.add([r.x, r.y, r.width, h.getBoundingClientRect().height].map((v) => v.toFixed(1)).join()); }
    if (++n < 60) requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })()`;

describe('navigation between public pages', () => {
  it.each([['mobile', { width: 360, height: 740 }], ['desktop', { width: 1280, height: 800 }]] as const)('draws the %s header once, in its final face and size', async (_name, viewport) => {
    const browser = await launchChromium();
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    await page.goto(`${harness.url}/home`, { waitUntil: 'networkidle' });
    await page.addInitScript(sample);
    await Promise.all([page.waitForURL('**/authors'), page.locator('a[href="/authors"]:visible').first().click()]);
    await page.waitForTimeout(1000);
    const boxes = await page.evaluate(() => [...(window as unknown as { __boxes: Set<string> }).__boxes]);
    await browser.close();
    expect(boxes).toHaveLength(1);
  });

  it('asks for the masthead faces with the document', async () => {
    const html = await (await fetch(`${harness.url}/authors`)).text();
    expect(html).toMatch(/rel="preload"[^>]*source-serif-4-regular\.woff2/);
    expect(html).toMatch(/rel="preload"[^>]*source-serif-4-semibold\.woff2/);
  });
});
