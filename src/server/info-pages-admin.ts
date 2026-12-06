import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../database.types';
import { plainNewlines } from '../lib/autosave/snapshot';
import { pageFieldsSchema, slugProblem } from '../lib/info-pages';

type AdminClient = SupabaseClient<Database>;

export interface AdminPage {
  id: string;
  slug: string;
  title: string;
  body: string;
  seoTitle: string;
  seoDescription: string;
  published: boolean;
  hidden: boolean;
  position: number;
  revision: number;
}

export interface PageValues { slug: string; title: string; body: string; seo_title: string; seo_description: string }
export type PageResult = { ok: true; audited: boolean; slug: string } | { ok: false; message: string; stale?: boolean };

const COLUMNS = 'id,slug,title,body,seo_title,seo_description,published,hidden,position,revision';

type PageRow = Pick<Database['public']['Tables']['pages']['Row'], 'id' | 'slug' | 'title' | 'body' | 'seo_title' | 'seo_description' | 'published' | 'hidden' | 'position' | 'revision'>;
const toAdminPage = (row: PageRow): AdminPage => ({
  id: row.id, slug: row.slug, title: row.title, body: row.body, seoTitle: row.seo_title ?? '', seoDescription: row.seo_description ?? '',
  published: row.published, hidden: row.hidden, position: row.position, revision: row.revision,
});

/** Every page in Utilities order, including unpublished and hidden ones. */
export async function loadAdminPages(client: AdminClient): Promise<AdminPage[]> {
  const { data, error } = await client.from('pages').select(COLUMNS).order('position').order('title').order('id');
  if (error || !data) throw new Error('pages_unavailable');
  return data.map(toAdminPage);
}

export async function loadAdminPage(client: AdminClient, slug: string): Promise<AdminPage | null> {
  const { data, error } = await client.from('pages').select(COLUMNS).eq('slug', slug).maybeSingle();
  if (error) throw new Error('pages_unavailable');
  return data ? toAdminPage(data) : null;
}

const line = (value: unknown) => typeof value === 'string' ? plainNewlines(value).trim() : '';
const single = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

export const valuesFromForm = (form: FormData): PageValues => ({
  slug: single(form.get('slug')).toLowerCase(), title: single(form.get('title')), body: line(form.get('body')),
  seo_title: single(form.get('seo_title')), seo_description: single(form.get('seo_description')),
});

/** The problems with these values. */
export function pageProblems(values: PageValues, checkSlug = true): string[] {
  const result = pageFieldsSchema.safeParse(values);
  const problems = result.success ? [] : result.error.issues.map((issue) => issue.message);
  const slug = checkSlug ? slugProblem(values.slug) : null;
  return slug ? [slug, ...problems] : problems;
}

const failure = (code: string | undefined): string => {
  if (code === '42501') return 'Your administrator session is no longer authorized.';
  if (code === '23505') return 'A page already uses that address. Choose another.';
  if (code === '23514') return 'The address is not allowed, or the page cannot be changed that way. Nothing was changed.';
  return 'The page could not be saved. Nothing was changed.';
};
const changedElsewhere = 'This page was changed elsewhere. Reset to load it, then make your changes again. Nothing was changed.';

async function audit(client: AdminClient, adminId: string, action: string, slug: string, extra: Record<string, unknown> = {}): Promise<boolean> {
  const { error } = await client.from('admin_activity').insert({ actor_id: adminId, action, entity_type: 'page', metadata: { slug, ...extra } as never });
  return !error;
}

export async function createPage(client: AdminClient, adminId: string, values: PageValues): Promise<PageResult> {
  const problems = pageProblems(values, true);
  if (problems.length) return { ok: false, message: `${problems.join(' ')} Nothing was changed.` };
  // A new page starts unpublished, so nothing reaches the public by accident.
  const { error } = await client.from('pages').insert({ slug: values.slug, title: values.title, body: values.body, seo_title: values.seo_title || null, seo_description: values.seo_description || null, published: false });
  if (error) return { ok: false, message: failure(error.code) };
  return { ok: true, audited: await audit(client, adminId, 'page.created', values.slug), slug: values.slug };
}

/** Saves the editable fields of one page, only if it is still at the revision the form showed. */
export async function savePage(client: AdminClient, adminId: string, current: AdminPage, revision: number, values: PageValues): Promise<PageResult> {
  const problems = pageProblems(values, true);
  if (problems.length) return { ok: false, message: `${problems.join(' ')} Nothing was changed.` };
  const slug = values.slug;
  const { data, error } = await client.from('pages')
    .update({ slug, title: values.title, body: values.body, seo_title: values.seo_title || null, seo_description: values.seo_description || null })
    .eq('id', current.id).eq('revision', revision).select('slug');
  if (error) return { ok: false, message: failure(error.code) };
  if (!data.length) return { ok: false, message: changedElsewhere, stale: true };
  return { ok: true, audited: await audit(client, adminId, 'page.saved', slug, slug !== current.slug ? { former: current.slug } : {}), slug };
}

export type PageState = 'publish' | 'unpublish' | 'hide' | 'restore';
const STATES: Record<PageState, { patch: { published?: boolean; hidden?: boolean }; action: string }> = {
  publish: { patch: { published: true }, action: 'page.published' },
  unpublish: { patch: { published: false }, action: 'page.unpublished' },
  hide: { patch: { hidden: true }, action: 'page.hidden' },
  restore: { patch: { hidden: false }, action: 'page.restored' },
};
export const isPageState = (value: unknown): value is PageState => typeof value === 'string' && value in STATES;

export async function setPageState(client: AdminClient, adminId: string, page: AdminPage, revision: number, state: PageState): Promise<PageResult> {
  const { patch, action } = STATES[state];
  const { data, error } = await client.from('pages').update(patch).eq('id', page.id).eq('revision', revision).select('slug');
  if (error) return { ok: false, message: failure(error.code) };
  if (!data.length) return { ok: false, message: changedElsewhere, stale: true };
  return { ok: true, audited: await audit(client, adminId, action, page.slug), slug: page.slug };
}

/** Permanent, and the same for every page. */
export async function deletePage(client: AdminClient, adminId: string, page: AdminPage, revision: number): Promise<PageResult> {
  const { data, error } = await client.from('pages').delete().eq('id', page.id).eq('revision', revision).select('slug');
  if (error) return { ok: false, message: failure(error.code) };
  if (!data.length) return { ok: false, message: changedElsewhere, stale: true };
  return { ok: true, audited: await audit(client, adminId, 'page.deleted', page.slug), slug: page.slug };
}

export async function movePage(client: AdminClient, slug: string, direction: 'up' | 'down'): Promise<PageResult> {
  const { error } = await client.rpc('admin_move_info_page', { p_slug: slug, p_direction: direction });
  if (error) return { ok: false, message: error.code === '42501' ? failure('42501') : error.code === 'PGRST202' ? 'Reordering needs the informational pages migration. Nothing was changed.' : 'The page could not be moved. Nothing was changed.' };
  return { ok: true, audited: true, slug };
}
