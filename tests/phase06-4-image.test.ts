import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { layout, normalise, type Layout, type Measure } from '../src/lib/quote-image/layout';
import { IMAGE_LIMIT, IMAGE_LIMIT_MESSAGE, imageAllowed, imageLength } from '../src/lib/quote-image/limit';
import { DEFAULTS, geometry, SIZES, TEMPLATES, WATERMARK, type Options } from '../src/lib/quote-image/templates';

/** A predictable stand-in for canvas text measurement: half the font size per character. */
const measure: Measure = (text, font, tracking) => [...text].length * (Number(/(\d+)px/.exec(font)?.[1]) / 2 + tracking);

const every: Options[] = TEMPLATES.flatMap((template) => SIZES.flatMap((size) => [false, true].flatMap((rounded) => [true, false].map((watermark) => ({ template: template.id, size: size.id, rounded, watermark })))));
const passage = 'I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach.\n\n“Simplicity,” — twice; naïve café, Ünïcödé…';
const body = (result: Layout) => result.runs.filter((run) => run.text !== WATERMARK && run.font === `400 ${result.fontSize}px ${result.template.family}`).map((run) => run.text);
const squash = (text: string) => text.replace(/\s+/g, '');

describe('image layout', () => {
  it('defaults to square classic parchment with square corners and the watermark on', () => {
    expect(DEFAULTS).toEqual({ template: 'parchment', size: 'square', rounded: false, watermark: true });
    expect(SIZES.map(({ width, height }) => `${width}x${height}`)).toEqual(['1080x1080', '1080x1350', '1080x1920']);
    expect(WATERMARK).toBe('digitalcommonplace.com');
  });

  it('keeps every word, the author and nothing else, inside the content area, in all 48 combinations', () => {
    expect(every).toHaveLength(48);
    for (const options of every) {
      const result = layout({ text: passage, authors: ['Henry David Thoreau', 'Emily Dickinson'], options }, measure);
      if (!result) throw new Error(`no layout for ${JSON.stringify(options)}`);
      const { content, width, height } = geometry(options);
      expect(squash(body(result).join(''))).toBe(squash(passage));
      const rest = result.runs.map((run) => run.text).slice(body(result).length);
      expect(squash(rest.join('')).toLowerCase()).toBe(squash(`Henry David Thoreau, Emily Dickinson${options.watermark ? WATERMARK : ''}`).toLowerCase());
      expect(result.bottom).toBeLessThanOrEqual(content.y + content.height);
      for (const run of result.runs.filter((item) => item.text !== WATERMARK)) {
        expect(run.y).toBeGreaterThanOrEqual(content.y);
        const line = measure(run.text, run.font, run.tracking);
        const left = run.align === 'center' ? run.x - line / 2 : run.align === 'right' ? run.x - line : run.x;
        expect(left).toBeGreaterThanOrEqual(content.x - 0.5);
        expect(left + line).toBeLessThanOrEqual(content.x + content.width + 0.5);
      }
      const mark = result.runs.find((run) => run.text === WATERMARK);
      expect(Boolean(mark)).toBe(options.watermark);
      if (mark) {
        expect(mark.x).toBe(width / 2);
        expect(mark.y).toBeGreaterThan(result.bottom);
        expect(mark.y + 30).toBeLessThan(height - geometry(options).card.y);
      }
    }
  });

  it('omits the author line, and its rule, when no author is recorded', () => {
    const result = layout({ text: 'A short line.', authors: [], options: DEFAULTS }, measure);
    expect(result?.runs.map((run) => run.text)).toEqual(['A short line.', WATERMARK]);
    expect(result?.rule).toBeUndefined();
  });

  it('shrinks for longer passages, tightens when it must and refuses rather than cuts', () => {
    const short = layout({ text: 'Be.', authors: [], options: DEFAULTS }, measure);
    const medium = layout({ text: 'word '.repeat(120), authors: [], options: DEFAULTS }, measure);
    expect([short?.fontSize, (medium?.fontSize ?? 99) < 64]).toEqual([64, true]);
    // Only a passage too long for the ordinary sizes is set smaller than 32px.
    expect(layout({ text: 'word '.repeat(300), authors: [], options: DEFAULTS }, measure)?.fontSize).toBeLessThan(32);
    expect(layout({ text: 'line\n'.repeat(200), authors: [], options: DEFAULTS }, measure)).toBeNull();
    expect(layout({ text: 'x'.repeat(100_000), authors: [], options: DEFAULTS }, measure)).toBeNull();
    expect(layout({ text: '   ', authors: [], options: DEFAULTS }, measure)).toBeNull();
  });

  it('fits 1,000 characters whole in all 48 combinations, inside the card and clear of the watermark', () => {
    const long = 'A plain sentence of ordinary words, with commas; and stops. '.repeat(20).slice(0, IMAGE_LIMIT - 1) + '.';
    for (const options of every) {
      const result = layout({ text: long, authors: ['An Author'], options }, measure);
      if (!result) throw new Error(`no layout for ${JSON.stringify(options)}`);
      expect(squash(body(result).join(''))).toBe(squash(long));
      const { card, watermarkY } = result.geometry;
      expect(result.bottom).toBeLessThan(options.watermark ? watermarkY : card.y + card.height);
      for (const run of result.runs.filter((item) => item.text !== WATERMARK)) expect(run.y).toBeGreaterThan(card.y);
    }
  });

  it('keeps verse indentation and breaks, divides long words and follows right-to-left text', () => {
    const verse = layout({ text: 'First line\r\n    indented\n\nnew stanza', authors: [], options: { ...DEFAULTS, watermark: false } }, measure);
    expect(verse?.runs.map((run) => run.text)).toEqual(['First line', '    indented', 'new stanza']);
    const [first, second, third] = verse?.runs ?? [];
    expect((third?.y ?? 0) - (second?.y ?? 0)).toBeGreaterThan((second?.y ?? 0) - (first?.y ?? 0));
    const word = 'a'.repeat(100);
    expect(body(layout({ text: word, authors: [], options: DEFAULTS }, measure) as Layout).join('')).toBe(word);
    const rtl = layout({ text: 'שלום עולם', authors: [], options: { ...DEFAULTS, template: 'forest' } }, measure);
    expect(rtl?.runs[0]).toMatchObject({ direction: 'rtl', align: 'right' });
    expect(normalise('\n  kept indent  \n\n')).toBe('  kept indent');
  });
});

