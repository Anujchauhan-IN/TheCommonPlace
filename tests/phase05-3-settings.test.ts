import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { DEFAULT_SETTINGS, loadSiteSettings, publicEmail } from '../src/lib/site-settings';
import { saveSettings, settingsProblems, type GeneralValues } from '../src/server/site-settings-admin';

const row = vi.hoisted(() => ({ data: null as Record<string, unknown> | null, fail: false }));
vi.mock('../src/server/supabase', () => ({
  createPublicSupabaseClient: () => {
    const query = { select: () => query, eq: () => query, maybeSingle: () => row.fail ? Promise.reject(new Error('offline')) : Promise.resolve({ data: row.data, error: null }) };
    return { from: () => query };
  },
}));

const values: GeneralValues = { brand: 'A brand', description: '', footer_text: '', contact_email: '' };
const fakeClient = (rows: unknown[]) => {
  const calls: unknown[][] = [];
  const update = { eq: (...args: unknown[]) => { calls.push(['eq', ...args]); return update; }, select: () => Promise.resolve({ data: rows, error: null }) };
  const client = { from: (table: string) => ({
    update: (change: unknown) => { calls.push(['update', table, change]); return update; },
    insert: (entry: unknown) => { calls.push(['insert', table, entry]); return Promise.resolve({ error: null }); },
  }) };
  return { client: client as unknown as SupabaseClient<Database>, calls };
};
const load = () => loadSiteSettings({ locals: {} } as never);

describe('public site settings', () => {
  it('shows saved values and falls back when they are blank, missing or unreadable', async () => {
    row.data = { brand: 'Saved brand', description: ' ', footer_text: 'Footer', contact_email: 'not-an-address' };
    expect(await load()).toEqual({ ...DEFAULT_SETTINGS, brand: 'Saved brand', footerText: 'Footer' });
    row.data = null;
    expect(await load()).toEqual(DEFAULT_SETTINGS);
    row.fail = true;
    expect(await load()).toEqual(DEFAULT_SETTINGS);
  });
  it('replaces the seeded description but keeps one the operator wrote', async () => {
    row.fail = false;
    row.data = { brand: 'The Commonplace', description: 'A text-first literary archive of noteworthy passages and substantial readings.', footer_text: '', contact_email: null };
    expect((await load()).description).toBe(DEFAULT_SETTINGS.description);
    row.data = { ...row.data, description: 'My own words.' };
    expect((await load()).description).toBe('My own words.');
    expect(DEFAULT_SETTINGS.description).toContain('digital literary archive');
    expect(DEFAULT_SETTINGS.description.length).toBeGreaterThanOrEqual(140);
    expect(DEFAULT_SETTINGS.description.length).toBeLessThanOrEqual(160);
  });
  it('links only a well-formed address', () => {
    expect(publicEmail('editor@example.org')).toBe('editor@example.org');
    for (const bad of ['', null, 'javascript:alert(1)', 'a@b.org?subject=x']) expect(publicEmail(bad)).toBeNull();
  });
});

describe('saving settings', () => {
  it('validates before writing anything', async () => {
    expect(settingsProblems({ ...values, brand: '' })).toContain('Enter a brand name.');
    expect(settingsProblems({ ...values, contact_email: 'nobody' })).toHaveLength(1);
    const { client, calls } = fakeClient([{ revision: 2 }]);
    expect((await saveSettings(client, 'admin', 1, { ...values, brand: '' })).ok).toBe(false);
    expect(calls).toEqual([]);
  });
  it('updates only the shown revision and records the change', async () => {
    const { client, calls } = fakeClient([{ revision: 4 }]);
    expect(await saveSettings(client, 'admin', 3, values)).toEqual({ ok: true, audited: true });
    expect(calls.slice(0, 3)).toEqual([['update', 'site_settings', { ...values, contact_email: null }], ['eq', 'id', 1], ['eq', 'revision', 3]]);
    expect(calls[3]).toEqual(['insert', 'admin_activity', { actor_id: 'admin', action: 'settings.saved', entity_type: 'settings', metadata: { section: 'general' } }]);
  });
  it('refuses a stale save without recording it', async () => {
    const { client, calls } = fakeClient([]);
    expect(await saveSettings(client, 'admin', 1, values)).toMatchObject({ ok: false, message: expect.stringContaining('changed elsewhere') as unknown });
    expect(calls.some((call) => call[0] === 'insert')).toBe(false);
    expect(calls[0]).toEqual(['update', 'site_settings', { ...values, contact_email: null }]);
  });
});
