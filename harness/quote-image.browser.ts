import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { mkdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import ReadingPage from '../src/pages/excerpts/[slug].astro';
import ReadingTools from '../src/components/ReadingTools.astro';
import { IMAGE_LIMIT_MESSAGE } from '../src/lib/quote-image/limit';
import { SIZES, TEMPLATES } from '../src/lib/quote-image/templates';
import { mobile, openPage, startHarness, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));

let harness: Harness;
let base = '';
const WATERMARK = 'digitalcommonplace.com';
// Fictional passages measured against the limit: ordinary prose in three paragraphs.
const prose = 'The invented lighthouse keeper wrote slowly in the evenings, noting the weather, the gulls and the price of oil; nothing in these lines happened to anyone. '.repeat(9);
const exact = [prose.slice(0, 329) + '.', prose.slice(0, 329) + '.', prose.slice(0, 335) + '.'].join('\n\n');
const over = exact + '!';
const paragraphs = (text: string) => text.split('\n\n').map((paragraph) => `<p>${paragraph}</p>`).join('');

beforeAll(async () => {
  const container = await AstroContainer.create();
  const slug = 'where-i-lived-and-what-i-lived-for';
  const reading = await container.renderToString(ReadingPage, { partial: false, locals: { showAdministration: false } as App.Locals, params: { slug }, request: new Request(`http://harness/excerpts/${slug}`) });
  base = reading;
  const variant = (paragraphs: string, authors: string[]) => reading
    .replace(/(<blockquote class="reading-passage"[^>]*>\s*<div class="passage-text[^"]*"[^>]*>)[\s\S]*?(<\/div>\s*<\/blockquote>)/, (_match, open: string, close: string) => `${open}${paragraphs}${close}`)
    .replace(/data-authors="[^"]*"/, () => `data-authors="${JSON.stringify(authors).replace(/"/g, '&quot;')}"`);
  harness = await startHarness({
    '/short': variant('<p>I went to the woods because I wished to live deliberately, to front only the essential facts of life.</p><p>I did not wish to live what was not life, living is so dear.</p>', ['Henry David Thoreau']),
    '/verse': variant('<p>“Naïve” café — Ünïcödé;<br>    second line… नमस्ते</p><p>A new paragraph: 𝒜 &amp; &lt;b&gt;.</p>', ['Anonymous Poet', 'Second Hand']),
    '/unsigned': variant('<p>No one signed this fictional line.</p>', []),
    '/limit': variant(paragraphs(exact), ['A Fictional Author']),
  });
}, 120_000);
afterAll(async () => { await harness?.close(); });

type Opened = Awaited<ReturnType<typeof openPage>>;
interface Drawn { text: string; left: number; right: number; y: number; canvas: number }

/** Records every string drawn on a canvas, with its horizontal extent. */
const record = (page: Opened['page']) => page.evaluate(() => {
  const log: unknown[] = [];
  Object.assign(window, { drawn: log });
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const original = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function fillText(text: string, x: number, y: number) {
    const width = this.measureText(text).width;
    const left = this.textAlign === 'center' ? x - width / 2 : this.textAlign === 'right' ? x - width : x;
    log.push({ text, left, right: left + width, y, canvas: this.canvas.width });
    original.call(this, text, x, y);
  };
});
const dialog = (page: Opened['page']) => page.locator('dialog.quote-dialog');
const canvas = (page: Opened['page']) => page.locator('.quote-dialog__preview canvas');
const downloadButton = (page: Opened['page']) => page.locator('[data-download]');
const settled = (page: Opened['page']) => page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-download]')?.disabled === false, undefined, { timeout: 30_000 }).catch(async (error: unknown) => {
  // Says what the dialog reported, so a failure can be understood.
  const state = await page.evaluate(() => JSON.stringify({ dialog: Boolean(document.querySelector('dialog.quote-dialog')), status: document.querySelector('.quote-dialog__status')?.textContent, canvas: document.querySelector<HTMLCanvasElement>('.quote-dialog__preview canvas')?.width, tool: document.querySelector('[data-tool-status]')?.textContent, fonts: [...document.fonts].map((face) => `${face.family} ${face.weight} ${face.style} ${face.status}`) }));
  throw new Error(`Download never became available: ${state}`, { cause: error });
});
const open = async (page: Opened['page']) => { await page.getByRole('button', { name: 'Create image' }).click(); await settled(page); };
const choose = async (page: Opened['page'], group: string, value: string) => { await page.locator(`.quote-dialog__choice:has(input[name="quote-${group}"][value="${value}"])`).click(); };
/** Strings of the last full-size drawing. */
const lastDrawing = async (page: Opened['page']) => {
  const all = await page.evaluate<Drawn[]>('window.drawn');
  const full = all.filter((item) => item.canvas === 1080);
  const start = full.map((item, index) => (index === 0 || item.y <= (full[index - 1]?.y ?? 0) ? index : -1)).filter((index) => index >= 0).at(-1) ?? 0;
  return full.slice(start);
};
const clearDrawn = (page: Opened['page']) => page.evaluate('window.drawn.length = 0');
const size = (page: Opened['page']) => canvas(page).evaluate((element: HTMLCanvasElement) => [element.width, element.height]);
const pixel = (page: Opened['page'], x: number, y: number) => canvas(page).evaluate((element: HTMLCanvasElement, point) => `#${[...element.getContext('2d')!.getImageData(point[0]!, point[1]!, 1, 1).data].slice(0, 3).map((value) => value.toString(16).padStart(2, '0')).join('')}`.toUpperCase(), [x, y]);

/** Width and height from the JPEG start-of-frame marker. */
function jpegSize(bytes: Buffer): [number, number] {
  for (let at = 2; at < bytes.length - 8;) {
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc3) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error('no frame');
}
const save = async (page: Opened['page']) => {
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton(page).click()]);
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
};

describe('create image', () => {
  it('loads on request, opens with the defaults, and changes one setting without resetting others', async () => {
    const { page, errors, close } = await openPage(harness, '/short');
    const scripts: string[] = [];
    page.on('request', (request) => scripts.push(request.url()));
    await record(page);
    expect(scripts.filter((url) => /dialog\..*\.js/.test(url))).toEqual([]);
    await open(page);
    expect(scripts.filter((url) => /dialog\..*\.js/.test(url))).toHaveLength(1);
    const checked = () => dialog(page).locator('input:checked').evaluateAll((inputs) => inputs.map((input) => `${(input as HTMLInputElement).name}=${(input as HTMLInputElement).value}`));
    expect(await checked()).toEqual(['quote-template=parchment', 'quote-size=square', 'quote-corners=square', 'quote-watermark=on']);
    await choose(page, 'template', 'black');
    await choose(page, 'size', 'story');
    await choose(page, 'corners', 'rounded');
    await page.getByLabel(/Website watermark/).uncheck();
    await settled(page);
    expect(await checked()).toEqual(['quote-template=black', 'quote-size=story', 'quote-corners=rounded']);
    expect((await lastDrawing(page)).map((item) => item.text).join(' ')).not.toContain(WATERMARK);
    await clearDrawn(page);
    await page.getByLabel(/Website watermark/).check();
    await settled(page);
    expect((await lastDrawing(page)).at(-1)?.text).toBe(WATERMARK);
    expect(await checked()).toEqual(['quote-template=black', 'quote-size=story', 'quote-corners=rounded', 'quote-watermark=on']);
    expect(errors).toEqual([]);
    await close();
  });

  it('renders all 24 template, size and corner combinations without clipping or extra text', async () => {
    const { page, errors, close } = await openPage(harness, '/short');
    const passage = (await page.locator('.reading-passage').innerText()).replace(/\s+/g, '');
    await record(page);
    await open(page);
    for (const template of TEMPLATES) {
      for (const dimension of SIZES) {
        for (const corners of ['square', 'rounded']) {
          await choose(page, 'template', template.id);
          await choose(page, 'size', dimension.id);
          await clearDrawn(page);
          // Switching away and back forces a fresh drawing of exactly this combination.
          await choose(page, 'corners', corners === 'square' ? 'rounded' : 'square');
          await clearDrawn(page);
          await choose(page, 'corners', corners);
          await settled(page);
          const label = `${template.id} ${dimension.id} ${corners}`;
          expect(await size(page), label).toEqual([dimension.width, dimension.height]);
          expect(await pixel(page, 2, 2), label).toBe(corners === 'rounded' ? template.surround : template.band ?? template.background);
          const drawn = await lastDrawing(page);
          const words = drawn.map((item) => item.text).join('').replace(/\s+/g, '').toLowerCase();
          expect(words, label).toBe(`${passage}HenryDavidThoreau${WATERMARK}`.toLowerCase());
          for (const item of drawn) expect(item.left >= 40 && item.right <= 1040 && item.y > 0 && item.y < dimension.height - 40, `${label}: ${item.text}`).toBe(true);
        }
      }
    }
    expect(errors).toEqual([]);
    await close();
  }, 240_000);

  it('downloads a JPEG of each size that matches the preview', async () => {
    const { page, errors, close } = await openPage(harness, '/short');
    await open(page);
    for (const dimension of SIZES) {
      await choose(page, 'size', dimension.id);
      await settled(page);
      const { name, bytes } = await save(page);
      expect(name).toBe('quotation.jpg');
      expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
      expect(jpegSize(bytes)).toEqual([dimension.width, dimension.height]);
      const difference = await canvas(page).evaluate(async (element: HTMLCanvasElement, data) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));
        const copy = document.createElement('canvas');
        copy.width = image.width; copy.height = image.height;
        copy.getContext('2d')!.drawImage(image, 0, 0);
        const a = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data;
        const b = copy.getContext('2d')!.getImageData(0, 0, copy.width, copy.height).data;
        let total = 0;
        for (let index = 0; index < a.length; index += 1) total += Math.abs(a[index]! - b[index]!);
        return total / a.length;
      }, bytes.toString('base64'));
      expect(difference).toBeLessThan(2);
    }
    expect(errors).toEqual([]);
    await close();
  });

  it('keeps Unicode, punctuation and breaks, lists every author, and omits a missing one', async () => {
    const verse = await openPage(harness, '/verse');
    await record(verse.page);
    await open(verse.page);
    const lines = (await lastDrawing(verse.page)).map((item) => item.text);
    expect(lines).toEqual(['“Naïve” café — Ünïcödé;', '    second line… नमस्ते', 'A new paragraph: 𝒜 & <b>.', 'Anonymous Poet, Second Hand', WATERMARK]);
    expect(verse.errors).toEqual([]);
    await verse.close();

    const unsigned = await openPage(harness, '/unsigned');
    await record(unsigned.page);
    await open(unsigned.page);
    expect((await lastDrawing(unsigned.page)).map((item) => item.text).join(' ')).toBe(`No one signed this fictional line. ${WATERMARK}`);
    await unsigned.close();
  });

  it('draws a 1,000-character passage whole in every template, size and corner style', async () => {
    expect([exact.length, over.length]).toEqual([1000, 1001]);
    const { page, errors, close } = await openPage(harness, '/limit');
    await record(page);
    await open(page);
    expect(await dialog(page).getByRole('button', { name: /part of the passage|whole passage/i }).count()).toBe(0);
    const wanted = `${exact}A Fictional Author${WATERMARK}`.replace(/\s+/g, '').toLowerCase();
    for (const template of TEMPLATES) for (const dimension of SIZES) for (const corners of ['square', 'rounded']) {
      await choose(page, 'template', template.id);
      await choose(page, 'size', dimension.id);
      await choose(page, 'corners', corners === 'square' ? 'rounded' : 'square');
      await clearDrawn(page);
      await choose(page, 'corners', corners);
      await settled(page);
      const label = `${template.id} ${dimension.id} ${corners}`;
      const drawn = await lastDrawing(page);
      expect(drawn.map((item) => item.text).join('').replace(/\s+/g, '').toLowerCase(), label).toBe(wanted);
      for (const item of drawn) expect(item.left >= 40 && item.right <= 1040 && item.y > 0 && item.y < dimension.height - 60, `${label}: ${item.text}`).toBe(true);
    }
    expect(errors).toEqual([]);
    await close();
  }, 240_000);

  it('refuses an image for 1,001 characters, explaining why', async () => {
    const container = await AstroContainer.create();
    const tools = await container.renderToString(ReadingTools, { props: { title: 'A', copyText: over, imageAuthors: [] } });
    const allowed = await container.renderToString(ReadingTools, { props: { title: 'A', copyText: exact, imageAuthors: [] } });
    expect(allowed).not.toContain(IMAGE_LIMIT_MESSAGE);
    expect(allowed).not.toMatch(/data-image[^>]*disabled/);
    const long = await startHarness({ '/over': base.replace(/<div class="reading-tools"[\s\S]*?<\/textarea>\s*<\/div>/, () => tools.replace(/<script[\s\S]*?<\/script>/g, '')) });
    const { page, errors, close } = await openPage(long, '/over');
    const scripts: string[] = [];
    page.on('request', (request) => scripts.push(request.url()));
    const button = page.getByRole('button', { name: 'Create image' });
    expect(await button.isDisabled()).toBe(true);
    expect(await page.getByText(IMAGE_LIMIT_MESSAGE).isVisible()).toBe(true);
    expect(await button.getAttribute('aria-describedby')).toBe('image-limit');
    await button.click({ force: true });
    expect(await page.locator('dialog.quote-dialog').count()).toBe(0);
    expect(scripts.filter((url) => /dialog\..*\.js/.test(url))).toEqual([]);
    expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBe(0);
    expect(errors).toEqual([]);
    await close();
    await long.close();
  });

  it('works with the keyboard, returns focus and releases its canvases', async () => {
    const { page, errors, close } = await openPage(harness, '/short', { viewport: { width: 1280, height: 800 } });
    const trigger = page.getByRole('button', { name: 'Create image' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await settled(page);
    const focused = () => page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value ?? document.activeElement?.textContent);
    expect(await focused()).toBe('parchment');
    await page.keyboard.press('ArrowRight');
    expect(await focused()).toBe('forest');
    await page.keyboard.press('Tab');
    expect(await focused()).toBe('square');
    await page.keyboard.press('ArrowRight');
    await settled(page);
    expect(await size(page)).toEqual([1080, 1350]);
    for (let step = 0; step < 20; step += 1) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !document.activeElement || document.activeElement === document.body || Boolean(document.activeElement.closest('dialog.quote-dialog')))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-image'))).toBe(true);
    await trigger.click();
    await settled(page);
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    // The dialog is removed when its close event fires, a task after the click.
    await dialog(page).waitFor({ state: 'detached' });
    expect(await page.locator('dialog.quote-dialog, canvas').count()).toBe(0);
    expect(errors).toEqual([]);
    await close();
  });

  it('opens at its start even where focusing a choice scrolls it into view', async () => {
    // Some engines (seen in WebKit at 320px, scrolled by 231px) ignore preventScroll; here focus is made to do the same.
    const { page, context, errors, close } = await openPage(harness, '/short', { ...mobile, viewport: { width: 320, height: 640 } });
    await context.addInitScript(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- called back with its own element below
      const focus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (this: HTMLElement) { focus.call(this); this.scrollIntoView({ block: 'center' }); };
    });
    await page.reload({ waitUntil: 'networkidle' });
    await open(page);
    expect(await dialog(page).locator('.quote-dialog__body').evaluate((element) => element.scrollTop)).toBe(0);
    expect(errors).toEqual([]);
    await close();
  });

  it('fits narrow and wide screens, doubled text and both themes', async () => {
    mkdirSync('.verification/review-06-4', { recursive: true });
    const problems: string[] = [];
    for (const [width, height] of [[320, 640], [360, 740], [430, 900], [768, 900], [1280, 800]] as const) {
      for (const theme of ['light', 'dark']) {
        const { page, errors, close } = await openPage(harness, '/short', width < 700 ? { ...mobile, viewport: { width, height } } : { viewport: { width, height } });
        await page.locator('html').evaluate((element, value) => { element.dataset.theme = value; }, theme);
        await open(page);
        const check = () => dialog(page).evaluate((element) => {
          const wide = [element, ...element.querySelectorAll<HTMLElement>('.quote-dialog__body, .quote-dialog__controls, .quote-dialog__foot')].filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => `${node.getAttribute('class') ?? ''}: scrollWidth ${node.scrollWidth} > clientWidth ${node.clientWidth}`);
          const small = [...element.querySelectorAll<HTMLElement>('button:not([hidden]), .quote-dialog__choice, .quote-dialog__check')].filter((node) => node.offsetParent && (node.offsetHeight < 44 || node.offsetWidth < 44)).map((node) => node.textContent);
          const box = element.getBoundingClientRect();
          return { wide, small, fontSize: getComputedStyle(document.documentElement).fontSize, inside: box.left >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5 };
        });
        const result = await check();
        if (result.wide.length || result.small.length || !result.inside) problems.push(`${width} ${theme} ${JSON.stringify(result)}`);
        // The window must open unscrolled; a scrolled body would hide the start of the controls behind the pinned preview. This is
        // reported on its own, then the order is measured from the top, so the two causes cannot hide each other.
        const scrolled = await dialog(page).locator('.quote-dialog__body').evaluate((element) => { const was = element.scrollTop; element.scrollTop = 0; return was; });
        if (scrolled !== 0) problems.push(`${width} ${theme}: the window opened scrolled by ${scrolled}px`);
        const preview = await canvas(page).boundingBox();
        const controls = await dialog(page).locator('.quote-dialog__controls').boundingBox();
        if (!preview || !controls || (width < 760 ? controls.y < preview.y + preview.height : controls.x < preview.x + preview.width)) problems.push(`${width}: controls are not ${width < 760 ? 'beneath' : 'beside'} the preview ${JSON.stringify({ preview, controls, scrolled })}`);
        if (width === 360 || width === 1280) await page.screenshot({ path: `.verification/review-06-4/dialog-${width}-${theme}.png` });
        await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
        const enlarged = await check();
        if (enlarged.wide.length || !enlarged.inside) problems.push(`${width} ${theme} 200% ${JSON.stringify(enlarged)}`);
        problems.push(...errors);
        await close();
      }
    }
    expect(problems).toEqual([]);
  }, 180_000);

  it('shows the whole preview, border and watermark included, on every screen shape', async () => {
    const clipped: string[] = [];
    for (const [width, height] of [[320, 568], [360, 640], [360, 740], [412, 780], [360, 480], [740, 360], [800, 500], [900, 420], [980, 1900], [1024, 600], [1280, 800]] as const) {
      const { page, close } = await openPage(harness, '/short', { viewport: { width, height }, hasTouch: true });
      // The share button and a status line make the footer as tall as it gets.
      await page.evaluate(() => { Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true }); Object.defineProperty(navigator, 'share', { value: () => Promise.resolve(), configurable: true }); });
      await open(page);
      for (const text of [18, 24, 36]) for (const dimension of SIZES) {
        // Larger text and the line shown after a download both make the dialog's head and foot taller.
        await page.locator('html').evaluate((element, value) => { element.style.fontSize = `${value}px`; }, text);
        await choose(page, 'size', dimension.id);
        await settled(page);
        await downloadButton(page).click();
        await dialog(page).getByRole('status').filter({ hasText: 'Download started' }).waitFor();
        // On narrow screens the preview pins itself to the top once the text box has scrolled past it.
        await dialog(page).locator('.quote-dialog__preview').evaluate((element) => element.scrollIntoView({ block: 'start' }));
        const hidden = await canvas(page).evaluate((element) => {
          const box = element.getBoundingClientRect();
          // The part of the canvas that every clipping ancestor and the screen leave visible.
          let top = 0, left = 0, bottom = innerHeight, right = innerWidth;
          for (let node = element.parentElement; node; node = node.parentElement) {
            if (getComputedStyle(node).overflow === 'visible') continue;
            const r = node.getBoundingClientRect();
            top = Math.max(top, r.top); left = Math.max(left, r.left); bottom = Math.min(bottom, r.bottom); right = Math.min(right, r.right);
          }
          const ratio = box.width / box.height - (element as HTMLCanvasElement).width / (element as HTMLCanvasElement).height;
          return { below: Math.round(box.bottom - bottom), above: Math.round(top - box.top), side: Math.round(Math.max(box.right - right, left - box.left)), distorted: Math.abs(ratio) > 0.02, height: Math.round(box.height) };
        });
        if (hidden.below > 0 || hidden.above > 0 || hidden.side > 0 || hidden.distorted || hidden.height < 80) clipped.push(`${width}x${height} text${text} ${dimension.id} ${JSON.stringify(hidden)}`);
      }
      await close();
    }
    expect(clipped).toEqual([]);
  }, 180_000);

  it('offers sharing only where files can be shared, sends the file alone, and handles failures', async () => {
    const without = await openPage(harness, '/short');
    await without.page.evaluate(() => { Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true }); });
    await open(without.page);
    expect(await without.page.locator('[data-share-image]').isHidden()).toBe(true);
    await without.close();

    const { page, errors, close } = await openPage(harness, '/short');
    await page.evaluate(() => {
      Object.assign(window, { shared: [], fail: '' });
      Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: (data: { files: File[] }) => {
        const state = window as unknown as { shared: unknown[]; fail: string };
        state.shared.push([Object.keys(data), data.files.map((file) => `${file.name} ${file.type} ${file.size > 1000}`)]);
        return state.fail ? Promise.reject(new DOMException('x', state.fail)) : Promise.resolve();
      } });
    });
    await open(page);
    const button = page.locator('[data-share-image]');
    await button.click();
    expect(await page.evaluate('window.shared')).toEqual([[['files'], ['quotation.jpg image/jpeg true']]]);
    await page.evaluate("window.fail = 'AbortError'");
    await button.click();
    expect(await dialog(page).getByRole('status').innerText()).toBe('');
    await page.evaluate("window.fail = 'NotAllowedError'");
    await button.click();
    await dialog(page).getByRole('status').filter({ hasText: 'Use Download JPG instead' }).waitFor();
    // Export failure, then recovery.
    await page.evaluate(() => {
      const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'toBlob')!;
      Object.assign(window, { restore: () => Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', original) });
      HTMLCanvasElement.prototype.toBlob = function toBlob(callback: BlobCallback) { callback(null); };
    });
    await choose(page, 'size', 'portrait');
    await dialog(page).getByRole('status').filter({ hasText: 'could not be created' }).waitFor();
    expect(await downloadButton(page).isDisabled()).toBe(true);
    await page.evaluate('window.restore()');
    await dialog(page).getByRole('button', { name: 'Try again' }).click();
    await settled(page);
    expect(errors).toEqual([]);
    await close();

    const fonts = await openPage(harness, '/short');
    await fonts.page.evaluate(() => { Object.defineProperty(document.fonts, 'load', { configurable: true, value: () => Promise.reject(new Error('offline')) }); });
    await fonts.page.getByRole('button', { name: 'Create image' }).click();
    await dialog(fonts.page).getByRole('status').filter({ hasText: 'could not be prepared' }).waitFor();
    expect(await downloadButton(fonts.page).isDisabled()).toBe(true);
    expect(await dialog(fonts.page).getByRole('button', { name: 'Try again' }).isVisible()).toBe(true);
    expect(fonts.errors).toEqual([]);
    await fonts.close();
  });

  it('writes a review sheet of every template and corner style', async () => {
    const { page, close } = await openPage(harness, '/short', { viewport: { width: 1280, height: 900 } });
    await open(page);
    const shots: string[] = [];
    for (const dimension of SIZES) for (const corners of ['square', 'rounded']) for (const template of TEMPLATES) {
      await choose(page, 'template', template.id);
      await choose(page, 'size', dimension.id);
      await choose(page, 'corners', corners);
      await settled(page);
      shots.push(await canvas(page).evaluate((element: HTMLCanvasElement) => element.toDataURL('image/png')));
    }
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    const sheet = await (await harness.browser.newContext({ viewport: { width: 1180, height: 800 } })).newPage();
    await sheet.setContent(`<body style="margin:0;padding:16px;background:#8a8f91;display:grid;grid-template-columns:repeat(4,270px);gap:16px;align-items:start">${shots.map((src) => `<img src="${src}" style="width:270px">`).join('')}</body>`, { waitUntil: 'load' });
    await sheet.screenshot({ path: '.verification/review-06-4/all-24.png', fullPage: true });
    await sheet.context().close();
    await close();
  }, 120_000);
});

