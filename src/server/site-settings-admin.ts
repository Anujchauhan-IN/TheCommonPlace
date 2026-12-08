import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { plainNewlines } from '../lib/autosave/snapshot';

type AdminClient = SupabaseClient<Database>;

/** Site-wide details only. The text of every informational page is edited under Pages. */
export interface GeneralValues { brand: string; description: string; footer_text: string; contact_email: string }
export type SavedSettings = GeneralValues & { revision: number };

export async function loadAdminSettings(client: AdminClient): Promise<SavedSettings> {
  const { data, error } = await client.from('site_settings').select('brand,description,footer_text,contact_email,revision').eq('id', 1).single();
  if (error) throw new Error('settings_unavailable');
  return { ...data, contact_email: data.contact_email ?? '' };
}

/** Counted as the database counts them: Unicode code points. */
const upTo = (limit: number, label: string) => z.string().refine((value) => Array.from(value).length <= limit, `${label} holds at most ${limit} characters.`);
const line = (value: unknown) => typeof value === 'string' ? plainNewlines(value).trim() : '';

const generalSchema = z.object({
  brand: upTo(200, 'Brand name').min(1, 'Enter a brand name.'),
  description: upTo(2000, 'Description'),
  footer_text: upTo(20000, 'Footer text'),
  contact_email: z.union([z.literal(''), z.email('Enter a complete email address, or leave it blank.').max(320)]),
});

export const generalFromForm = (form: FormData): GeneralValues => ({ brand: line(form.get('brand')), description: line(form.get('description')), footer_text: line(form.get('footer_text')), contact_email: line(form.get('contact_email')) });
export function settingsProblems(general: GeneralValues): string[] {
  const result = generalSchema.safeParse(general);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

export type SettingsSaveResult = { ok: true; audited: boolean } | { ok: false; message: string };

/**
 * Saves the site details. A single-row update is atomic, and it applies only to the revision the form showed.
 * The audit entry follows in its own statement.
 */
export async function saveSettings(client: AdminClient, adminId: string, revision: number, general: GeneralValues): Promise<SettingsSaveResult> {
  const problems = settingsProblems(general);
  if (problems.length) return { ok: false, message: `${problems.join(' ')} Nothing was changed.` };
  const update = await client.from('site_settings').update({ ...general, contact_email: general.contact_email || null }).eq('id', 1).eq('revision', revision).select('revision');
  if (update.error) return { ok: false, message: update.error.code === '42501' ? 'Your administrator session is no longer authorized.' : 'The settings could not be saved. Nothing was changed.' };
  if (!update.data.length) return { ok: false, message: 'These settings were changed elsewhere. Reset to load them, then make your changes again. Nothing was changed.' };
  const audit = await client.from('admin_activity').insert({ actor_id: adminId, action: 'settings.saved', entity_type: 'settings', metadata: { section: 'general' } });
  return { ok: true, audited: !audit.error };
}
