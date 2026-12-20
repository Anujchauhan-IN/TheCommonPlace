import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addBookmark, BOOKMARKS_KEY, MAX_BOOKMARKS, PREFERENCES_KEY, readBookmarks, readFontSize, removeBookmarks, saveFontSize } from '../src/lib/reader';
import { IMAGE_LIMIT } from '../src/lib/quote-image/limit';
import { infoPage } from '../src/lib/site-settings';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function memory(initial: Record<string, string> = {}, refuse = false) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { if (refuse) throw new Error('quota'); data.set(key, value); } };
}

describe('saved passages', () => {
  it('keeps identifiers newest first, without duplicates, and removes them', () => {
    const store = memory();
    expect([addBookmark(store, id(1)), addBookmark(store, id(2)), addBookmark(store, id(1))]).toEqual(['saved', 'saved', 'saved']);
    expect(readBookmarks(store)).toEqual([id(2), id(1)]);
    expect(removeBookmarks(store, [id(2)])).toBe(true);
    expect(readBookmarks(store)).toEqual([id(1)]);
  });

  it('refuses a new passage when full instead of evicting one', () => {
    const full = Array.from({ length: MAX_BOOKMARKS }, (_, index) => id(index));
    const store = memory({ [BOOKMARKS_KEY]: JSON.stringify(full) });
    expect(addBookmark(store, id(MAX_BOOKMARKS))).toBe('full');
    expect(readBookmarks(store)).toEqual(full);
  });

  it('reports unusable storage and ignores unusable values', () => {
    expect(readBookmarks(null)).toBeNull();
    expect(addBookmark(memory({}, true), id(1))).toBe('failed');
    expect(readBookmarks(memory({ [BOOKMARKS_KEY]: 'not json' }))).toEqual([]);
    expect(readBookmarks(memory({ [BOOKMARKS_KEY]: JSON.stringify([id(1), '../x', 4]) }))).toEqual([id(1)]);
  });
});

describe('reading size', () => {
  it('defaults to 18 and keeps the theme preference', () => {
    const store = memory({ [PREFERENCES_KEY]: '{"theme":"dark"}' });
    expect(readFontSize(store)).toBe(18);
    expect(readFontSize(store, 22)).toBe(22);
    expect(saveFontSize(store, 22)).toBe(true);
    expect(JSON.parse(store.data.get(PREFERENCES_KEY)!)).toEqual({ theme: 'dark', fontSize: 22 });
    expect(readFontSize(memory({ [PREFERENCES_KEY]: '{"fontSize":99}' }))).toBe(18);
    expect(readFontSize(memory({ [PREFERENCES_KEY]: 'null' }))).toBe(18);
  });
});

describe('privacy text', () => {
  it('describes the browser storage and what My Commonplace sends', () => {
    const text = infoPage('privacy', 'Brand').builtIn.join(' ');
    for (const phrase of ['reading text size', 'saved passages', 'sends the identifiers', 'hosting logs may record them']) expect(text).toContain(phrase);
  });

  it('discloses what reaches logs and the device, and keeps administrator operations out', () => {
    const text = infoPage('privacy', 'Brand').builtIn.join(' ');
    for (const phrase of ['Search words', 'IP address', 'is not uploaded', 'sets a security cookie', 'no cookies while you read', 'depends on the providers']) expect(text).toContain(phrase);
    for (const slug of ['about', 'editorial-policy', 'privacy'] as const) {
      for (const hasContact of [false, true]) expect(infoPage(slug, 'Brand', hasContact).builtIn.join(' ')).not.toMatch(/administrator|password|second verification|authentication|session|unsaved writing|\d+ (days|months|years)/i);
    }
  });

  it('mentions writing in only when there is an address to write to', () => {
    for (const slug of ['editorial-policy', 'privacy'] as const) {
      expect(infoPage(slug, 'Brand').builtIn.join(' ')).not.toMatch(/contact|write to/i);
      expect(infoPage(slug, 'Brand', true).builtIn.join(' ')).toMatch(/contact/i);
    }
  });

  it('keeps the three pages distinct', () => {
    const all = (['about', 'editorial-policy', 'privacy'] as const).flatMap((slug) => infoPage(slug, 'Brand', true).builtIn.flatMap((paragraph) => paragraph.split(/(?<=\.)\s+/)));
    expect(new Set(all).size).toBe(all.length);
  });

  it('keeps the theme script and the library on the same keys and sizes', () => {
    const script = readFileSync('public/scripts/theme.js', 'utf8');
    expect(script).toContain(PREFERENCES_KEY);
    expect(script).toContain('[16, 18, 20, 22, 24]');
  });
});

describe('about and editorial policy text', () => {
  const about = infoPage('about', 'Brand').builtIn.join(' ');
  const policy = infoPage('editorial-policy', 'Brand').builtIn.join(' ');

  it('presents a personal reading space, not an institution, and names what visitors can do', () => {
    expect(about).toMatch(/my personal reading space/);
    for (const phrase of ['search', 'at random', 'save passages', 'turn it into an image', 'Create Image page']) expect(about).toContain(phrase);
    for (const text of [about, policy]) expect(text).not.toMatch(/\b(we|our|institution\w*|curat\w*|scholar\w*|expert\w*|peer-review\w*|archive)\b/i);
  });

  it('states the selection, attribution, ownership and image rules as the website implements them', () => {
    for (const phrase of ['my own reading interests and editorial judgement', 'not an official assessment', 'not exhaustive', 'I claim no ownership', 'not guessed or filled in', 'not uploaded', 'watermark']) expect(policy).toContain(phrase);
    expect(policy).toContain(IMAGE_LIMIT.toLocaleString('en-US') + ' characters');
  });
});