describe('image text and window', () => {
  const editor = (page: Opened['page']) => page.getByLabel('Text in the image');
  const words = async (page: Opened['page']) => (await lastDrawing(page)).map((item) => item.text).join(' ');
  const EDITED = 'Only these invented words belong in the picture.';

  it('draws, downloads and shares the edited text while the page keeps the passage', async () => {
    const { page, errors, posts, close } = await openPage(harness, '/short');
    await page.evaluate(() => {
      Object.assign(window, { shared: [] });
      Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: (data: { files: File[] }) => { (window as unknown as { shared: number[] }).shared.push(data.files[0]!.size); return Promise.resolve(); } });
    });
    const passage = await page.locator('.reading-passage').innerText();
    const copy = await page.locator('[data-copy-text]').inputValue();
    await record(page);
    await open(page);
    // The box starts with the passage shown on the page.
    const original = await editor(page).inputValue();
    expect(original.replace(/\s+/g, '')).toBe(passage.replace(/\s+/g, ''));
    const first = (await save(page)).bytes;
    await clearDrawn(page);
    await editor(page).fill(EDITED);
    // Pressed at once, before the redraw: the file must still carry the new words.
    const { bytes } = await save(page);
    expect(bytes.equals(first)).toBe(false);
    expect(await words(page)).toContain('invented words');
    expect(await words(page)).not.toContain('woods');
    expect(await canvas(page).getAttribute('aria-label')).toContain(EDITED);
    await page.locator('[data-share-image]').click();
    const matching = await canvas(page).evaluate((element: HTMLCanvasElement) => new Promise<number>((resolve) => element.toBlob((blob) => resolve(blob!.size), 'image/jpeg', 0.92)));
    expect(await page.evaluate('window.shared')).toEqual([matching]);
    // Design changes keep the edited words.
    for (const [group, value] of [['template', 'forest'], ['size', 'story'], ['corners', 'rounded']] as const) await choose(page, group, value);
    await page.getByLabel(/Website watermark/).uncheck();
    await settled(page);
    expect(await editor(page).inputValue()).toBe(EDITED);
    await page.getByRole('button', { name: 'Close' }).click();
    await dialog(page).waitFor({ state: 'detached' });
    expect(await page.locator('.reading-passage').innerText()).toBe(passage);
    expect(await page.locator('[data-copy-text]').inputValue()).toBe(copy);
    expect(posts.length).toBe(0);
    await open(page);
    expect(await editor(page).inputValue()).toBe(original);
    expect(errors).toEqual([]);
    await close();
  });

  it('explains empty and over-long text instead of making an image, and recovers', async () => {
    const { page, errors, close } = await openPage(harness, '/short');
    await open(page);
    for (const [value, message] of [['', 'Type some text'], ['x'.repeat(1001), 'Shorten the text']] as const) {
      await editor(page).fill(value);
      await dialog(page).getByRole('status').filter({ hasText: message }).waitFor();
      expect([await downloadButton(page).isDisabled(), await canvas(page).isHidden()]).toEqual([true, true]);
    }
    await editor(page).fill('x'.repeat(40));
    await settled(page);
    expect(await canvas(page).isVisible()).toBe(true);
    expect(errors).toEqual([]);
    await close();
  });

  it('keeps buttons and controls still while design choices, downloads and shares happen', async () => {
    for (const options of [mobile, { viewport: { width: 1280, height: 800 } }]) {
      const { page, errors, close } = await openPage(harness, '/short', options);
      await page.evaluate(() => { Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true }); Object.defineProperty(navigator, 'share', { value: () => Promise.resolve(), configurable: true }); });
      await open(page);
      const measure = () => dialog(page).evaluate((element) => ['.quote-dialog__text', '.quote-dialog__preview', '.quote-dialog__controls', '.quote-dialog__foot', '[data-download]'].map((selector) => { const box = element.querySelector(selector)!.getBoundingClientRect(); return `${selector} ${Math.round(box.top)} ${Math.round(box.height)}`; }));
      const before = await measure();
      await page.evaluate(() => {
        Object.assign(window, { flicker: 0, kept: document.querySelector('dialog.quote-dialog') });
        new MutationObserver(() => { (window as unknown as { flicker: number }).flicker += 1; }).observe(document.querySelector('[data-download]')!, { attributes: true, attributeFilter: ['disabled'] });
      });
      for (const [group, value] of [['template', 'black'], ['size', 'story'], ['size', 'portrait'], ['corners', 'rounded']] as const) {
        await choose(page, group, value);
        await page.waitForTimeout(200);
        await dialog(page).locator('.quote-dialog__controls, .quote-dialog__body').evaluateAll((nodes) => { for (const node of nodes) node.scrollTop = 0; });
        expect(await measure(), `${group} ${value}`).toEqual(before);
      }
      await save(page);
      await page.locator('[data-share-image]').click();
      await page.waitForTimeout(200);
      expect(await measure()).toEqual(before);
      expect(await page.evaluate("[window.flicker, window.kept === document.querySelector('dialog.quote-dialog')]")).toEqual([0, true]);
      expect(errors).toEqual([]);
      await close();
    }
  });

  it('closes from the X or outside it, and stays open for anything inside', async () => {
    for (const [width, height, touch] of [[320, 640, true], [360, 740, true], [1280, 800, false]] as const) {
      const { page, errors, close } = await openPage(harness, '/short', { viewport: { width, height }, hasTouch: touch, isMobile: touch });
      const press = (x: number, y: number) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
      await open(page);
      const box = (await dialog(page).boundingBox())!;
      // Bare space in the head and footer, the text box, and the preview.
      for (const [x, y] of [[box.x + box.width / 2, box.y + 8], [box.x + 4, box.y + box.height - 4]] as const) await press(x, y);
      await editor(page).click();
      await canvas(page).click();
      await save(page);
      // A drag that starts in the text box and ends outside.
      const field = (await editor(page).boundingBox())!;
      await page.mouse.move(field.x + 20, field.y + 20);
      await page.mouse.down();
      await page.mouse.move(2, 2);
      await page.mouse.up();
      await page.waitForTimeout(150);
      expect(await dialog(page).count(), `${width}`).toBe(1);
      await press(box.x / 2, height / 2);
      await dialog(page).waitFor({ state: 'detached' });
      await open(page);
      const cross = dialog(page).getByRole('button', { name: 'Close' });
      expect(await cross.innerText()).toBe('');
      const at = (await cross.boundingBox())!;
      expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width - (at.x + at.width)).toBeLessThan(24);
      await press(at.x + at.width / 2, at.y + at.height / 2);
      await dialog(page).waitFor({ state: 'detached' });
      expect(errors).toEqual([]);
      await close();
    }
  });

  const AUTHOR = 'Henry David Thoreau';
  const keepBox = (page: Opened['page']) => page.getByRole('checkbox', { name: 'Keep author name' });
  const label = (page: Opened['page']) => canvas(page).getAttribute('aria-label');
  /** The file on screen, as the export would make it. */
  const onScreen = (page: Opened['page']) => canvas(page).evaluate((element: HTMLCanvasElement) => new Promise<string>((resolve) => element.toBlob((blob) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]!);
    reader.readAsDataURL(blob!);
  }, 'image/jpeg', 0.92)));
  const stubShare = (page: Opened['page']) => page.evaluate(() => {
    Object.assign(window, { shared: '' });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: (data: { files: File[] }) => new Promise<void>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => { (window as unknown as { shared: string }).shared = (reader.result as string).split(',')[1]!; resolve(); };
      reader.readAsDataURL(data.files[0]!);
    }) });
  });
  /** Download and share both carry exactly what the preview shows. */
  const sameEverywhere = async (page: Opened['page'], when: string) => {
    await settled(page);
    // Downloaded first: pressing it also finishes a redraw that typing has only scheduled.
    const downloaded = (await save(page)).bytes.toString('base64');
    const expected = await onScreen(page);
    expect(downloaded === expected, `download ${when}`).toBe(true);
    await page.evaluate("window.shared = ''");
    await page.locator('[data-share-image]').click();
    await page.waitForFunction(() => (window as unknown as { shared: string }).shared !== '');
    expect(await page.evaluate('window.shared') === expected, `share ${when}`).toBe(true);
  };

  it('leaves the author out of edited text unless asked, and keeps that choice while typing goes on', async () => {
    const { page, errors, posts, close } = await openPage(harness, '/short');
    await stubShare(page);
    const authors = await page.locator('[data-image]').getAttribute('data-authors');
    const passage = await page.locator('.reading-passage').innerText();
    await record(page);
    await open(page);
    expect(await keepBox(page).isVisible()).toBe(false);
    expect(await words(page)).toContain(AUTHOR);
    const original = await editor(page).inputValue();
    const initial = await onScreen(page);

    const state = async (when: string, named: boolean) => {
      await settled(page);
      await sameEverywhere(page, when);
      expect([await keepBox(page).isVisible(), await keepBox(page).isChecked()], when).toEqual([true, named]);
      expect((await words(page)).includes(AUTHOR), when).toBe(named);
      expect((await label(page))!.includes(AUTHOR), when).toBe(named);
    };
    await clearDrawn(page);
    await editor(page).fill(EDITED);
    await state('after editing', false);
    const without = await onScreen(page);
    // The choice sits next to the text box, with a finger-sized target.
    const [field, choice] = [(await editor(page).boundingBox())!, (await page.locator('label:has([name="quote-keep-author"])').boundingBox())!];
    expect([choice.y >= field.y + field.height, choice.y - (field.y + field.height) < 12, choice.height >= 44]).toEqual([true, true, true]);
    await clearDrawn(page);
    await keepBox(page).check();
    await state('after keeping', true);
    expect(await onScreen(page) === without).toBe(false);
    await clearDrawn(page);
    await keepBox(page).uncheck();
    await state('after unchecking', false);
    expect(await onScreen(page) === without).toBe(true);
    await keepBox(page).focus();
    await clearDrawn(page);
    await page.keyboard.press('Space');
    await state('by keyboard', true);
    // Typing on, one character at a time, never changes the choice.
    await editor(page).press('End');
    for (const key of ' Again.') {
      await editor(page).pressSequentially(key);
      expect(await keepBox(page).isChecked(), `after typing "${key}"`).toBe(true);
    }
    await editor(page).press('Backspace');
    await clearDrawn(page);
    await editor(page).pressSequentially('!');
    await state('after further typing', true);
    // Only the reader unticks it, and unticked stays unticked.
    await keepBox(page).uncheck();
    await clearDrawn(page);
    await editor(page).pressSequentially(' More.');
    await state('typing while unticked', false);
    await keepBox(page).check();

    // The passage's own words carry the name again, with nothing to choose.
    await clearDrawn(page);
    await editor(page).fill(original);
    await settled(page);
    expect(await keepBox(page).isVisible()).toBe(false);
    await sameEverywhere(page, 'restored');
    expect(await onScreen(page) === initial).toBe(true);
    // The choice is separate from the text: edited again, it is as the reader left it.
    await clearDrawn(page);
    await editor(page).fill(EDITED);
    await state('edited after restoring', true);
    expect(await dialog(page).innerText()).not.toMatch(/Edits change this image|saved passage/i);

    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await dialog(page).waitFor({ state: 'detached' });
    expect(await page.locator('[data-image]').getAttribute('data-authors')).toBe(authors);
    expect(await page.locator('.reading-passage').innerText()).toBe(passage);
    expect([posts.length, errors]).toEqual([0, []]);
    await close();
  });

  it('draws the choice small, with a full-size target, and clips no control in either orientation', async () => {
    mkdirSync('.verification/previews', { recursive: true });
    const problems: string[] = [];
    for (const [width, height] of [[320, 568], [360, 740], [568, 320], [667, 375], [740, 360], [844, 390], [915, 412], [1280, 800]] as const) {
      const { page, errors, close } = await openPage(harness, '/short', { viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 });
      await stubShare(page);
      await open(page);
      await editor(page).fill(EDITED);
      // The preview redraws by itself once typing pauses.
      await page.waitForFunction((words) => document.querySelector('.quote-dialog__preview canvas')!.getAttribute('aria-label')!.includes(words), EDITED);
      const drawn = await keepBox(page).evaluate((box) => {
        const label = box.parentElement!;
        return [box.getBoundingClientRect().width, parseFloat(getComputedStyle(label).fontSize), label.getBoundingClientRect().height >= 44];
      });
      if (!((drawn[0] as number) <= 16 && (drawn[1] as number) <= 12 && drawn[2])) problems.push(`${width}x${height} checkbox ${JSON.stringify(drawn)}`);
      // The close, download and share buttons are wholly inside the window and on screen, with nothing scrolled.
      const clipped = await dialog(page).evaluate((element) => {
        const frame = element.getBoundingClientRect();
        const out = [...element.querySelectorAll<HTMLElement>('[data-close], [data-download], [data-share-image]')].filter((node) => {
          const box = node.getBoundingClientRect();
          return box.top < frame.top - 0.5 || box.bottom > Math.min(frame.bottom, innerHeight) + 0.5 || box.left < frame.left || box.right > frame.right + 0.5;
        }).map((node) => node.getAttribute('class') ?? node.textContent);
        const wide = [element, ...element.querySelectorAll<HTMLElement>('.quote-dialog__body, .quote-dialog__text, .quote-dialog__controls, .quote-dialog__foot')].filter((node) => node.scrollWidth > node.clientWidth + 1).length;
        return { out, wide, scrolls: element.scrollHeight - element.clientHeight };
      });
      if (clipped.out.length || clipped.wide || clipped.scrolls > 1) problems.push(`${width}x${height} ${JSON.stringify(clipped)}`);
      await page.screenshot({ path: `.verification/previews/dialog-fit-${width}x${height}.png` });
      problems.push(...errors);
      await close();
    }
    expect(problems).toEqual([]);
  }, 120_000);

  it('keeps the author choice through every template, size and corner style', async () => {
    const { page, errors, close } = await openPage(harness, '/short');
    await stubShare(page);
    await record(page);
    await open(page);
    await editor(page).fill(EDITED);
    await settled(page);
    for (const named of [false, true]) {
      await keepBox(page).setChecked(named);
      for (const template of TEMPLATES) for (const dimension of SIZES) for (const corners of ['square', 'rounded']) {
        await choose(page, 'template', template.id);
        await choose(page, 'size', dimension.id);
        await choose(page, 'corners', corners === 'square' ? 'rounded' : 'square');
        await clearDrawn(page);
        await choose(page, 'corners', corners);
        await settled(page);
        const when = `${template.id} ${dimension.id} ${corners} named=${named}`;
        const drawn = (await lastDrawing(page)).map((item) => item.text).join('').replace(/\s+/g, '').toLowerCase();
        expect(drawn, when).toBe(`${EDITED}${named ? AUTHOR : ''}${WATERMARK}`.replace(/\s+/g, '').toLowerCase());
        expect(await keepBox(page).isChecked(), when).toBe(named);
      }
      await sameEverywhere(page, `all choices, named=${named}`);
      await page.getByLabel(/Website watermark/).uncheck();
      await sameEverywhere(page, `no watermark, named=${named}`);
      await page.getByLabel(/Website watermark/).check();
    }
    expect(errors).toEqual([]);
    await close();
  }, 240_000);

  it('restores every author, offers no choice without one, and fits small and wide screens', async () => {
    const verse = await openPage(harness, '/verse');
    await record(verse.page);
    await open(verse.page);
    await editor(verse.page).fill(EDITED);
    await settled(verse.page);
    await clearDrawn(verse.page);
    await keepBox(verse.page).check();
    await settled(verse.page);
    expect(await words(verse.page)).toContain('Anonymous Poet, Second Hand');
    await verse.close();

    const unsigned = await openPage(harness, '/unsigned');
    await open(unsigned.page);
    await editor(unsigned.page).fill(EDITED);
    await settled(unsigned.page);
    expect(await keepBox(unsigned.page).isVisible()).toBe(false);
    await unsigned.close();

    mkdirSync('.verification/previews', { recursive: true });
    for (const [width, height, theme] of [[320, 568, 'light'], [360, 740, 'dark'], [740, 360, 'light'], [1280, 800, 'light']] as const) {
      const { page, errors, close } = await openPage(harness, '/short', { viewport: { width, height }, hasTouch: width < 760, isMobile: width < 760, colorScheme: theme });
      await open(page);
      await editor(page).fill(EDITED);
      await settled(page);
      await keepBox(page).check();
      await settled(page);
      await page.screenshot({ path: `.verification/previews/dialog-author-${width}.png` });
      expect(await dialog(page).evaluate((element) => [element, ...element.querySelectorAll('.quote-dialog__body, .quote-dialog__text, .quote-dialog__controls')].every((node) => node.scrollWidth <= node.clientWidth + 1)), `${width}`).toBe(true);
      await dialog(page).locator('.quote-dialog__preview').evaluate((element) => element.scrollIntoView({ block: 'start' }));
      const [shown, body] = [(await canvas(page).boundingBox())!, (await dialog(page).locator('.quote-dialog__body').boundingBox())!];
      expect([shown.height >= 80, shown.y >= body.y - 1, shown.y + shown.height <= body.y + body.height + 1], `${width}`).toEqual([true, true, true]);
      expect(errors).toEqual([]);
      await close();
    }
  });

  it('keeps the text box usable when a keyboard covers part of the screen', async () => {
    mkdirSync('.verification/previews', { recursive: true });
    const { page, errors, close } = await openPage(harness, '/short', mobile);
    await open(page);
    await page.screenshot({ path: '.verification/previews/dialog-360.png' });
    await dialog(page).locator('.quote-dialog__preview').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    const room = await dialog(page).evaluate((element) => element.querySelector('.quote-dialog__body')!.getBoundingClientRect().bottom - element.querySelector('.quote-dialog__preview')!.getBoundingClientRect().bottom);
    expect(room).toBeGreaterThan(180);
    await page.screenshot({ path: '.verification/previews/dialog-360-controls.png' });
    await dialog(page).locator('.quote-dialog__body').evaluate((element) => { element.scrollTop = 0; });
    const wide = await openPage(harness, '/short', { viewport: { width: 1280, height: 800 } });
    await open(wide.page);
    await wide.page.screenshot({ path: '.verification/previews/dialog-1280.png' });
    await wide.close();
    await editor(page).click();
    // Stands in for the on-screen keyboard: the visible area shrinks while the page keeps its height.
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => 400 });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    });
    const [box, field] = [await dialog(page).boundingBox(), await editor(page).boundingBox()];
    expect(box!.y + box!.height).toBeLessThanOrEqual(401);
    expect([field!.y >= 0, field!.y + field!.height <= 400]).toEqual([true, true]);
    await page.screenshot({ path: '.verification/previews/dialog-keyboard.png' });
    expect(errors).toEqual([]);
    await close();
  });
});
