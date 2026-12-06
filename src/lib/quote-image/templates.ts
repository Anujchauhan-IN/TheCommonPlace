/** Everything that gives a generated image its look. One definition per template; corners and sizes are shared geometry. */

/** The only branding an image may carry. Independent of SITE_URL, so development never shows localhost. */
export const WATERMARK = 'digitalcommonplace.com';
export const SERIF = '"Source Serif 4"';
export const SANS = '"IBM Plex Sans"';
/** Every face the templates draw with; all must be loaded before anything is drawn. */
export const FACES = [`400 32px ${SERIF}`, `italic 400 32px ${SERIF}`, `400 32px ${SANS}`, `600 32px ${SANS}`] as const;
export const TEXT_SIZE = { min: 32, max: 64 } as const;
/** Used only when a passage does not fit at the ordinary sizes: smaller text and narrower margins. */
export const COMPACT_SIZE = { min: 18, max: 32 } as const;

export type TemplateId = 'parchment' | 'forest' | 'black' | 'editorial';
export type SizeId = 'square' | 'portrait' | 'story';

export interface Template {
  id: TemplateId;
  name: string;
  background: string;
  ink: string;
  /** The solid colour around the card in rounded mode. */
  surround: string;
  family: string;
  align: 'center' | 'left';
  /** Where spare height goes: 0 keeps the text at the top, 1 at the bottom. */
  placement: number;
  author: { size: number; weight: 400 | 600; italic?: boolean; family: string; uppercase?: boolean; tracking?: number };
  /** Short rule between the passage and its author. */
  rule?: boolean;
  /** Thin inset rule around the card. */
  frame?: boolean;
  /** Colour of the band across the top of the card. */
  band?: string;
  watermarkOpacity: number;
}

export const TEMPLATES: readonly Template[] = [
  { id: 'parchment', name: 'Classic parchment', background: '#F3EAD6', ink: '#2B2118', surround: '#4A3B2A', family: SERIF, align: 'center', placement: 0.5, author: { size: 36, weight: 400, italic: true, family: SERIF }, rule: true, frame: true, watermarkOpacity: 0.55 },
  { id: 'forest', name: 'Forest green', background: '#17382D', ink: '#F1EBDC', surround: '#D9D3C0', family: SERIF, align: 'left', placement: 0.5, author: { size: 26, weight: 400, family: SANS, uppercase: true, tracking: 4 }, rule: true, watermarkOpacity: 0.46 },
  { id: 'black', name: 'Minimal black', background: '#121312', ink: '#ECEAE3', surround: '#454744', family: SERIF, align: 'left', placement: 0.62, author: { size: 28, weight: 400, family: SANS }, watermarkOpacity: 0.42 },
  { id: 'editorial', name: 'Modern editorial', background: '#EEF0EE', ink: '#1F2A31', surround: '#8499A3', family: SANS, align: 'left', placement: 0.2, author: { size: 30, weight: 600, family: SANS }, band: '#B9CAD2', watermarkOpacity: 0.55 },
];

export const SIZES: ReadonlyArray<{ id: SizeId; name: string; ratio: string; width: number; height: number; safe: number }> = [
  { id: 'square', name: 'Square', ratio: '1:1', width: 1080, height: 1080, safe: 0 },
  { id: 'portrait', name: 'Portrait', ratio: '4:5', width: 1080, height: 1350, safe: 0 },
  // Stories are overlaid by app controls at the top and bottom.
  { id: 'story', name: 'Story', ratio: '9:16', width: 1080, height: 1920, safe: 110 },
];

export const templateById = (id: TemplateId): Template => TEMPLATES.find((item) => item.id === id) as Template;
export const sizeById = (id: SizeId) => SIZES.find((item) => item.id === id) as (typeof SIZES)[number];

export interface Options { template: TemplateId; size: SizeId; rounded: boolean; watermark: boolean }
export const DEFAULTS: Options = { template: 'parchment', size: 'square', rounded: false, watermark: true };

export interface Box { x: number; y: number; width: number; height: number }
export interface Geometry { width: number; height: number; card: Box; radius: number; content: Box; band: number; watermarkY: number }

export function geometry({ template, size, rounded, watermark }: Options, compact = false): Geometry {
  const { width, height, safe } = sizeById(size);
  const inset = rounded ? Math.round(width * 0.045) : 0;
  const padding = Math.round(width * (compact ? 0.07 : 0.105));
  const band = templateById(template).band ? Math.round(width * 0.07) : 0;
  const card = { x: inset, y: inset, width: width - 2 * inset, height: height - 2 * inset };
  const top = inset + safe + (compact ? Math.max(padding, band ? band + 30 : 0) : padding + (band ? Math.round(band * 0.7) : 0));
  const bottom = height - inset - safe - (watermark ? Math.round(width * (compact ? 0.115 : 0.14)) : padding);
  return {
    width, height, card, band,
    radius: rounded ? Math.round(width * 0.04) : 0,
    content: { x: inset + padding, y: top, width: width - 2 * (inset + padding), height: bottom - top },
    // As in the approved mockup: clear of the parchment frame below it.
    watermarkY: height - inset - safe - Math.round(width * 0.076),
  };
}
