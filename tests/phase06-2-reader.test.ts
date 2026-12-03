import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addBookmark, BOOKMARKS_KEY, citation, MAX_BOOKMARKS, PREFERENCES_KEY, readBookmarks, readFontSize, removeBookmarks, saveFontSize } from '../src/lib/reader';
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
    expect(saveFontSize(store, 22)).toBe(true);
    expect(JSON.parse(store.data.get(PREFERENCES_KEY)!)).toEqual({ theme: 'dark', fontSize: 22 });
    expect(readFontSize(memory({ [PREFERENCES_KEY]: '{"fontSize":99}' }))).toBe(18);
    expect(readFontSize(memory({ [PREFERENCES_KEY]: 'null' }))).toBe(18);
  });
});

describe('copied text', () => {
  it('includes only the attribution that is known', () => {
    expect(citation({ body: 'One.\n\nTwo. ', authors: ['A', 'B'], work: 'Work', translator: 'T', url: 'https://x/excerpts/a' }))
      .toBe('One.\n\nTwo.\n\n— A, B, Work\nTranslated by T\nhttps://x/excerpts/a');
    expect(citation({ body: 'One.', authors: [], url: 'https://x/a' })).toBe('One.\n\nhttps://x/a');
    expect(citation({ body: 'One.', authors: [], work: 'Gazette', url: 'u' })).toBe('One.\n\n— Gazette\nu');
  });
});

describe('privacy text', () => {
  it('describes the browser storage and what My Commonplace sends', () => {
    const text = infoPage('privacy', 'Brand').builtIn.join(' ');
    for (const phrase of ['reading text size', 'saved passages', 'sends the identifiers', 'hosting logs may record them']) expect(text).toContain(phrase);
  });

  it('keeps the theme script and the library on the same keys and sizes', () => {
    const script = readFileSync('public/scripts/theme.js', 'utf8');
    expect(script).toContain(PREFERENCES_KEY);
    expect(script).toContain('[16, 18, 20, 22, 24]');
  });
});
