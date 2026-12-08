import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';

type AdminClient = SupabaseClient<Database>;
type Rpc = (name: string) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;

export const EXPORT_FORMAT = 'commonplace-export';
export const EXPORT_SCHEMA_VERSION = 1;
export const EXPORT_TABLES = [
  'authors', 'books', 'book_authors', 'editions', 'topics', 'excerpts', 'excerpt_topics', 'excerpt_working_drafts', 'content_revisions',
  'homepage_sections', 'homepage_selections', 'site_settings', 'navigation_items', 'pages', 'redirects', 'submissions', 'content_reports',
] as const;
/** Accounts, sessions, the activity log, rate-limit keys and restore bookkeeping (recycled_links) never leave the database; the search index is rebuilt from content. */
export const NEVER_EXPORTED = ['admin_users', 'admin_sessions', 'admin_activity', 'abuse_limits', 'excerpt_search', 'recycled_links'] as const;

const rows = z.array(z.record(z.string(), z.unknown()));
const dataSchema = z.strictObject(Object.fromEntries(EXPORT_TABLES.map((name) => [name, rows])));

export type ExportResult = { ok: true; filename: string; body: string } | { ok: false; message: string };

/** Builds the whole download in memory, so a failure never produces a partial file. */
export async function buildContentExport(client: AdminClient, now = new Date()): Promise<ExportResult> {
  const { data, error } = await (client.rpc.bind(client) as unknown as Rpc)('admin_export_content');
  if (error) {
    return { ok: false, message: error.code === 'PGRST202' ? 'Export needs database migration 20261202041010.' : error.code === '42501' ? 'Your administrator session is no longer authorized.' : 'The export could not be created. Nothing was changed; try again.' };
  }
  const parsed = dataSchema.safeParse(data);
  if (!parsed.success) return { ok: false, message: 'The export was incomplete, so no file was created.' };
  const document = { format: EXPORT_FORMAT, schema_version: EXPORT_SCHEMA_VERSION, exported_at: now.toISOString(), data: parsed.data };
  return { ok: true, filename: `commonplace-export-${now.toISOString().slice(0, 19).replace(/[:]/g, '-')}Z.json`, body: `${JSON.stringify(document, null, 2)}\n` };
}

export const exportResponse = (result: { filename: string; body: string }) => new Response(result.body, {
  headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${result.filename}"`, 'cache-control': 'private, no-store' },
});
