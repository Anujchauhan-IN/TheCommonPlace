/// <reference types="astro/client" />

/** Read on the server only, and fixed when the website is built. */
interface ImportMetaEnv {
  readonly SITE_URL?: string;
}

declare namespace App {
  interface Locals {
    showAdministration: boolean;
    /** Set only after full administrator authorization. */
    administratorId?: string;
    /** Read once per request. */
    siteSettings?: Promise<import('./lib/site-settings').SiteSettings>;
    /** The public Utilities pages, read once per request. */
    utilityPages?: Promise<import('./lib/info-pages').UtilityPage[]>;
  }
}
