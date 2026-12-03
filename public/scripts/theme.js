/* global HTMLButtonElement, document, localStorage, window */

(() => {
  const key = 'commonplace:v1:preferences';
  const root = document.documentElement;

  const readPreferences = () => {
    try {
      return JSON.parse(localStorage.getItem(key) || '{}') || {};
    } catch {
      return {};
    }
  };

  const preferences = readPreferences();
  if (preferences.theme === 'light' || preferences.theme === 'dark') {
    root.dataset.theme = preferences.theme;
  }
  // Applied before first paint; the reading view's control writes the same preference.
  if ([16, 18, 20, 22, 24].includes(preferences.fontSize)) {
    root.dataset.readingSize = String(preferences.fontSize);
  }

  const isDark = () => root.dataset.theme === 'dark' ||
    (!root.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);

  const updateButtons = (buttons) => {
    const dark = isDark();
    buttons.forEach((button) => {
      button.setAttribute('aria-label', dark ? 'Use light theme' : 'Use dark theme');
      button.setAttribute('aria-pressed', String(dark));
    });
  };

  document.addEventListener('DOMContentLoaded', () => {
    const buttons = [...document.querySelectorAll('[data-theme-toggle]')]
      .filter((button) => button instanceof HTMLButtonElement);
    if (buttons.length === 0) return;

    updateButtons(buttons);
    buttons.forEach((button) => button.addEventListener('click', () => {
      const theme = isDark() ? 'light' : 'dark';
      root.dataset.theme = theme;

      try {
        localStorage.setItem(key, JSON.stringify({ ...readPreferences(), theme }));
      } catch {
        // The visual change still applies for the current page when storage is unavailable.
      }

      updateButtons(buttons);
    }));
  });
})();
