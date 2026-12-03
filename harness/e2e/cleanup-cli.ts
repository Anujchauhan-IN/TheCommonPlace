/** Finishes cleanup for an interrupted run: `E2E_MUTATE=yes E2E_RUN_ID=<id> npm run e2e:cleanup`. */
import { launchChromium } from '../support.ts';
import { mutationOptIn, Refused } from './config.ts';
import { existsSync } from 'node:fs';
import { cleanup } from './cleanup.ts';
import { restoreHomepage, snapshotPath } from './homepage.ts';
import { Ledger } from './ledger.ts';
import { openAuthenticated, requireServer } from './session.ts';
import { restoreSettings, settingsSnapshotPath } from './settings.ts';

async function main(): Promise<void> {
  const mutation = mutationOptIn();
  if (!mutation) throw new Refused('Cleanup changes the database: set E2E_MUTATE=yes and the E2E_RUN_ID of the run to clean.');
  const ledger = new Ledger(mutation);
  if (!ledger.entries().length && !existsSync(snapshotPath(mutation.runId)) && !existsSync(settingsSnapshotPath(mutation.runId))) { console.log('Nothing is recorded for that run.'); return; }
  await requireServer();
  const browser = await launchChromium();
  try {
    const session = await openAuthenticated(browser);
    await restoreSettings(session.page, mutation.runId);
    await restoreHomepage(session.page, ledger, mutation.runId);
    const left = await cleanup(session.page, ledger);
    await session.close();
    if (left.length) { console.error(`Not removed (recorded in ${ledger.path}):\n${left.join('\n')}`); process.exitCode = 1; }
    else console.log('Every record from that run was removed.');
  } finally { await browser.close(); }
}

await main().catch((error: unknown) => { console.error(error instanceof Refused ? error.message : 'Cleanup failed; the ledger is unchanged for the records not removed.'); process.exitCode = 1; });
