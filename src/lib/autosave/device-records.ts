import { confirmDialog } from '../confirm-dialog';
import { bufferKey, type DraftRecord, type DraftStore } from './store';

const button = (label: string, action: () => void) => {
  const element = document.createElement('button'); element.type = 'button'; element.textContent = label;
  element.addEventListener('click', action); return element;
};
export const recordSummary = (record: DraftRecord) => record.snapshot.title || Array.from(record.snapshot.body.replace(/\s+/g, ' ').trim()).slice(0, 80).join('') || 'Untitled excerpt';
export const editorPath = (record: DraftRecord) => record.base === null ? `/admin/excerpts/new?draft=${record.excerptId}` : `/admin/excerpts/${record.excerptId}/edit`;

/** Moves content to a new excerpt. The original is removed only after the new buffer is stored. */
export async function saveAsNewDraft(store: DraftStore, record: DraftRecord): Promise<void> {
  const excerptId = crypto.randomUUID();
  await store.put({ ...record, key: bufferKey(record.adminId, excerptId), excerptId, snapshot: { ...record.snapshot, slug: '' }, base: null, draft: null, pending: null, copy: false, stamp: crypto.randomUUID() }, null);
  await store.remove(record.key, record.stamp);
  window.location.assign(`/admin/excerpts/new?draft=${excerptId}`);
}

/** One list item with the only ways content leaves the device: copy, move to a new draft, or confirmed removal. */
export function deviceRecordItem(store: DraftStore, record: DraftRecord, options: { open: boolean; beforeLeave?: () => void }): HTMLLIElement {
  const item = document.createElement('li');
  const text = document.createElement('p');
  const saved = new Date(record.savedAt);
  text.textContent = `${recordSummary(record)} — ${record.copy ? 'kept copy' : 'unsaved'}${Number.isNaN(saved.getTime()) ? '' : `, ${saved.toLocaleString()}`}`;
  const actions = document.createElement('div');
  const feedback = document.createElement('span'); feedback.setAttribute('role', 'status');
  if (options.open) { const link = document.createElement('a'); link.href = editorPath(record); link.textContent = 'Open'; actions.appendChild(link); }
  for (const control of [
    button('Copy text', () => { void copyText(record.snapshot.body).then((done) => { feedback.textContent = done ? 'Copied.' : 'Copying is unavailable.'; }); }),
    button('Save as new draft', () => { options.beforeLeave?.(); saveAsNewDraft(store, record).catch(() => { feedback.textContent = 'Device storage failed. Copy the text instead.'; }); }),
    button('Remove', () => { void confirmDialog({ title: 'Remove this copy?', text: 'It is permanently removed from this device.', confirm: 'Remove' }).then((yes) => { if (yes) return store.remove(record.key, record.stamp).then(() => item.remove(), () => { feedback.textContent = 'The copy could not be removed.'; }); }); }),
    feedback,
  ]) actions.appendChild(control);
  item.appendChild(text); item.appendChild(actions);
  return item;
}

export async function copyText(value: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(value); return true; } catch { return false; }
}
