import type { Page } from '@playwright/test';
import { binRow, purge, recycleExcerpt, recycleSource, visit } from './app.ts';
import { sectionFor, type Ledger } from './ledger.ts';

/** Removes only the ledger's records, through the application. Returns the identifiers that could not be removed. */
export async function cleanup(page: Page, ledger: Ledger): Promise<string[]> {
  const left: string[] = [];
  for (const { type, id } of [...ledger.entries()].reverse()) {
    try {
      const detail = `/admin/${sectionFor(type)}/${id}`;
      const response = await visit(page, detail);
      if (response?.status() === 503) throw new Error('unreachable');
      if (response?.status() !== 404) {
        const active = await (await binRow(page, type, id, ledger.marker)).count() === 0;
        if (active) await (type === 'excerpt' ? recycleExcerpt(page, ledger, id) : recycleSource(page, ledger, type, id));
        await purge(page, ledger, type, id);
        if ((await visit(page, detail))?.status() !== 404) throw new Error('still present');
      }
      ledger.forget(id);
    } catch { left.push(`${type} ${id}`); }
  }
  return left;
}
