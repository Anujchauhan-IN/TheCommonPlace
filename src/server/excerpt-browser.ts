import type { APIContext } from 'astro';
import { filterCount, loadFilterOptions, parseSearchQuery, searchHref, searchPublicExcerpts, searchRecord } from '../lib/discovery';

/** Loads what /search and /excerpts show. `listWhenIdle` lists everything before anything is asked. */
export async function loadExcerptBrowser(context: APIContext, listWhenIdle: boolean) {
  const query = parseSearchQuery(context.url.searchParams);
  // A submitted form sends every empty field; the shareable address carries only what was chosen.
  if ([...context.url.searchParams.values()].includes('')) {
    return context.redirect(searchHref(context.url.pathname, { ...searchRecord(query), page: query.page > 1 ? String(query.page) : undefined }), 302);
  }
  const wanted = listWhenIdle || Boolean(query.q) || filterCount(query) > 0;
  try {
    const [options, results] = await Promise.all([loadFilterOptions(context), wanted ? searchPublicExcerpts(context, query) : null]);
    return { query, options, results, failed: false };
  } catch (error) {
    console.error('[public search]', error instanceof Error ? error.message : 'unknown error');
    return { query, options: { authors: [], books: [], topics: [] }, results: null, failed: true };
  }
}
