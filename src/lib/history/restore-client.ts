import { confirmDialog } from '../confirm-dialog';
import { sameSnapshot, toSnapshot, type DraftSnapshot } from '../autosave/snapshot';
import { bufferKey, createIndexedDbStore, type DraftStore } from '../autosave/store';

/** Stores the working text a restore would replace and proves it can be read back; false means the restore must not proceed. */
export async function keepReplacedCopy(store: DraftStore, adminId: string, excerptId: string, snapshot: DraftSnapshot, base: number | null): Promise<boolean> {
  const key = `${bufferKey(adminId, excerptId)}:${crypto.randomUUID()}`;
  const stamp = crypto.randomUUID();
  try {
    await store.put({ key, adminId, excerptId, snapshot, base, draft: null, pending: null, copy: true, stamp, savedAt: new Date().toISOString() }, null);
    const stored = (await store.list(adminId)).find((record) => record.key === key);
    return Boolean(stored && stored.copy && sameSnapshot(stored.snapshot, snapshot));
  } catch { return false; }
}

export function bindRestore(store: DraftStore = createIndexedDbStore()): void {
  const operations = new WeakMap<HTMLElement, string>();
  document.addEventListener('click', (event) => { void (async () => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-restore]');
    if (!button || button.disabled) return;
    const { excerptId = '', adminId = '', csrf = '', revision = '', base = '', draft = '' } = button.dataset;
    const note = document.querySelector<HTMLElement>('[data-restore-message]');
    const say = (message: string) => { if (note) { note.textContent = message; note.hidden = !message; } };
    const question = draft
      ? `It becomes your private working copy. Your current working text will be kept on this device first. Published content does not change.`
      : 'It becomes your private working copy. Published content does not change.';
    if (!(await confirmDialog({ title: `Restore version ${revision}?`, text: question, confirm: 'Restore' })) || button.disabled) return;
    button.disabled = true;
    void (async () => {
      try {
        let draftRevision: number | null = draft ? Number(draft) : null;
        if (draftRevision !== null) {
          const current = await fetch(`/api/admin/excerpts/${excerptId}/restore`, { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' }).then((r): Promise<{ draft: number | null; snapshot: Record<string, unknown> | null } | null> => r.ok ? r.json() : Promise.resolve(null)).catch(() => null);
          if (!current) { say('The current working copy could not be read, so nothing was restored.'); return; }
          if (current.draft !== draftRevision) { say('The working copy changed after this page opened. Reload and try again. Nothing was restored.'); return; }
          if (current.snapshot && !(await keepReplacedCopy(store, adminId, excerptId, toSnapshot(current.snapshot), Number(base)))) {
            say('Your current working text could not be saved on this device, so nothing was restored. Copy it from the editor first.');
            return;
          }
          draftRevision = current.draft;
        }
        // One identifier per button press sequence, so a lost response can be retried safely.
        const operation = operations.get(button) ?? crypto.randomUUID();
        operations.set(button, operation);
        const response = await fetch(`/api/admin/excerpts/${excerptId}/restore`, {
          method: 'POST', credentials: 'same-origin', redirect: 'manual', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
          body: JSON.stringify({ admin_id: adminId, operation_id: operation, revision: Number(revision), base: Number(base), draft: draftRevision }), signal: AbortSignal.timeout(25_000),
        }).catch(() => null);
        const reply = await response?.json().catch(() => null) as { ok?: boolean; message?: string } | null;
        if (response?.ok && reply?.ok) { window.location.assign(`/admin/excerpts/${excerptId}/edit?restored=${revision}`); return; }
        say(reply?.message ?? 'No connection. Nothing was restored; trying again is safe.');
      } finally { button.disabled = false; }
    })();
  })(); });
}
