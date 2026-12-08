/** Site settings editor interactions, and the snapshot that puts the saved values back. Interface only. */
import type { Page } from '@playwright/test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { accept, visit } from './app.ts';
import { PRIVATE_DIR, writePrivate } from './config.ts';

export const SECTIONS = ['general', 'about', 'editorial-policy', 'privacy', 'contact'] as const;
export type Section = (typeof SECTIONS)[number];
export type Values = Record<string, string>;
const FIELDS = (section: Section) => section === 'general' ? ['brand', 'description', 'footer_text', 'contact_email'] : ['body'];

export const settingsSnapshotPath = (runId: string) => join(PRIVATE_DIR, `settings-${runId}.json`);

export async function openSettings(page: Page, section: Section): Promise<void> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await visit(page, section === 'general' ? '/admin/settings' : `/admin/pages/${section}`).catch((error: unknown) => { if (attempt === 4) throw error; });
    if (await page.locator('.settings-form').count()) return;
  }
  throw new Error('The settings page could not be loaded.');
}

export const field = (page: Page, name: string) => page.locator(`.settings-form [name="${name}"]`);

export async function readForm(page: Page, section: Section): Promise<Values> {
  const values: Values = {};
  for (const name of FIELDS(section)) values[name] = await field(page, name).inputValue();
  return values;
}

export async function fillForm(page: Page, values: Values): Promise<void> {
  for (const [name, value] of Object.entries(values)) await field(page, name).fill(value);
}

export const pressSave = (page: Page) => page.locator('.settings-form button[value="save"]').click({ timeout: 60_000 });

export async function confirmSave(page: Page): Promise<void> {
  await pressSave(page);
  await Promise.all([page.waitForURL((address) => address.searchParams.has('saved'), { timeout: 120_000 }), accept(page)]);
  await page.waitForLoadState('networkidle');
}

/** Saved before the first change and never overwritten, so an interrupted run still restores the original. */
export async function keepSettings(page: Page, runId: string): Promise<Record<Section, Values>> {
  const path = settingsSnapshotPath(runId);
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as Record<Section, Values>;
  const state = {} as Record<Section, Values>;
  for (const section of SECTIONS) { await openSettings(page, section); state[section] = await readForm(page, section); }
  writePrivate(path, state);
  return state;
}

export async function restoreSettings(page: Page, runId: string): Promise<void> {
  const path = settingsSnapshotPath(runId);
  if (!existsSync(path)) return;
  const original = JSON.parse(readFileSync(path, 'utf8')) as Record<Section, Values>;
  for (const section of SECTIONS) {
    await openSettings(page, section);
    if (JSON.stringify(await readForm(page, section)) === JSON.stringify(original[section])) continue;
    await fillForm(page, original[section]);
    await confirmSave(page);
    await openSettings(page, section);
    if (JSON.stringify(await readForm(page, section)) !== JSON.stringify(original[section])) throw new Error(`The ${section} settings were not restored. The originals are kept in ${path}.`);
  }
  rmSync(path, { force: true });
}
