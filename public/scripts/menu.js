/* global HTMLDetailsElement, HTMLElement, Node, document */

(() => {
  document.addEventListener('DOMContentLoaded', () => {
    const menu = document.querySelector('[data-site-menu]');
    const toggle = document.querySelector('[data-menu-toggle]');
    const panel = document.querySelector('[data-menu-panel]');

    if (
      !(menu instanceof HTMLDetailsElement) ||
      !(toggle instanceof HTMLElement) ||
      !(panel instanceof HTMLElement)
    ) return;

    const updateState = () => {
      toggle.setAttribute('aria-expanded', String(menu.open));
      toggle.setAttribute('aria-label', menu.open ? 'Close menu' : 'Open menu');
    };

    const closeMenu = ({ restoreFocus = false } = {}) => {
      if (!menu.open) return;
      menu.open = false;
      if (restoreFocus) toggle.focus();
    };

    menu.addEventListener('toggle', updateState);

    document.addEventListener('click', (event) => {
      if (event.target instanceof Node && !menu.contains(event.target)) closeMenu();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeMenu({ restoreFocus: true });
    });

    panel.addEventListener('click', (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('a')) closeMenu();
    });

    updateState();
  });
})();
