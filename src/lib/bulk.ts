export const BULK_LIMIT = 100;
export type SelectMode = 'page' | 'all';

/** The current directory address with the selection mode changed; `null` leaves selection. */
export function selectionHref(url: URL, mode: SelectMode | null): string {
  const params = new URLSearchParams(url.searchParams);
  for (const name of ['select', 'page', 'saved', 'deleted', 'recycled', 'done']) params.delete(name);
  if (mode) params.set('select', mode);
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ''}`;
}
