/* global Element, HTMLElement, HTMLFormElement, HTMLInputElement, document */

(() => {
  const enhance = () => {
    const toggle = document.querySelector('[data-search-toggle]');
    const form = document.querySelector('[data-header-search]');
    if (!(toggle instanceof HTMLElement) || !(form instanceof HTMLFormElement)) return;
    const input = form.querySelector('input[name="q"]');
    const closer = form.querySelector('[data-search-close]');

    // Without this script the icon stays an ordinary link to the search page, where the field is already open.
    toggle.setAttribute('role', 'button');
    toggle.setAttribute('aria-controls', form.id);
    toggle.setAttribute('aria-expanded', String(!form.hidden));
    if (closer instanceof HTMLElement) closer.hidden = false;

    const show = (open, focus) => {
      form.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (!focus) return;
      if (open && input instanceof HTMLInputElement) {
        input.focus();
        input.select();
      } else toggle.focus();
    };

    toggle.addEventListener('click', (event) => {
      event.preventDefault();
      show(form.hidden, true);
    });
    toggle.addEventListener('keydown', (event) => {
      if (event.key !== ' ') return;
      event.preventDefault();
      toggle.click();
    });
    closer?.addEventListener('click', () => show(false, true));
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || form.hidden) return;
      if (!(event.target instanceof Element) || !(form.contains(event.target) || event.target === toggle)) return;
      event.preventDefault();
      show(false, true);
    });
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', enhance, { once: true });
  else enhance();
})();
