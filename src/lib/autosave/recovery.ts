import { sameSnapshot, type DraftSnapshot } from './snapshot';
import type { DraftRecord } from './store';

export interface ServerDraft { snapshot: DraftSnapshot; base: number | null; draft: number | null; lastMutationId: string | null }
/** `same`: already on the server. `resumable`: unsent edits on the same server version. `diverged`: keep both. */
export type Recovery = 'same' | 'resumable' | 'diverged';

export function classifyRecovery(record: DraftRecord, server: ServerDraft): Recovery {
  if (sameSnapshot(record.snapshot, server.snapshot)) return 'same';
  if (record.copy) return 'diverged';
  if (record.base === server.base && record.draft === server.draft) return 'resumable';
  // The server applied our request but the response was lost; replaying it is safe.
  return record.pending && record.pending.mutationId === server.lastMutationId ? 'resumable' : 'diverged';
}
