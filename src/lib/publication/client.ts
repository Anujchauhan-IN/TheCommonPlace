import { confirmDialog } from '../confirm-dialog';
import { ACTION_LABELS, ADMIN_TIME_LABEL, contentActions, formatIst, isoToIstInput, istInputToIso, timedActions, type PublicationAction } from './state';

/** What the editor (or a listing row) says will be applied. `base` and `draft` are the versions the confirmation is bound to. */
export interface Prepared { ok: true; base: number | null; draft: number | null; title: string; body: string; hasChanges: boolean }
export interface PublicationHost {
  /** Saves everything pending and returns the confirmed versions; never publishes. */
  prepare(): Promise<Prepared | { ok: false; message: string }>;
  lock(locked: boolean): void;
  csrf(): string;
  notify(message: string): void;
  /** Called once a change has succeeded: stops autosave and clears the device copy that the change covered. */
  finished(): Promise<void>;
}

interface Reply { ok?: boolean; error?: string; message?: string; state?: string; publish_at?: string | null; public_path?: string | null }
const COPY: Record<PublicationAction, { title: string; confirm: string; text: string }> = {
  publish_now: { title: 'Publish now', confirm: 'Publish now', text: 'The excerpt appears on the public site immediately.' },
  schedule: { title: 'Schedule publication', confirm: 'Schedule', text: 'The excerpt stays private and is published automatically at the chosen time.' },
  update_scheduled: { title: 'Update scheduled content', confirm: 'Update content', text: 'Your latest changes replace the scheduled content. The scheduled time does not change.' },
  publish_changes: { title: 'Publish changes', confirm: 'Publish changes', text: 'Your latest changes replace the live text. The original publication date is kept.' },
  unpublish: { title: 'Unpublish', confirm: 'Unpublish', text: 'The excerpt is removed from the public site. Nothing is deleted, and your working changes stay private.' },
  return_to_draft: { title: 'Return to draft', confirm: 'Return to draft', text: 'The excerpt becomes a private draft again. Your working changes are kept.' },
  reschedule: { title: 'Reschedule', confirm: 'Reschedule', text: 'Only the scheduled time changes. Working changes are not applied.' },
};
const DONE: Record<PublicationAction, string> = {
  publish_now: 'Published.', schedule: 'Scheduled.', update_scheduled: 'Scheduled content updated.', publish_changes: 'Changes published.',
  unpublish: 'Unpublished.', return_to_draft: 'Returned to draft.', reschedule: 'Rescheduled.',
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string> = {}, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  if (text) node.textContent = text;
  return node;
}

/** Appends with appendChild: the Workers DOM typings shadow Element.append in this project. */
const add = (parent: Node, ...children: Node[]) => { for (const child of children) parent.appendChild(child); };

const excerpt = (body: string) => { const flat = body.replace(/\s+/g, ' ').trim(); const chars = Array.from(flat); return chars.length > 240 ? `${chars.slice(0, 240).join('')}…` : flat; };

