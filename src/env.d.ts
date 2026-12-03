/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    showAdministration: boolean;
    /** Set only after full administrator authorization. */
    administratorId?: string;
    /** Read once per request. */
    siteSettings?: import('./lib/site-settings').SiteSettings;
  }
}
