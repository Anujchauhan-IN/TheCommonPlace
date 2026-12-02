import { confirmDialog } from '../confirm-dialog';
import { copyText, deviceRecordItem, saveAsNewDraft } from './device-records';
import { AutosaveEngine, type EngineState, type SaveStatus } from './engine';
import { bindPublication } from '../publication/client';
import { classifyRecovery } from './recovery';
import { SNAPSHOT_FIELDS, toSnapshot, type DraftSnapshot } from './snapshot';
import { bufferKey, createIndexedDbStore, type DraftRecord } from './store';
import { createDraftTransport } from './transport';

const LABELS: Record<SaveStatus, string> = {
  idle: '', unsaved: 'Unsaved', saving: 'Saving…', saved: 'Saved', empty: 'Saved on this device', device: 'Saved on this device',
  invalid: 'Not saved', conflict: 'Conflict', signin: 'Sign in required', 'wrong-admin': 'Saving paused',
};

/** One editing tab per excerpt. Without Web Locks, buffer stamps and server revisions still prevent overwrites. */
async function acquireEditingLock(name: string): Promise<boolean> {
  const locks = (navigator as Partial<Navigator>).locks;
  if (!locks) return true;
  const attempt = () => new Promise<boolean>((resolve) => {
    void locks.request(name, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise<never>(() => undefined) : undefined;
    }).catch(() => resolve(true));
  });
  if (await attempt()) return true;
  // The previous document may still be unloading after a navigation.
  await new Promise((resolve) => setTimeout(resolve, 300));
  return attempt();
}

