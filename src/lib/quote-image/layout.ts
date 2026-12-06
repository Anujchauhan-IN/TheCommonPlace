/** Pure text layout: no canvas and no document. Wording is never changed, only broken into lines. */
import { COMPACT_SIZE, geometry, SANS, templateById, TEXT_SIZE, WATERMARK, type Geometry, type Options, type Template } from './templates.ts';

export type Measure = (text: string, font: string, tracking: number) => number;

export interface TextRun { text: string; x: number; y: number; font: string; tracking: number; align: 'left' | 'center' | 'right'; direction: 'ltr' | 'rtl'; alpha: number }
export interface Layout { options: Options; template: Template; geometry: Geometry; fontSize: number; runs: TextRun[]; rule?: { x: number; y: number; width: number }; bottom: number }

/** Longer than any image could hold at the smallest size, so not worth measuring. */
const HOPELESS = 6000;
const CJK = '\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff';
// Break opportunities: white space, between CJK characters, and after a dash.
const TOKENS = new RegExp(`\\s+|[${CJK}]|[^\\s\\u2013\\u2014${CJK}]*[\\u2013\\u2014]|[^\\s\\u2013\\u2014${CJK}]+`, 'gu');
const RTL = /^[^\p{L}]*[֐-ࣿיִ-﷿ﹰ-ﻼ]/u;

export const normalise = (body: string): string => body.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
const graphemes = (text: string) => [...new Intl.Segmenter().segment(text)].map((part) => part.segment);

/** One source line into drawn lines. Leading spaces stay (verse indentation); spaces at a wrap are not drawn. */
export function wrap(line: string, width: number, fits: (text: string) => number): string[] {
  const out: string[] = [];
  let current = '';
  let space = '';
  for (const token of line.match(TOKENS) ?? []) {
    if (/^\s+$/.test(token)) { space += token; continue; }
    const joined = current + space + token;
    space = '';
    if (fits(joined) <= width) { current = joined; continue; }
    if (current.trim()) out.push(current);
    current = '';
    if (fits(token) <= width) { current = token; continue; }
    // A single word wider than the image is divided between characters.
    for (const part of graphemes(token)) {
      if (current && fits(current + part) > width) { out.push(current); current = part; } else current += part;
    }
  }
  if (current) out.push(current);
  return out;
}

export interface LayoutInput { text: string; authors: string[]; options: Options; sizes?: { min: number; max: number } }

/** How tightly one attempt is set. */
interface Setting { sizes: { min: number; max: number }; compact: boolean; leading: (size: number) => number; blank: number; gap: number; rule: number }
const ORDINARY: Setting = { sizes: TEXT_SIZE, compact: false, leading: (size) => (size >= 48 ? 1.36 : 1.45), blank: 0.55, gap: 40, rule: 32 };
const COMPACT: Setting = { sizes: COMPACT_SIZE, compact: true, leading: () => 1.34, blank: 0.4, gap: 28, rule: 24 };

const watermarkRun = (place: Geometry, template: Template): TextRun => ({ text: WATERMARK, x: place.width / 2, y: place.watermarkY, font: `400 24px ${SANS}`, tracking: 0, align: 'center', direction: 'ltr', alpha: template.watermarkOpacity });

/** The chosen design with no wording on it: its colours, frame, band, corners and watermark. */
export function blankLayout(options: Options): Layout {
  const template = templateById(options.template);
  const place = geometry(options, false);
  return { options, template, geometry: place, fontSize: 0, runs: options.watermark ? [watermarkRun(place, template)] : [], bottom: place.content.y };
}

/** The largest size at which everything fits, or null when it cannot. Nothing is ever cut. */
export function layout({ text, authors, options, sizes }: LayoutInput, measure: Measure): Layout | null {
  const body = normalise(text);
  if (!body.trim() || body.length > HOPELESS) return null;
  if (sizes) return attempt(body, authors, options, { ...ORDINARY, sizes }, measure);
  return attempt(body, authors, options, ORDINARY, measure) ?? attempt(body, authors, options, COMPACT, measure);
}

function attempt(body: string, authors: string[], options: Options, setting: Setting, measure: Measure): Layout | null {
  const template = templateById(options.template);
  const place = geometry(options, setting.compact);
  const { content } = place;
  const centred = template.align === 'center';

  const { author } = template;
  const authorFont = `${author.italic ? 'italic ' : ''}${author.weight} ${author.size}px ${author.family}`;
  const tracking = author.tracking ?? 0;
  const names = authors.map((name) => name.trim()).filter(Boolean).join(', ');
  const authorLines = names ? wrap(author.uppercase ? names.toLocaleUpperCase() : names, content.width, (value) => measure(value, authorFont, tracking)) : [];
  const authorStep = Math.round(author.size * 1.4);
  const { gap, sizes } = setting;
  const ruleSpace = template.rule ? setting.rule : 0;
  const authorHeight = authorLines.length ? gap + ruleSpace + authorLines.length * authorStep : 0;

  for (let size = sizes.max; size >= sizes.min; size -= 2) {
    const font = `400 ${size}px ${template.family}`;
    const step = Math.round(size * setting.leading(size));
    const blank = Math.round(step * setting.blank);
    const lines: Array<{ text: string; rtl: boolean } | null> = [];
    let height = 0;
    for (const source of body.split('\n')) {
      if (!source.trim()) { lines.push(null); height += blank; continue; }
      const rtl = RTL.test(source);
      for (const line of wrap(source, content.width, (value) => measure(value, font, 0))) { lines.push({ text: line, rtl }); height += step; }
      if (height + authorHeight > content.height) break;
    }
    if (height + authorHeight > content.height) continue;

    let y = content.y + Math.round((content.height - height - authorHeight) * template.placement);
    const at = (rtl: boolean): Pick<TextRun, 'x' | 'align' | 'direction'> => ({
      x: centred ? content.x + content.width / 2 : rtl ? content.x + content.width : content.x,
      align: centred ? 'center' : rtl ? 'right' : 'left',
      direction: rtl ? 'rtl' : 'ltr',
    });
    const runs: TextRun[] = [];
    for (const line of lines) {
      if (!line) { y += blank; continue; }
      runs.push({ ...at(line.rtl), text: line.text, y, font, tracking: 0, alpha: 1 });
      y += step;
    }
    let rule: Layout['rule'];
    if (authorLines.length) {
      y += gap;
      if (template.rule) { rule = { x: centred ? content.x + content.width / 2 - 36 : content.x, y, width: 72 }; y += ruleSpace; }
      for (const line of authorLines) { runs.push({ ...at(RTL.test(line)), text: line, y, font: authorFont, tracking, alpha: 1 }); y += authorStep; }
    }
    const bottom = y;
    if (options.watermark) runs.push(watermarkRun(place, template));
    return { options, template, geometry: place, fontSize: size, runs, bottom, ...(rule ? { rule } : {}) };
  }
  return null;
}
