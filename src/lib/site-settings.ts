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

/** The description the database was first seeded with. A saved copy of it was never chosen by the operator. */
const SEEDED_DESCRIPTION = 'A text-first literary archive of noteworthy passages and substantial readings.';

export const DEFAULT_SETTINGS: SiteSettings = {
  brand: 'The Commonplace',
  description: 'The Commonplace is a digital literary archive for collecting, exploring and revisiting noteworthy passages, quotations and substantial readings.',
  footerText: '',
  contactEmail: null,
};

export const INFO_SLUGS = ['about', 'editorial-policy', 'privacy', 'contact'] as const;
export type InfoSlug = (typeof INFO_SLUGS)[number];

/**
 * Headings are fixed; the built-in text is shown while the saved text is blank. It is written for readers, and every
 * statement describes what the website actually does. Sentences about writing in appear only with a contact address.
 */
export const infoPage = (slug: InfoSlug, brand: string, hasContact = false): { heading: string; builtIn: string[] } => ({
  about: { heading: `About ${brand}`, builtIn: [
    `${brand} is my personal reading space, shared with anyone who would like to read along. It is a commonplace book kept in public: passages I have read and wanted to hold on to, gathered in one place.`,
    'What is here follows my own reading interests and experience. It is not a survey of literature or an official collection. Some passages are short quotations; others are longer extracts from literature, philosophy, history and other published writing.',
    'You can read the passages, and from each one follow its author, its book or its topics to see what else is here. You can search the collection, open a passage at random, and save passages in your browser to come back to. You can also copy or share a passage, turn it into an image, or use the separate Create Image page to make an image from any words you type or paste.',
    'I share it because reading is better in company. A passage means more to me beside its source and the other things I have read, and I would like other readers to be able to wander the same way. There are no reader accounts, rankings or advertisements; the words come first.',
  ] },
  'editorial-policy': { heading: 'Editorial policy', builtIn: [
    'I choose passages one at a time, for what they give me as reading. The selection follows my own reading interests and editorial judgement. It is not an official assessment of any author, book or period.',
    'The collection is not exhaustive. A writer or work being absent says nothing about its worth, and being included is not a ranking.',
    'I aim to keep the original wording, spelling, punctuation, paragraphs and line breaks, as plain text, without rewriting or paraphrasing. Where something is left out or added, it should be marked. A note about a passage is kept apart from the quoted words and labelled as editorial context.',
    'A passage carries whatever is known about its source: author, work, edition, translator, dates, page or section, and a source link. What is not known is left out. It is not guessed or filled in. The words belong to their authors and to whoever holds the rights to them; I claim no ownership of any work quoted here.',
    'Images are another way of presenting a passage. An image made from a passage names its author. If you change the words in the image, the author\'s name is left out unless you choose to keep it, because edited words are not necessarily the author\'s. A website watermark with the site\'s address can be switched on or off. Images are drawn in your browser and are not uploaded, and passages longer than 1,000 characters cannot be made into images.',
    `Attribution may be incomplete or mistaken, so check an important quotation against a reliable edition.${hasContact ? ' If you notice an error, you are welcome to write to the address on the Contact page.' : ''}`,
  ] },
  privacy: { heading: 'Privacy', builtIn: [
    `You can read ${brand} without an account. The website includes no analytics, advertising or tracking, sets no cookies while you read its public pages, and serves its own fonts and scripts.`,
    'Your colour theme, reading text size and saved passages are kept in your browser\'s local storage. The theme and text size stay on your device. For saved passages only an identifier for each is stored. Clearing your browser data removes all of these.',
    'Some requests carry what you ask for. Search words, filters and page choices are part of the web address, and opening My Commonplace sends the identifiers of your saved passages so that their current text can be shown. The website keeps no record of its own of these, but they are part of the requested address, so hosting logs may record them.',
    'The services that host the website and its database process requests in order to answer them. They may keep technical logs, such as IP address, time, requested page and browser type, for running and protecting the service. How long those logs are kept depends on the providers.',
    'Copy, Share and Create image use your device. An image is made in your browser and is not uploaded; what you copy or share goes only where you send it. Source links lead to other websites, which have their own practices.',
    'A private sign-in page, used to maintain the collection, is not meant for visitors. Opening it sets a security cookie.',
    ...(hasContact ? ['If you write to the contact address, your email address and message are received by email and used to read and answer you.'] : []),
  ] },
  contact: { heading: 'Contact', builtIn: [] },
})[slug];

/** Taken from the text the page shows. */
export const infoDescription = (slug: InfoSlug, body: string, brand: string): string =>
  summary(body || infoPage(slug, brand).builtIn[0] || `Contact details for ${brand}.`);

/** Only a well-formed address is ever shown or linked. */
export const publicEmail = (value: string | null | undefined): string | null => z.email().safeParse(value).data ?? null;

type SettingsContext = Pick<APIContext, 'request' | 'cookies' | 'locals'>;

/** The saved settings for this request, read once however many ask at the same time. */
export function loadSiteSettings(context: SettingsContext): Promise<SiteSettings> {
  context.locals.siteSettings ??= readSiteSettings(context);
  return context.locals.siteSettings;
}

/** A failed read shows the built-in values rather than breaking the page. */
async function readSiteSettings(context: SettingsContext): Promise<SiteSettings> {
  let settings = DEFAULT_SETTINGS;
  try {
    const client = createPublicSupabaseClient(context as APIContext);
    const data = client ? (await client.from('site_settings').select('brand,description,footer_text,contact_email').eq('id', 1).maybeSingle()).data : null;
    const saved = data?.description.trim();
    if (data) settings = { brand: data.brand.trim() || DEFAULT_SETTINGS.brand, description: saved && saved !== SEEDED_DESCRIPTION ? saved : DEFAULT_SETTINGS.description, footerText: data.footer_text.trim(), contactEmail: publicEmail(data.contact_email) };
  } catch {
    // The built-in values stand.
  }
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