export async function bindDraftEditor(form: HTMLFormElement, panel: HTMLElement): Promise<void> {
  const { adminId = '', excerptId = '' } = panel.dataset;
  const number = (value: string | undefined) => value ? Number(value) : null;
  const unsavedRender = panel.dataset.unsaved === 'true';
  const locked = panel.dataset.locked === 'true';
  const committed = panel.dataset.committed === 'true';
  const isDraft = panel.dataset.isDraft === 'true';
  const element = <T extends Element>(selector: string) => form.querySelector<T>(selector);
  const part = (name: string) => form.querySelector<HTMLElement>(`[data-draft-${name}]`);
  const field = (name: string) => form.elements.namedItem(name);
  const regions = [...form.querySelectorAll<HTMLElement>('.excerpt-editor__layout,.excerpt-editor__toolbar>div,.admin-sticky-actions,.publication')];
  const setEditable = (editable: boolean) => { for (const region of regions) region.inert = !editable; };
  const slug = element<HTMLInputElement>('[data-slug]');
  let slugEdited = Boolean(slug?.defaultValue);

  const read = (): DraftSnapshot => {
    const data = new FormData(form);
    const source: Record<string, unknown> = { topic_ids: data.getAll('topic_ids') };
    for (const name of SNAPSHOT_FIELDS) source[name] = data.get(name) ?? '';
    if (!slugEdited) source.slug = '';
    return toSnapshot(source);
  };

  /** Applies a recovered snapshot, retaining references that are no longer offered. */
  const apply = (snapshot: DraftSnapshot) => {
    const choose = (name: string, values: string[]) => {
      const picker = element<HTMLInputElement>(`input[name="${name}"]`)?.closest('.source-selector__options') ?? element(`[data-source-picker="${name.replace(/_ids?$/, '')}"] .source-selector__options`);
      if (!picker) return;
      for (const value of values) {
        if (!value || [...picker.querySelectorAll('input')].some((input) => input.value === value)) continue;
        const label = document.createElement('label'); label.setAttribute('data-selector-option', '');
        const input = document.createElement('input'); input.type = name === 'topic_ids' ? 'checkbox' : 'radio'; input.name = name; input.value = value;
        const text = document.createElement('span'); text.textContent = 'Unavailable record';
        label.appendChild(input); label.appendChild(text); picker.appendChild(label);
      }
      const inputs = [...picker.querySelectorAll('input')];
      for (const input of inputs) input.checked = name === 'topic_ids' ? values.includes(input.value) : input.value === (values[0] ?? '');
      (inputs.find((input) => input.checked) ?? inputs[0])?.dispatchEvent(new Event('change', { bubbles: true }));
    };
    for (const name of ['author_id', 'book_id', 'edition_id'] as const) choose(name, [snapshot[name]]);
    choose('topic_ids', snapshot.topic_ids);
    for (const name of SNAPSHOT_FIELDS) {
      if (name === 'author_id' || name === 'book_id' || name === 'edition_id' || name === 'slug') continue;
      const control = field(name);
      if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement) control.value = snapshot[name];
    }
    slugEdited = snapshot.slug !== '';
    if (slug) { slug.value = snapshot.slug; if (slugEdited) slug.dispatchEvent(new Event('input', { bubbles: true })); }
    element('[data-body]')?.dispatchEvent(new Event('input', { bubbles: true }));
  };

  form.dataset.autosave = 'on';
  setEditable(false);
  const statusText = part('status');
  const say = (name: string, text: string) => { const target = part(name); if (target) { target.textContent = text; target.hidden = !text; } };
  const show = (name: string, visible: boolean) => { const target = part(name); if (target) target.hidden = !visible; };

  if (!await acquireEditingLock(`commonplace-draft:${bufferKey(adminId, excerptId)}`)) {
    if (statusText) statusText.textContent = 'Open in another tab';
    say('message', 'This excerpt is being edited in another tab. Close that tab, then reload here.');
    show('reload', true);
    part('reload')?.addEventListener('click', () => window.location.reload());
    form.addEventListener('submit', (event) => event.preventDefault(), true);
    return;
  }

  const store = createIndexedDbStore();
  const transport = createDraftTransport((field('csrf') as HTMLInputElement | null)?.value ?? '');
  const baseline = read();
  const server = { snapshot: baseline, base: number(panel.dataset.base), draft: number(panel.dataset.draft), lastMutationId: panel.dataset.mutation || null };
  let adopt: DraftRecord | null = null;
  let offered: DraftRecord | null = null;
  const copies: DraftRecord[] = [];
  let storageFailed = false;
  try {
    for (const record of (await store.list(adminId)).filter((item) => item.excerptId === excerptId)) {
      if (record.key !== bufferKey(adminId, excerptId)) { copies.push(record); continue; }
      const recovery = classifyRecovery(record, server);
      if (recovery === 'same' && !unsavedRender) await store.remove(record.key, record.stamp);
      else if (recovery === 'same' || (recovery === 'resumable' && (server.base === null || unsavedRender))) adopt = record;
      else if (recovery === 'resumable') offered = record;
      else {
        const kept = { ...record, key: `${record.key}:${crypto.randomUUID()}`, copy: true, stamp: crypto.randomUUID() };
        await store.put(kept, null); await store.remove(record.key, record.stamp); copies.push(kept);
      }
    }
  } catch { storageFailed = true; }

  const keepAsCopy = async (record: DraftRecord) => {
    const kept = { ...record, key: `${record.key}:${crypto.randomUUID()}`, copy: true, pending: null, stamp: crypto.randomUUID() };
    await store.put(kept, null); await store.remove(record.key, record.stamp); return kept;
  };
  let leaving = false;
  const listCopies = (records: DraftRecord[]) => {
    if (!records.length) return;
    for (const record of records) part('copies')?.querySelector('ul')?.appendChild(deviceRecordItem(store, record, { open: false, beforeLeave: () => { leaving = true; } }));
    show('copies', true);
  };
  listCopies(copies);

  if (offered) {
    const record: DraftRecord = offered;
    show('recovery', true);
    if (statusText) statusText.textContent = 'Device copy found';
    await new Promise<void>((resolve) => {
      part('restore')?.addEventListener('click', () => { adopt = record; resolve(); });
      part('keep')?.addEventListener('click', () => { keepAsCopy(record).then((kept) => { listCopies([kept]); resolve(); }, () => say('message', 'The device copy could not be set aside. Restore it, or copy its text.')); });
    });
    show('recovery', false);
  }

  let started = false;
  const render = (state: EngineState) => {
    // "Saved on this device" is claimed only after the buffer write has been confirmed.
    if (statusText) statusText.textContent = (state.status === 'device' || state.status === 'empty') && !state.deviceSaved ? 'Not saved' : LABELS[state.status];
    panel.dataset.state = state.status;
    say('storage', state.storage === 'full' ? 'Device storage is full: there is no local backup. Keep this page open until it shows Saved.' : state.storage ? 'Device backup is unavailable. Keep this page open until it shows Saved.' : '');
    say('message', state.message || (state.status === 'conflict' ? 'The saved version changed elsewhere. Your text has not replaced it.' : state.status === 'wrong-admin' ? 'A different administrator is signed in. Sign in as the original administrator to continue.' : ''));
    show('signin', state.status === 'signin' || state.status === 'wrong-admin');
    show('conflict', state.status === 'conflict');
    show('discard', committed && state.draft !== null);
    show('delete', !committed || isDraft);
    if (started && state.base !== null && /\/new\/?$/.test(window.location.pathname)) {
      const path = `/admin/excerpts/${excerptId}/edit`;
      window.history.replaceState(null, '', path); form.action = path;
    }
  };

  if (adopt) apply((adopt).snapshot);
  const engine = new AutosaveEngine({ adminId, excerptId, snapshot: read(), base: server.base, draft: server.draft, store, transport, adopt, dirty: unsavedRender, onState: render });
  started = true;
  render(engine.state);
  if (storageFailed) say('storage', 'Device backup is unavailable. Keep this page open until it shows Saved.');
  setEditable(true);

  const changed = () => {
    const next = read();
    if (/\/new\/?$/.test(window.location.pathname) && !window.location.search) window.history.replaceState(null, '', `?draft=${excerptId}`);
    engine.change(next);
  };
  slug?.addEventListener('input', (event) => { if (event.isTrusted) slugEdited = true; });
  // Only real excerpt fields count; selector searches and inline source fields do not change the snapshot.
  const onEdit = () => { if (!leaving) queueMicrotask(() => { if (JSON.stringify(read()) !== JSON.stringify(engine.snapshot)) changed(); }); };
  form.addEventListener('input', onEdit);
  form.addEventListener('change', onEdit);

  let submitting = false;
  let confirmed = false;
  form.addEventListener('submit', (event) => {
    if (confirmed) return;
    event.preventDefault();
    if (submitting) return;
    submitting = true;
    const submitter = (event).submitter as HTMLButtonElement | null;
    const committing = !submitter || submitter.value === 'save';
    void (async () => {
      // With nothing to save, the flush ends in microtasks while this submit event is still dispatching, and the
      // browser silently ignores requestSubmit there. A new task lets the event finish first.
      await new Promise((resolve) => setTimeout(resolve, 0));
      engine.change(read());
      const status = await engine.flush();
      submitting = false;
      if (status !== 'saved' && status !== 'empty') { say('message', `Not submitted: the latest changes are not saved yet. ${engine.state.message || 'Your text is still here.'}`); part('message')?.scrollIntoView({ block: 'nearest' }); return; }
      if (committing && locked) { say('message', 'Working draft saved. The live version is unchanged.'); return; }
      const set = (name: string, value: string) => { const input = field(name); if (input instanceof HTMLInputElement) input.value = value; };
      set('revision', String(engine.state.base ?? ''));
      set('draft_revision', String(engine.state.draft ?? ''));
      set('mutation_id', crypto.randomUUID());
      set('csrf', transport.csrf);
      if (slug && !slugEdited) slug.value = '';
      engine.stop();
      leaving = true; confirmed = true;
      form.requestSubmit(submitter);
    })();
  }, true);

  // Publication is explicit: this runs only from a confirmed dialog, never from autosave, recovery or reconnection.
  bindPublication(form, {
    csrf: () => transport.csrf,
    lock: (locked) => setEditable(!locked),
    notify: (text) => { say('message', text); part('message')?.scrollIntoView({ block: 'nearest' }); },
    async prepare() {
      engine.change(read());
      const status = await engine.flush();
      if (status !== 'saved' && status !== 'empty') return { ok: false, message: `Not published: the latest changes are not saved to the server yet. ${engine.state.message || 'Your text is still here.'}` };
      const { base, draft } = engine.state;
      const snapshot = engine.snapshot;
      return { ok: true, base, draft, title: snapshot.title, body: snapshot.body, hasChanges: draft !== null };
    },
    async finished() {
      engine.stop(); leaving = true;
      // The published content covers this tab's device copy; kept copies stay.
      try { for (const record of await store.list(adminId)) if (record.key === bufferKey(adminId, excerptId)) await store.remove(record.key, record.stamp); } catch { /* A leftover copy is offered again, never lost. */ }
    },
  });

  const removeDraft = async (action: 'discard' | 'delete') => {
    const yes = await confirmDialog(action === 'discard'
      ? { title: 'Discard working changes?', text: 'The excerpt returns to its last saved version.', confirm: 'Discard changes' }
      : { title: 'Move to recycle bin?', text: 'This draft moves to the recycle bin with its content and can be restored.', confirm: 'Move to recycle bin' });
    if (!yes) return;
    setEditable(false);
    const status = await engine.flush();
    const onDevice = action === 'delete' && engine.state.base === null;
    if (!onDevice && status !== 'saved') { setEditable(true); say('message', 'Nothing was removed: the latest changes could not be saved first.'); return; }
    if (!onDevice) {
      const result = await transport.remove(excerptId, adminId, action === 'delete' && committed ? 'recycle' : action, engine.state.draft, engine.state.base);
      if (!result.ok) { setEditable(true); say('message', result.message || 'Nothing was removed. Reload and try again.'); return; }
    }
    engine.stop(); leaving = true;
    // The confirmed action also covers this tab's buffer; kept copies stay.
    try { for (const record of await store.list(adminId)) if (record.key === bufferKey(adminId, excerptId)) await store.remove(record.key, record.stamp); } catch { /* A leftover buffer is offered again, never lost. */ }
    window.location.assign(action === 'discard' ? `/admin/excerpts/${excerptId}/edit` : '/admin/excerpts?status=draft');
  };
  part('discard')?.addEventListener('click', () => { void removeDraft('discard'); });
  part('delete')?.addEventListener('click', () => { void removeDraft('delete'); });

  const current = (): DraftRecord => ({ key: bufferKey(adminId, excerptId), adminId, excerptId, snapshot: engine.snapshot, base: null, draft: null, pending: null, copy: true, stamp: '', savedAt: new Date().toISOString() });
  part('copy')?.addEventListener('click', () => { void copyText(engine.snapshot.body).then((done) => say('message', done ? 'Your text was copied.' : 'Copying is unavailable.')); });
  part('fork')?.addEventListener('click', () => {
    void (async () => {
      await engine.persist();
      const mine = (await store.list(adminId)).find((record) => record.excerptId === excerptId && JSON.stringify(record.snapshot) === JSON.stringify(engine.snapshot));
      engine.stop(); leaving = true;
      await saveAsNewDraft(store, mine ?? current());
    })().catch(() => { leaving = false; say('message', 'Device storage failed. Copy your text instead.'); });
  });
  part('saved-version')?.addEventListener('click', () => {
    void engine.persist().then(() => {
      if (engine.state.storage) { say('message', 'Your text is not stored on this device. Copy it before leaving.'); return; }
      leaving = true; window.location.assign(`/admin/excerpts/${excerptId}/edit`);
    });
  });
  part('resume')?.addEventListener('click', () => { void engine.resume().then((status) => { if (status === 'signin') say('message', 'Sign-in could not be confirmed. Check the connection or sign in, then resume saving.'); }); });
  const reconnect = () => { void engine.reconnect(); };
  window.addEventListener('focus', reconnect);
  window.addEventListener('online', reconnect);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void engine.persist(); else reconnect(); });
  window.addEventListener('pagehide', () => { void engine.persist(); });
  window.addEventListener('pageshow', (event) => { if (event.persisted) window.location.reload(); });
  window.addEventListener('beforeunload', (event) => { if (!leaving && engine.state.unsynced) event.preventDefault(); });
}
