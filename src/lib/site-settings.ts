import type { APIContext } from 'astro';
import { z } from 'zod';
import { createPublicSupabaseClient } from '../server/supabase';
import { summary } from './seo';

export interface SiteSettings {
  brand: string;
  description: string;
  footerText: string;
  contactEmail: string | null;
}

export const DEFAULT_SETTINGS: SiteSettings = {
  brand: 'The Commonplace',
  description: 'A text-first literary archive of noteworthy passages and substantial readings.',
  footerText: '',
  contactEmail: null,
};

export const INFO_SLUGS = ['about', 'editorial-policy', 'privacy', 'contact'] as const;
export type InfoSlug = (typeof INFO_SLUGS)[number];

/** Headings are fixed; the built-in text is shown while the saved text is blank. */
export const infoPage = (slug: InfoSlug, brand: string): { heading: string; builtIn: string[] } => ({
  about: { heading: `About ${brand}`, builtIn: [`${brand} is a text-first literary archive built for attentive reading and durable source discovery.`, 'The archive presents complete selected passages, keeps source relationships visible, and avoids popularity rankings, advertising, and public accounts.'] },
  'editorial-policy': { heading: 'Editorial policy', builtIn: ['Passages are selected and published by the administrator. Attribution and available source details are shown without inventing missing metadata.', 'The archive preserves paragraph breaks and source wording in plain text.'] },
  privacy: { heading: 'Privacy', builtIn: [
    `You can read ${brand} without an account. The website has no reader accounts, analytics, advertising or tracking, and reading its public pages sets no cookies. Its fonts and scripts are served by the website itself.`,
    'Your colour theme, reading text size and saved passages are kept in your browser\'s local storage. The theme and text size stay on your device. For saved passages only an identifier for each is stored, and clearing your browser data removes all of these.',
    'Opening My Commonplace sends the identifiers of your saved passages to this website so that it can show their current text. We do not store them or link them to you, but they are part of the requested address, so hosting logs may record them.',
    'Copy and Share use your device\'s own clipboard and sharing features, and only when you choose them.',
    'The services that host the website and its database process each request in order to answer it, and may keep technical logs such as IP address, time, requested page and browser type.',
    'Signing in is only for the administrator. It uses an email address, a password and a second verification step, handled by our authentication provider. It sets cookies that keep the administrator signed in and protect forms; the website records administrative sessions and actions; and unsaved writing may be kept in the administrator\'s own browser.',
    'If a contact address is published here and you write to it, your address and message are received by email and used to read and answer you.',
  ] },
  contact: { heading: 'Contact', builtIn: [] },
})[slug];

/** Taken from the text the page shows. */
export const infoDescription = (slug: InfoSlug, body: string, brand: string): string =>
  summary(body || infoPage(slug, brand).builtIn[0] || `Contact details for ${brand}.`);

/** Only a well-formed address is ever shown or linked. */
export const publicEmail = (value: string | null | undefined): string | null => z.email().safeParse(value).data ?? null;

/** The saved settings for this request. A failed read shows the built-in values rather than breaking the page. */
export async function loadSiteSettings(context: Pick<APIContext, 'request' | 'cookies' | 'locals'>): Promise<SiteSettings> {
  const held = context.locals.siteSettings;
  if (held) return held;
  let settings = DEFAULT_SETTINGS;
  try {
    const client = createPublicSupabaseClient(context as APIContext);
    const data = client ? (await client.from('site_settings').select('brand,description,footer_text,contact_email').eq('id', 1).maybeSingle()).data : null;
    if (data) settings = { brand: data.brand.trim() || DEFAULT_SETTINGS.brand, description: data.description.trim() || DEFAULT_SETTINGS.description, footerText: data.footer_text.trim(), contactEmail: publicEmail(data.contact_email) };
  } catch {
    // The built-in values stand.
  }
  context.locals.siteSettings = settings;
  return settings;
}

export async function loadInfoBody(context: APIContext, slug: InfoSlug): Promise<string> {
  try {
    const client = createPublicSupabaseClient(context);
    return client ? (await client.from('pages').select('body').eq('slug', slug).maybeSingle()).data?.body.trim() ?? '' : '';
  } catch {
    return '';
  }
}