/** Opens the confirmation dialog and resolves when it closes. */
async function confirmAndSend(container: HTMLElement, first: PublicationAction, prepared: Prepared, host: PublicationHost | null): Promise<void> {
  const { excerptId = '', adminId = '', state = 'draft', publishAt = '' } = container.dataset;
  let action = first;
  const canChoose = (first === 'publish_now' || first === 'schedule') && (state === 'draft' || state === 'unpublished');
  const dialog = element('dialog', { class: 'publication-dialog', 'aria-labelledby': 'publication-title' });
  const form = element('form', { method: 'dialog' });
  const heading = element('h2', { id: 'publication-title' });
  const intro = element('p');
  const sample = element('div', { class: 'publication-dialog__sample' });
  add(sample, element('strong', {}, prepared.title.trim() || 'Untitled excerpt'), element('p', {}, excerpt(prepared.body)));
  const scope = element('p', { class: 'publication-dialog__scope' });
  const choices = element('fieldset', { class: 'publication-dialog__choices' });
  const timeLabel = element('label', { class: 'publication-dialog__time' });
  const time = element('input', { type: 'datetime-local', name: 'publish_at', required: '' });
  const help = element('small', {}, `${ADMIN_TIME_LABEL}. Choose a time in the future.`);
  const message = element('p', { class: 'publication-dialog__message', role: 'alert' });
  const actions = element('div', { class: 'publication-dialog__actions' });
  const cancel = element('button', { type: 'button', class: 'publication-dialog__secondary' }, 'Cancel');
  const confirm = element('button', { type: 'submit', class: 'admin-primary-action' });
  add(actions, cancel, confirm);
  add(timeLabel, element('span', {}, 'Publish at'), time, help);

  const earliest = new Date(Date.now() + 60_000).toISOString();
  time.min = isoToIstInput(earliest);
  const suggestion = publishAt && Date.parse(publishAt) > Date.now() ? isoToIstInput(publishAt) : `${isoToIstInput(new Date(Date.now() + 86_400_000).toISOString()).slice(0, 10)}T09:00`;
  time.value = suggestion;

  const rowHint = host ? '' : ' Text kept only on this device is not included.';
  const render = () => {
    const copy = COPY[action];
    const content = contentActions.includes(action);
    heading.textContent = copy.title;
    intro.textContent = copy.text;
    confirm.textContent = copy.confirm;
    timeLabel.hidden = !timedActions.includes(action);
    time.required = !timeLabel.hidden;
    scope.textContent = content ? (prepared.hasChanges ? `This applies your latest saved working copy.${rowHint}` : 'This publishes the saved version. There are no unpublished changes.') : '';
    scope.hidden = !scope.textContent;
  };
  if (canChoose) {
    add(choices, element('legend', {}, 'When'));
    for (const [value, label] of [['publish_now', 'Publish now'], ['schedule', 'Schedule for later']] as const) {
      const row = element('label', { class: 'publication-dialog__choice' });
      const radio = element('input', { type: 'radio', name: 'when', value });
      radio.checked = value === action;
      radio.addEventListener('change', () => { action = value; render(); });
      add(row, radio, element('span', {}, label));
      add(choices, row);
    }
  }
  add(form, heading, intro, sample, scope);
  if (canChoose) add(form, choices);
  add(form, timeLabel, message, actions);
  add(dialog, form);
  render();

  let operation: { id: string; key: string } | null = null;
  let succeeded = false;
  let sending = false;
  let target = '';
  const say = (text: string) => { message.textContent = text; };
  const finish = () => { if (dialog.open) dialog.close(); };
  const leave = () => { window.location.assign(target || window.location.href); };

  async function send(): Promise<void> {
    let publishAtIso: string | null = null;
    if (timedActions.includes(action)) {
      publishAtIso = istInputToIso(time.value);
      if (!publishAtIso) { say('Enter a valid date and time.'); time.focus(); return; }
      if (Date.parse(publishAtIso) <= Date.now()) { say('Choose a time in the future.'); time.focus(); return; }
    }
    const payload = { action, admin_id: adminId, expected_state: state, base: prepared.base, draft: prepared.draft, publish_at: publishAtIso };
    const key = JSON.stringify(payload);
    // The same confirmed request keeps its identifier, so a retry after a lost response cannot apply twice.
    if (!operation || operation.key !== key) operation = { id: crypto.randomUUID(), key };
    const post = (token: string) => fetch(`/api/admin/excerpts/${excerptId}/publication`, {
      method: 'POST', credentials: 'same-origin', redirect: 'manual', headers: { 'content-type': 'application/json', 'x-csrf-token': token },
      body: JSON.stringify({ ...payload, operation_id: operation?.id }), signal: AbortSignal.timeout(25_000),
    });
    let token = host ? host.csrf() : container.dataset.csrf ?? '';
    let response: Response;
    try {
      response = await post(token);
      if (response.status === 403) {
        // The page's token may have expired; one refresh, then the same request again.
        const fresh = await fetch('/api/admin/session', { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' }).then((r): Promise<{ csrf?: unknown } | null> => r.ok ? r.json() : Promise.resolve(null)).catch(() => null);
        if (typeof fresh?.csrf === 'string') { token = fresh.csrf; container.dataset.csrf = token; response = await post(token); }
      }
    } catch { say('No connection. Nothing was confirmed. Confirm again when you are back online; repeating it is safe.'); return; }
    const reply = await response.json().catch(() => null) as Reply | null;
    if (response.ok && reply?.ok) {
      succeeded = true;
      await host?.finished();
      showDone(reply);
      return;
    }
    if (response.status === 401 || (response.status === 403 && reply?.error !== 'different-admin')) { say('Your sign-in is no longer valid. Sign in again, then confirm again. Nothing was changed.'); return; }
    if (reply?.error === 'different-admin') { say('A different administrator is signed in. Nothing was changed.'); return; }
    say(reply?.message ?? 'The change could not be completed. Nothing was changed.');
    if (response.status === 409) {
      confirm.textContent = 'Reload';
      confirm.dataset.reload = 'yes';
    }
  }

  function showDone(reply: Reply): void {
    heading.textContent = DONE[action];
    const where = reply.state === 'scheduled' && reply.publish_at ? `Scheduled for ${formatIst(reply.publish_at)}.` : reply.state === 'published' ? 'It is live on the public site.' : '';
    intro.textContent = where || COPY[action].text;
    for (const part of [scope, choices, timeLabel, message]) part.hidden = true;
    sample.hidden = true;
    actions.replaceChildren();
    if (reply.public_path) add(actions, element('a', { href: reply.public_path, target: '_blank', rel: 'noopener', class: 'publication-dialog__link' }, 'View public page'));
    const done = element('button', { type: 'button', class: 'admin-primary-action' }, 'Done');
    done.addEventListener('click', finish);
    add(actions, done);
    done.focus();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (sending || succeeded) return;
    if (confirm.dataset.reload === 'yes') { target = window.location.href; succeeded = true; finish(); return; }
    sending = true; confirm.disabled = true; cancel.disabled = true; say('');
    void send().finally(() => { sending = false; if (!succeeded) { confirm.disabled = false; cancel.disabled = false; } });
  });
  cancel.addEventListener('click', finish);
  dialog.addEventListener('cancel', (event) => { if (sending) event.preventDefault(); });

  target = host ? `/admin/excerpts/${excerptId}/edit` : window.location.href;
  add(document.body, dialog);
  await new Promise<void>((resolve) => {
    dialog.addEventListener('close', () => { dialog.remove(); resolve(); });
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    confirm.focus();
  });
  if (succeeded) leave();
}

/** Closes the action menu on an outside press, Escape or a second toggle (native); Escape returns focus to the toggle. */
function bindMenus(root: HTMLElement | Document): void {
  const menus = () => [...root.querySelectorAll<HTMLDetailsElement>('details.publication-menu')];
  document.addEventListener('pointerdown', (event) => { for (const menu of menus()) if (menu.open && !menu.contains(event.target as Node)) menu.open = false; });
  document.addEventListener('focusin', (event) => { for (const menu of menus()) if (menu.open && !menu.contains(event.target as Node)) menu.open = false; });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const menu of menus()) if (menu.open) { menu.open = false; menu.querySelector<HTMLElement>('summary')?.focus(); event.stopPropagation(); }
  }, true);
}