describe('image length limit', () => {
  it('allows exactly 1,000 characters and refuses 1,001, counting spaces, punctuation and line breaks', () => {
    expect(IMAGE_LIMIT).toBe(1000);
    expect(imageAllowed('a'.repeat(1000))).toBe(true);
    expect(imageAllowed('a'.repeat(1001))).toBe(false);
    expect(imageAllowed('a. '.repeat(333) + '!')).toBe(true);
    expect(imageLength('One, two.\r\n\r\nThree')).toBe('One, two.'.length + 2 + 'Three'.length);
    // One character for each symbol, however it is encoded; outer blank lines and trailing space are not drawn.
    expect(imageLength('𝒜é—…')).toBe(4);
    expect(imageAllowed(`\n\n${'a'.repeat(1000)}  \n`)).toBe(true);
    expect(IMAGE_LIMIT_MESSAGE).toBe('Image generation is unavailable for excerpts longer than 1,000 characters.');
  });

  it('has no way left to use part of a passage', () => {
    const dialog = readFileSync('src/lib/quote-image/dialog.ts', 'utf8');
    expect(dialog).not.toMatch(/selection|Use part|excerptOf|\\u2026 /);
    expect(() => readFileSync('src/lib/quote-image/selection.ts')).toThrow();
  });
});

describe('image feature boundaries', () => {
  const read = (path: string) => readFileSync(path, 'utf8');

  it('is offered on the reading view only and loaded on request', () => {
    expect(read('src/pages/excerpts/[slug].astro')).toContain('imageAuthors={credited.map((author) => author.name)}');
    expect(read('src/components/ReadingTools.astro')).toContain("await import('../lib/quote-image/dialog')");
    for (const path of ['src/components/HomepageSections.astro', 'src/components/PublicPassage.astro', 'src/components/PassageLink.astro']) expect(read(path)).not.toContain('quote-image');
  });

  it('sends nothing anywhere and shares only the file', () => {
    const dialog = read('src/lib/quote-image/dialog.ts');
    expect(dialog).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|innerHTML|localStorage/);
    expect(dialog).toContain('navigator.share({ files: [');
    expect(dialog).not.toMatch(/location\.|document\.URL/);
  });
});
