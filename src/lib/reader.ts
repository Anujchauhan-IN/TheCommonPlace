/** Device-local reader utilities. Nothing here is sent anywhere. */
export const BOOKMARKS_KEY = 'commonplace:v1:bookmarks';
export const PREFERENCES_KEY = 'commonplace:v1:preferences';
export const MAX_BOOKMARKS = 2000;
export const FONT_SIZES = [16, 18, 20, 22, 24] as const;
export const DEFAULT_FONT_SIZE = 18;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reading `localStorage` itself can throw when storage is blocked. */
export function deviceStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

function parsed(store: Store, key: string): unknown {
  const text = store.getItem(key);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/** Newest first; null when storage cannot be read. */
export function readBookmarks(store: Store | null): string[] | null {
  if (!store) return null;
  try {
    const value = parsed(store, BOOKMARKS_KEY);
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && ID.test(id)))].slice(0, MAX_BOOKMARKS) : [];
  } catch { return null; }
}

function write(store: Store, key: string, value: unknown): boolean {
  try { store.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

/** A full list refuses the new passage; nothing is ever evicted. */
export function addBookmark(store: Store | null, id: string): 'saved' | 'full' | 'failed' {
  const current = readBookmarks(store);
  if (!store || !current) return 'failed';
  if (current.includes(id)) return 'saved';
  if (current.length >= MAX_BOOKMARKS) return 'full';
  return write(store, BOOKMARKS_KEY, [id, ...current]) ? 'saved' : 'failed';
}

export function removeBookmarks(store: Store | null, ids: string[]): boolean {
  const current = readBookmarks(store);
  return Boolean(store && current && write(store, BOOKMARKS_KEY, current.filter((id) => !ids.includes(id))));
}

function preferences(store: Store): Record<string, unknown> {
  const value = parsed(store, PREFERENCES_KEY);
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function readFontSize(store: Store | null): number {
  try {
    const size = store ? preferences(store).fontSize : undefined;
    return FONT_SIZES.find((item) => item === size) ?? DEFAULT_FONT_SIZE;
  } catch { return DEFAULT_FONT_SIZE; }
}

/** Keeps every other preference, the theme among them. */
export function saveFontSize(store: Store | null, size: number): boolean {
  if (!store) return false;
  try { return write(store, PREFERENCES_KEY, { ...preferences(store), fontSize: size }); } catch { return false; }
}

export interface Citation { body: string; authors: string[]; work?: string | undefined; translator?: string | undefined; url: string }

/** Unknown or missing attribution is left out, never written as "Unknown". */
export function citation({ body, authors, work, translator, url }: Citation): string {
  const source = [authors.join(', '), work].filter(Boolean).join(', ');
  const lines = [source && `— ${source}`, translator && `Translated by ${translator}`, url].filter(Boolean);
  return `${body.trim()}\n\n${lines.join('\n')}`;
}
