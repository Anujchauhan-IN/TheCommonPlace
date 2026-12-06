/** The one renderer: the preview canvas is also the exported image. */
import type { Layout, Measure } from './layout.ts';
import { FACES } from './templates.ts';

type Context = CanvasRenderingContext2D;

function context(canvas: HTMLCanvasElement): Context {
  const found = canvas.getContext('2d');
  if (!found) throw new Error('Canvas is unavailable.');
  return found;
}

export async function loadFonts(): Promise<void> {
  const loaded = await Promise.all(FACES.map((face) => document.fonts.load(face)));
  if (loaded.some((faces) => !faces.length || faces.some((face) => face.status !== 'loaded'))) throw new Error('A font could not be loaded.');
}

export function canvasMeasure(): Measure {
  const ctx = context(document.createElement('canvas'));
  return (text, font, tracking) => { ctx.font = font; return ctx.measureText(text).width + tracking * [...text].length; };
}

function rounded(ctx: Context, x: number, y: number, width: number, height: number, radius: number): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

/** `scale` is for thumbnails only; the preview and export are drawn at full size. */
export function render(canvas: HTMLCanvasElement, { template, geometry, runs, rule }: Layout, scale = 1): void {
  const { width, height, card, radius, band } = geometry;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = context(canvas);
  ctx.scale(scale, scale);
  // JPEG has no transparency: every pixel is painted.
  ctx.fillStyle = radius ? template.surround : template.background;
  ctx.fillRect(0, 0, width, height);
  rounded(ctx, card.x, card.y, card.width, card.height, radius);
  ctx.fillStyle = template.background;
  ctx.fill();
  if (template.band) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = template.band;
    ctx.fillRect(card.x, card.y, card.width, band);
    ctx.restore();
  }
  if (template.frame) {
    const inset = 38;
    rounded(ctx, card.x + inset, card.y + inset, card.width - 2 * inset, card.height - 2 * inset, radius / 2);
    ctx.strokeStyle = template.ink;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = template.ink;
  if (rule) { ctx.globalAlpha = 0.6; ctx.fillRect(rule.x, rule.y, rule.width, 2); }
  ctx.textBaseline = 'top';
  for (const run of runs) {
    ctx.globalAlpha = run.alpha;
    ctx.font = run.font;
    ctx.textAlign = run.align;
    ctx.direction = run.direction;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${run.tracking}px`;
    ctx.fillText(run.text, run.x, run.y);
  }
  ctx.globalAlpha = 1;
}

export const toJpeg = (canvas: HTMLCanvasElement): Promise<Blob> => new Promise((resolve, reject) => {
  canvas.toBlob((blob) => (blob && blob.type === 'image/jpeg' ? resolve(blob) : reject(new Error('The image could not be exported.'))), 'image/jpeg', 0.92);
});
