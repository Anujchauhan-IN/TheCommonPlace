/** Homepage editor interactions, and the snapshot that puts the saved configuration back. Interface only. */
import type { Page } from '@playwright/test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { accept, visit } from './app.ts';
import { PRIVATE_DIR, writePrivate } from './config.ts';
import type { Ledger } from './ledger.ts';

export interface SectionState { key: string; enabled: boolean; entity: string; items: string[] }

export const snapshotPath = (runId: string) => join(PRIVATE_DIR, `homepage-${runId}.json`);
/** Retries a load that did not produce the editor, so a lost connection is not read as an empty homepage. */
export async function openEditor(page: Page): Promise<void> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await visit(page, '/admin/homepage').catch((error: unknown) => { if (attempt === 4) throw error; });
    if (await page.locator('.homepage-editor__sections').count()) return;
  }
  throw new Error('The homepage editor could not be loaded.');
}

export const readEditor = (page: Page): Promise<SectionState[]> => page.locator('.homepage-editor__sections > li').evaluateAll((rows) => rows.map((row) => {
  const key = row.id.replace('section-', '');
  return {
    key,
    enabled: row.querySelector<HTMLInputElement>(`input[name="enabled_${key}"]`)?.checked ?? false,
    entity: row.querySelector<HTMLInputElement>(`input[name="entity_${key}"]:checked`)?.value ?? '',
    items: [...row.querySelectorAll<HTMLInputElement>(`input[name="item_${key}"]`)].map((input) => input.value),
  };
}));

/** Saved before the first change and never overwritten, so an interrupted run still restores the original. */
export async function keepSnapshot(page: Page, runId: string): Promise<SectionState[]> {
  const path = snapshotPath(runId);
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as SectionState[];
  await openEditor(page);
  const state = await readEditor(page);
  writePrivate(path, state);
  return state;
}

/** Presses one editor button and waits for the page it returns. */
export async function press(page: Page, op: string): Promise<void> {
  await Promise.all([
    page.waitForResponse((reply) => reply.request().method() === 'POST' && reply.url().includes('/admin/homepage'), { timeout: 90_000 }),
    page.locator(`.homepage-editor button[name="op"][value="${op}"]:not(.sr-only)`).first().click({ timeout: 60_000 }),
  ]);
  await page.waitForLoadState('networkidle');
}

async function pick(page: Page, scope: string, value: string): Promise<void> {
  await page.locator(`${scope} [data-selector-toggle]`).click({ timeout: 60_000 });
  await page.locator(`${scope} label:has(input[value="${value}"])`).click({ timeout: 60_000 });
}

export const excerptOption = (page: Page, key: string, id: string) => page.locator(`#section-${key} .homepage-editor__add input[value="${id}"]`);

export async function addPassage(page: Page, key: string, id: string): Promise<void> {
  await pick(page, `#section-${key} .homepage-editor__add`, id);
  await press(page, `add:${key}`);
}

export async function chooseEntity(page: Page, key: 'author' | 'bookshelf', id: string): Promise<void> {
  await pick(page, `#section-${key} [data-source-picker="${key === 'author' ? 'author' : 'book'}"]`, id);
  await Promise.all([
    page.waitForResponse((reply) => reply.request().method() === 'POST', { timeout: 90_000 }),
    page.locator(`#section-${key} button[value="refresh"]`).click({ timeout: 60_000 }),
  ]);
  await page.waitForLoadState('networkidle');
}

export async function publishHomepage(page: Page): Promise<void> {
  await page.locator('.homepage-editor button[value="publish"]').click({ timeout: 60_000 });
  await Promise.all([page.waitForURL((address) => address.searchParams.has('saved'), { timeout: 90_000 }), accept(page)]);
  await page.waitForLoadState('networkidle');
}

export async function setVisible(page: Page, key: string, visible: boolean): Promise<void> {
  await page.locator(`input[name="enabled_${key}"]`).setChecked(visible);
}

/** Removes only this run's choices, restores order and visibility, publishes and confirms the result matches. */
export async function restoreHomepage(page: Page, ledger: Ledger, runId: string): Promise<void> {
  const path = snapshotPath(runId);
  if (!existsSync(path)) return;
  const original = JSON.parse(readFileSync(path, 'utf8')) as SectionState[];
  await openEditor(page);
  for (const section of await readEditor(page)) {
    for (const id of section.items) {
      if (ledger.includes(id) && !original.some((item) => item.items.includes(id))) await press(page, `remove:${section.key}:${id}`);
    }
  }
  for (const section of original) {
    const current = (await readEditor(page)).find((item) => item.key === section.key);
    if (current && !section.entity && current.entity && ledger.includes(current.entity)) {
      await page.locator(`#section-${section.key} [data-selector-clear]`).first().click();
    }
    await setVisible(page, section.key, section.enabled);
  }
  for (const [position, section] of original.entries()) {
    while ((await readEditor(page)).findIndex((item) => item.key === section.key) > position) await press(page, `section:${section.key}:up`);
  }
  await publishHomepage(page);
  await openEditor(page);
  const restored = await readEditor(page);
  if (JSON.stringify(restored) !== JSON.stringify(original)) throw new Error(`The homepage was not restored. The original is kept in ${path}.`);
  rmSync(path, { force: true });
}
