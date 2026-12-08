/** The image editor, used by the dialog on a passage and by the Create Image page. Loaded only when needed; everything happens on the reader's device. */
import styles from './dialog.css?inline';
import { blankLayout, layout, normalise, type Measure } from './layout.ts';
import { IMAGE_LIMIT, imageAllowed, imageLength } from './limit.ts';
import { canvasMeasure, loadFonts, render, toJpeg } from './render.ts';
import { DEFAULTS, SIZES, TEMPLATES, WATERMARK, type Options } from './templates.ts';

const FILE_NAME = 'quotation.jpg';

const SVG = 'http://www.w3.org/2000/svg';

function crossIcon(parent: Element): void {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: '22', height: '22', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'aria-hidden': 'true' })) svg.setAttribute(name, value);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M6 6l12 12M18 6L6 18');
  svg.appendChild(path);
  parent.appendChild(svg);
}

type Props = Record<string, string>;
function make<K extends keyof HTMLElementTagNameMap>(parent: Node, tag: K, props: Props = {}, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  if (text) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function addStyles(): void {
  if (!document.querySelector('style[data-quote-image]')) make(document.head, 'style', { 'data-quote-image': '' }, styles);
}

function canShareFiles(): boolean {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
      && navigator.canShare({ files: [new File([''], FILE_NAME, { type: 'image/jpeg' })] });
  } catch { return false; }
}

export interface QuoteEditor { editor: HTMLTextAreaElement; dispose: () => void }

