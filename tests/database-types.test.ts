import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Database } from '../database.types';

const tableNames = [
  'abuse_limits',
  'admin_activity',
  'admin_sessions',
  'admin_users',
  'authors',
  'book_authors',
  'books',
  'content_reports',
  'content_revisions',
  'editions',
  'excerpt_search',
  'excerpt_topics',
  'excerpt_working_drafts',
  'excerpts',
  'homepage_sections',
  'homepage_selections',
  'navigation_items',
  'pages',
  'recycled_links',
  'redirects',
  'site_settings',
  'submissions',
  'topics',
] as const satisfies readonly (keyof Database['public']['Tables'])[];

type MissingTable = Exclude<keyof Database['public']['Tables'], (typeof tableNames)[number]>;
const includesEveryTable: MissingTable extends never ? true : false = true;

const supabaseClientSource = readFileSync(new URL('../src/server/supabase.ts', import.meta.url), 'utf8');

describe('authoritative Supabase database types', () => {
  it('contains the complete Phase 03 public schema', () => {
    expect(includesEveryTable).toBe(true);
    expect(tableNames).toHaveLength(23);
  });

  it('contains the administrator session RPC contracts', () => {
    type EstablishResult = Database['public']['Functions']['establish_admin_session']['Returns'];
    type TouchResult = Database['public']['Functions']['touch_admin_session']['Returns'];
    const resultTypes: [EstablishResult, TouchResult] = ['', true];
    expect(resultTypes).toEqual(['', true]);
  });

  it('types both request-scoped and public Supabase clients', () => {
    expect(supabaseClientSource).toContain("import type { Database } from '../../database.types'");
    expect(supabaseClientSource).toContain('createServerClient<Database>');
    expect(supabaseClientSource).toContain('createClient<Database>');
  });
});
