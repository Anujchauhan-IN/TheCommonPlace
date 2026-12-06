import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database } from '../../database.types';
import { plainNewlines } from '../lib/autosave/snapshot';
import { INFO_SLUGS, type InfoSlug } from '../lib/site-settings';

type AdminClient = SupabaseClient<Database>;
export const SETTINGS_SECTIONS = ['general', ...INFO_SLUGS] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export interface GeneralValues { brand: string; description: string; footer_text: string; contact_email: string }
export interface SavedSettings {
  general: GeneralValues & { revision: number };
  /** The text of About, Editorial policy, Privacy and Contact, for those that still exist. */
  pages: Partial<Record<InfoSlug, { body: string; revision: number }>>;
}

export async function loadAdminSettings(client: AdminClient): Promise<SavedSettings> {
  const [settings, pages] = await Promise.all([
    client.from('site_settings').select('brand,description,footer_text,contact_email,revision').eq('id', 1).single(),
    client.from('pages').select('slug,body,revision'),
  ]);
  if (settings.error || pages.error) throw new Error('settings_unavailable');
  // A page an administrator renamed or deleted is simply absent: it is managed under Pages.
  const bySlug = Object.fromEntries(INFO_SLUGS.flatMap((slug) => {
    const row = pages.data.find((page) => String(page.slug) === slug);
    return row ? [[slug, { body: row.body, revision: row.revision }]] : [];
  })) as SavedSettings['pages'];
  return { general: { ...settings.data, contact_email: settings.data.contact_email ?? '' }, pages: bySlug };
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
export const bodyFromForm = (form: FormData) => line(form.get('body'));

export function settingsProblems(section: SettingsSection, general: GeneralValues, body: string): string[] {
  const result = section === 'general' ? generalSchema.safeParse(general) : upTo(20000, 'Page text').safeParse(body);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

export type SettingsSaveResult = { ok: true; audited: boolean } | { ok: false; message: string };

/**
 * Saves one record: the site settings or one page. A single-row update is atomic, and it applies only to the
 * revision the form showed. The audit entry follows in its own statement.
 */
export async function saveSettings(client: AdminClient, adminId: string, section: SettingsSection, revision: number, general: GeneralValues, body: string): Promise<SettingsSaveResult> {
  const problems = settingsProblems(section, general, body);
  if (problems.length) return { ok: false, message: `${problems.join(' ')} Nothing was changed.` };
  const update = section === 'general'
    ? await client.from('site_settings').update({ ...general, contact_email: general.contact_email || null }).eq('id', 1).eq('revision', revision).select('revision')
    : await client.from('pages').update({ body }).eq('slug', section).eq('revision', revision).select('revision');
  if (update.error) return { ok: false, message: update.error.code === '42501' ? 'Your administrator session is no longer authorized.' : 'The settings could not be saved. Nothing was changed.' };
  if (!update.data.length) return { ok: false, message: 'These settings were changed elsewhere. Reset to load them, then make your changes again. Nothing was changed.' };
  const audit = await client.from('admin_activity').insert({ actor_id: adminId, action: 'settings.saved', entity_type: 'settings', metadata: { section } });
  return { ok: true, audited: !audit.error };
}