/** Wires every publication button under `root`. Without a host (listings) the versions come from the page itself. */
export function bindPublication(root: HTMLElement | Document, host: PublicationHost | null): void {
  let busy = false;
  bindMenus(root);
  root.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-publication-action]');
    const container = button?.closest<HTMLElement>('[data-publication]');
    if (!button || !container || !root.contains(container) || busy) return;
    const action = button.dataset.publicationAction as PublicationAction;
    busy = true;
    const notify = host ? (text: string) => host.notify(text) : (text: string) => { void confirmDialog({ title: 'Not published', text, confirm: 'Close', notice: true }); };
    const menu = button.closest('details');
    const returnTo = menu?.querySelector<HTMLElement>('summary') ?? button;
    menu?.removeAttribute('open');
    host?.lock(true);
    void (async () => {
      try {
        const number = (value: string | undefined) => value ? Number(value) : null;
        const prepared = host ? await host.prepare() : { ok: true as const, base: number(container.dataset.base), draft: number(container.dataset.draft), title: container.dataset.title ?? '', body: container.dataset.summary ?? '', hasChanges: Boolean(container.dataset.draft) };
        if (!prepared.ok) { notify(prepared.message); return; }
        if (prepared.base === null) { notify('Nothing is saved on the server yet. Write the passage first, then publish.'); return; }
        if ((action === 'update_scheduled' || action === 'publish_changes') && !prepared.hasChanges) { notify(`There are no unpublished changes. ${ACTION_LABELS[action]} is not needed.`); return; }
        await confirmAndSend(container, action, prepared, host);
      } finally {
        host?.lock(false);
        busy = false;
        returnTo.focus({ preventScroll: true });
      }
    })();
  });
}
