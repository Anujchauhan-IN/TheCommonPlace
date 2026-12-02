/** The application's centred confirmation modal, styled like the publication dialog. Escape and Cancel decline. */
export interface ConfirmOptions {
  title: string;
  text: string;
  confirm: string;
  /** The word that must be typed before the confirm button works. */
  typed?: string;
  /** A message with nothing to decide: only the confirm button is shown. */
  notice?: boolean;
}

let sequence = 0;

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (document.querySelector('dialog.confirm-dialog[open]')) return Promise.resolve(false);
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const id = `confirm-dialog-${++sequence}`;
  const make = <K extends keyof HTMLElementTagNameMap>(parent: Node, tag: K, props: Record<string, string> = {}, text = ''): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
    if (text) node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  const dialog = make(document.body, 'dialog', { class: 'publication-dialog confirm-dialog', 'aria-labelledby': `${id}-title`, 'aria-describedby': `${id}-text` });
  const form = make(dialog, 'form');
  make(form, 'h2', { id: `${id}-title` }, options.title);
  make(form, 'p', { id: `${id}-text` }, options.text);
  let input: HTMLInputElement | null = null;
  if (options.typed) {
    const label = make(form, 'label', { class: 'publication-dialog__time' });
    make(label, 'span', {}, `Type ${options.typed} to confirm`);
    input = make(label, 'input', { name: 'typed', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
  }
  const actions = make(form, 'div', { class: 'publication-dialog__actions' });
  const cancel = options.notice ? null : make(actions, 'button', { type: 'button', class: 'publication-dialog__secondary', 'data-cancel': '' }, 'Cancel');
  const confirm = make(actions, 'button', { type: 'submit', class: 'admin-primary-action', 'data-confirm': '' }, options.confirm);
  const matches = () => !input || input.value === options.typed;
  input?.addEventListener('input', () => { confirm.disabled = !matches(); });
  confirm.disabled = !matches();
  return new Promise<boolean>((resolve) => {
    let accepted = false;
    form.addEventListener('submit', (event) => { event.preventDefault(); if (matches()) { accepted = true; dialog.close(); } });
    cancel?.addEventListener('click', () => { dialog.close(); });
    dialog.addEventListener('close', () => { dialog.remove(); if (opener?.isConnected) opener.focus({ preventScroll: true }); resolve(accepted); });
    dialog.showModal();
    // The safe choice is focused first, so a stray Enter changes nothing.
    (input ?? cancel ?? confirm).focus();
  });
}

/** Holds a form back until its modal is accepted. `accept` may fill hidden fields; false stops the submission. */
export function confirmSubmit(form: HTMLFormElement, options: () => ConfirmOptions, accept?: () => void): void {
  const buttons = () => [...form.querySelectorAll<HTMLButtonElement>('button[type="submit"]')];
  let sent = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (sent) return;
    void confirmDialog(options()).then((yes) => {
      if (!yes || sent) return;
      sent = true;
      accept?.();
      for (const button of buttons()) button.disabled = true;
      form.submit();
    });
  });
  // A page returned from history is usable again.
  window.addEventListener('pageshow', (event) => { if (event.persisted) { sent = false; for (const button of buttons()) button.disabled = false; } });
}
