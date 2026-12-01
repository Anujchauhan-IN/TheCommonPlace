/* global CSS, Element, HTMLButtonElement, HTMLDetailsElement, HTMLElement, Node, document */

(() => {
  const enhance = () => {
    for (const menu of document.querySelectorAll('[data-menu]')) {
      if (!(menu instanceof HTMLDetailsElement) || menu.dataset.enhanced === 'true') continue;
      menu.dataset.enhanced = 'true';
      const toggle = menu.querySelector('[data-menu-toggle]');
      const panel = menu.querySelector('[data-menu-panel]');
      const menuId = menu.dataset.menu ?? '';
      const backdrop = document.querySelector(`[data-menu-backdrop="${CSS.escape(menuId)}"]`);

      const sync = () => {
        const open = menu.open;
        toggle?.setAttribute('aria-expanded', String(open));
        toggle?.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
        if (backdrop instanceof HTMLButtonElement) backdrop.hidden = !open;
      };
      const close = (restoreFocus = false) => {
        if (!menu.open) return;
        menu.open = false;
        sync();
        if (restoreFocus && toggle instanceof HTMLElement) toggle.focus();
      };

      menu.addEventListener('toggle', sync);
      panel?.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest('a,[data-menu-close]')) close(false);
      });
      backdrop?.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      });
      backdrop?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      });
      document.addEventListener('click', (event) => {
        if (event.target instanceof Node && !menu.contains(event.target) && event.target !== backdrop) close(false);
      });
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && menu.open) {
          event.preventDefault();
          close(true);
        }
      });
      sync();
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', enhance, { once: true });
  else enhance();
})();
