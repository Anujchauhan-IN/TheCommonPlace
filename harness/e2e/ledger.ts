import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PRIVATE_DIR, writePrivate, type Mutation } from './config.ts';

export type SourceType = 'author' | 'book' | 'edition' | 'topic';
export type RecordType = 'excerpt' | SourceType;
export const sectionFor = (type: RecordType) => `${type}s`;
export interface Entry { type: RecordType; id: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The exact records one run created. Cleanup may touch nothing else. */
export class Ledger {
  readonly path: string;
  readonly marker: string;
  constructor(mutation: Mutation, directory = PRIVATE_DIR) { this.path = join(directory, `ledger-${mutation.runId}.json`); this.marker = mutation.marker; }
  entries(): Entry[] { return existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) as Entry[] : []; }
  /** Recorded before or as soon as the record exists, so an interrupted run can still be cleaned up. */
  add(type: RecordType, id: string): void {
    if (!UUID.test(id)) throw new Error('Refusing to record something that is not a record identifier.');
    const entries = this.entries();
    if (!entries.some((entry) => entry.id === id)) writePrivate(this.path, [...entries, { type, id }]);
  }
  includes(id: string): boolean { return this.entries().some((entry) => entry.id === id); }
  forget(id: string): void {
    const rest = this.entries().filter((entry) => entry.id !== id);
    if (rest.length) writePrivate(this.path, rest); else rmSync(this.path, { force: true });
  }
}