/** Builds the text box, preview, choices and file buttons inside `host`. With no `authors` no name is ever drawn or offered. */
export function mountQuoteEditor(host: HTMLElement, { body = '', authors = [], placeholder = '', blankPreview = false }: { body?: string; authors?: string[]; placeholder?: string; blankPreview?: boolean } = {}): QuoteEditor {
  addStyles();
  const original = normalise(body);
  // What the image says. It starts as the given text and may be edited; a passage itself is never touched.
  let text = original;
  const options: Options = { ...DEFAULTS };
  let measure: Measure | null = null;
  let blob: Blob | null = null;
  let generation = 0;
  let timer = 0;
  let pending: Promise<void> = Promise.resolve();
  const urls = new Set<string>();

  const main = make(host, 'div', { class: 'quote-dialog__body' });
  const field = make(main, 'div', { class: 'quote-dialog__text' });
  const fieldHead = make(field, 'div', { class: 'quote-dialog__text-head' });
  make(fieldHead, 'label', { for: 'quote-dialog-text' }, 'Text in the image');
  const count = make(fieldHead, 'span', { id: 'quote-dialog-count' });
  const editor = make(field, 'textarea', { id: 'quote-dialog-text', rows: '3', dir: 'auto', 'aria-describedby': 'quote-dialog-count' });
  editor.value = original;
  if (placeholder) editor.setAttribute('placeholder', placeholder);
  // Edited words are not necessarily the author's, so their name is then left out unless asked for.
  // The box holds the reader's choice: only they change it, never the typing.
  const keep = make(field, 'label', { class: 'quote-dialog__check quote-dialog__keep' });
  const keepAuthor = make(keep, 'input', { type: 'checkbox', name: 'quote-keep-author' });
  make(keep, 'span', {}, 'Keep author name');
  keep.hidden = true;
  const credited = () => (text === original || keepAuthor.checked ? authors : []);
  keepAuthor.addEventListener('change', () => refresh());
  const preview = make(main, 'div', { class: 'quote-dialog__preview' });
  const canvas = make(preview, 'canvas', { role: 'img', width: '1080', height: '1080', 'aria-label': 'Image preview' });
  const controls = make(main, 'div', { class: 'quote-dialog__controls' });
  const foot = make(host, 'div', { class: 'quote-dialog__foot' });
  const status = make(foot, 'p', { class: 'quote-dialog__status', role: 'status' });
  const download = make(foot, 'button', { type: 'button', class: 'quote-dialog__primary', 'data-download': '' }, 'Download JPG');
  const share = make(foot, 'button', { type: 'button', 'data-share-image': '' }, 'Share image');
  const retry = make(foot, 'button', { type: 'button', 'data-retry': '' }, 'Try again');
  share.hidden = !canShareFiles();
  retry.hidden = true;

  const group = (legend: string, className: string) => {
    const set = make(controls, 'fieldset');
    make(set, 'legend', {}, legend);
    return make(set, 'div', { class: className });
  };
  const choice = (parent: HTMLElement, name: string, value: string, checked: boolean, chosen: () => void) => {
    const label = make(parent, 'label', { class: 'quote-dialog__choice' });
    const input = make(label, 'input', { type: 'radio', name: `quote-${name}`, value });
    input.checked = checked;
    input.addEventListener('change', () => { chosen(); refresh(); });
    return label;
  };

  const templates = group('Template', 'quote-dialog__templates');
  const thumbnails = TEMPLATES.map((template) => {
    const label = choice(templates, 'template', template.id, template.id === options.template, () => { options.template = template.id; });
    const thumbnail = make(label, 'canvas', { 'aria-hidden': 'true', width: '152', height: '152' });
    make(label, 'span', {}, template.name);
    return { template, thumbnail };
  });
  const sizes = group('Size', 'quote-dialog__choices');
  for (const size of SIZES) make(choice(sizes, 'size', size.id, size.id === options.size, () => { options.size = size.id; }), 'span', {}, `${size.name} ${size.ratio}`);
  const corners = group('Corners', 'quote-dialog__choices');
  for (const [value, name] of [['square', 'Square corners'], ['rounded', 'Rounded']] as const) {
    make(choice(corners, 'corners', value, (value === 'rounded') === options.rounded, () => { options.rounded = value === 'rounded'; drawThumbnails(); }), 'span', {}, name);
  }
  const mark = make(controls, 'label', { class: 'quote-dialog__check' });
  const watermark = make(mark, 'input', { type: 'checkbox', name: 'quote-watermark' });
  watermark.checked = options.watermark;
  make(mark, 'span', {}, `Website watermark (${WATERMARK})`);
  watermark.addEventListener('change', () => { options.watermark = watermark.checked; refresh(); });

  const showCount = () => {
    const length = imageLength(editor.value);
    count.textContent = `${length.toLocaleString('en')} / ${IMAGE_LIMIT.toLocaleString('en')}`;
    count.toggleAttribute('data-over', length > IMAGE_LIMIT);
  };
  showCount();
  editor.addEventListener('input', () => {
    text = normalise(editor.value);
    // The passage's own words always carry the name, so there is nothing to choose.
    keep.hidden = !authors.length || text === original;
    showCount();
    // Whatever was prepared no longer matches; redraw once typing pauses.
    generation += 1;
    blob = null;
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, 150);
  });

  function drawThumbnails(): void {
    if (!measure) return;
    for (const { template, thumbnail } of thumbnails) {
      const sample = layout({ text: 'Aa', authors: [], options: { ...options, template: template.id, size: 'square', watermark: false }, sizes: { min: 100, max: 360 } }, measure);
      if (sample) render(thumbnail, sample, 152 / 1080);
    }
  }

  const ready = (value: boolean) => { download.disabled = !value; share.disabled = !value; };

  function refresh(): void {
    window.clearTimeout(timer);
    timer = 0;
    pending = update();
  }

  /** The file for exactly what is on screen now, finishing a redraw that is still on its way. */
  async function prepared(): Promise<Blob | null> {
    if (timer) refresh();
    await pending;
    return blob;
  }

  const refuse = (message: string) => { ready(false); status.textContent = message; };
  /** No file can be made of this: the preview shows the bare design where asked for, and nothing otherwise. */
  const noImage = (message: string) => {
    canvas.hidden = !blankPreview;
    if (blankPreview) {
      render(canvas, blankLayout(options));
      canvas.setAttribute('aria-label', 'Image preview: the chosen design with no text');
    }
    refuse(message);
  };

  /** Redraws with the current choices. The file is prepared now, so that sharing can start directly from the tap. */
  async function update(): Promise<void> {
    const current = ++generation;
    blob = null;
    retry.hidden = true;
    if (!measure) return;
    // The buttons keep their state while redrawing, so that nothing flickers; they wait for the new file when pressed.
    try {
      if (!text.trim() || !imageAllowed(text)) {
        // An image of other wording would be misleading, so none is shown.
        noImage(text.trim() ? `Shorten the text to ${IMAGE_LIMIT.toLocaleString('en')} characters or fewer to make an image.` : 'Type some text to make an image.');
        return;
      }
      const names = credited();
      const result = layout({ text, authors: names, options }, measure);
      if (!result) {
        // Only an unusual number of line breaks can do this within the length limit.
        noImage('This text has too many lines to fit this size. Try a taller size.');
        return;
      }
      canvas.hidden = false;
      render(canvas, result);
      canvas.setAttribute('aria-label', `Image preview: ${[text, names.join(', '), options.watermark ? WATERMARK : ''].filter(Boolean).join('. ')}`);
      const made = await toJpeg(canvas);
      if (current !== generation) return;
      blob = made;
      status.textContent = '';
      ready(true);
    } catch {
      if (current !== generation) return;
      refuse('The image could not be created on this device.');
      retry.hidden = false;
    }
  }

  async function start(): Promise<void> {
    ready(false);
    retry.hidden = true;
    status.textContent = 'Preparing…';
    try {
      await loadFonts();
      measure = canvasMeasure();
      drawThumbnails();
      refresh();
      await pending;
    } catch {
      canvas.hidden = true;
      status.textContent = 'The image could not be prepared because its fonts or drawing surface are unavailable. Check your connection and try again.';
      retry.hidden = false;
    }
  }

  retry.addEventListener('click', () => { if (measure) refresh(); else void start(); });
  download.addEventListener('click', () => void (async () => {
    const file = blob && !timer ? blob : await prepared();
    if (!file || !host.isConnected) return;
    const url = URL.createObjectURL(file);
    urls.add(url);
    const link = make(host, 'a', { href: url, download: FILE_NAME, hidden: '' });
    link.click();
    link.remove();
    // Revoked later: revoking at once can cancel the download.
    window.setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 30_000);
    status.textContent = 'Download started.';
  })());
  share.addEventListener('click', () => void (async () => {
    // Usually ready, so that sharing starts directly from the tap.
    const file = blob && !timer ? blob : await prepared();
    if (!file) return;
    try {
      // The file alone: no title, text or address goes with it.
      await navigator.share({ files: [new File([file], FILE_NAME, { type: 'image/jpeg' })] });
      status.textContent = '';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      status.textContent = 'Sharing did not work here. Use Download JPG instead.';
    }
  })());
  void start();

  return {
    editor,
    dispose() {
      window.clearTimeout(timer);
      generation += 1;
      blob = null;
      // Give back canvas memory and temporary addresses at once.
      for (const node of host.querySelectorAll('canvas')) { node.width = 0; node.height = 0; }
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}

export function openQuoteImage({ body, authors, opener }: { body: string; authors: string[]; opener: HTMLElement }): void {
  if (document.querySelector('dialog.quote-dialog') || !imageAllowed(body)) return;
  const dialog = make(document.body, 'dialog', { class: 'quote-dialog', 'aria-labelledby': 'quote-dialog-title' });
  const head = make(dialog, 'div', { class: 'quote-dialog__head' });
  make(head, 'h2', { id: 'quote-dialog-title' }, 'Create image');
  const close = make(head, 'button', { type: 'button', class: 'quote-dialog__close', 'data-close': '', 'aria-label': 'Close', title: 'Close' });
  crossIcon(close);
  const { editor, dispose } = mountQuoteEditor(dialog, { body, authors });
  close.addEventListener('click', () => dialog.close());

  // A press that both starts and ends outside the window closes it; dragging out of the text box does not.
  const outside = (event: MouseEvent) => {
    if (event.target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (event) => { pressedOutside = outside(event); });
  dialog.addEventListener('click', (event) => {
    if (pressedOutside && outside(event)) dialog.close();
    pressedOutside = false;
  });

  // An on-screen keyboard covers the page without resizing it, so the window follows what is still visible.
  const viewport = window.visualViewport;
  const fit = () => {
    if (!viewport) return;
    const covered = viewport.scale === 1 && window.innerHeight - viewport.height > 120;
    dialog.toggleAttribute('data-keyboard', covered);
    dialog.style.setProperty('--quote-visible', `${viewport.height}px`);
    dialog.style.setProperty('--quote-offset', `${viewport.offsetTop}px`);
    if (covered && document.activeElement === editor) editor.scrollIntoView({ block: 'nearest' });
  };
  viewport?.addEventListener('resize', fit);
  viewport?.addEventListener('scroll', fit);

  dialog.addEventListener('close', () => {
    viewport?.removeEventListener('resize', fit);
    viewport?.removeEventListener('scroll', fit);
    dispose();
    dialog.remove();
    if (opener.isConnected) opener.focus({ preventScroll: true });
  });

  dialog.showModal();
  dialog.querySelector<HTMLInputElement>('input[name="quote-template"]:checked')?.focus({ preventScroll: true });
  // Some engines scroll the focused choice into view despite preventScroll; the window must open at its start, with the preview above the controls.
  dialog.querySelector('.quote-dialog__body')?.scrollTo({ top: 0, behavior: 'instant' });
}
