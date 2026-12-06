/** Behaviour of the three-line previews drawn by PreviewText.astro. Importing it once covers the whole page. */
const SELECTOR = '.preview-text';
const toggleOf = (text: Element) => text.querySelector<HTMLButtonElement>('.preview-text__toggle');
const isOpen = (text: Element) => text.hasAttribute('data-expanded');

// "See more" is offered only where three lines cannot hold the passage.
const offer = (text: Element) => {
  const toggle = toggleOf(text);
  if (!toggle || isOpen(text)) return;
  const focused = document.activeElement === toggle;
  text.removeAttribute('data-truncated');
  toggle.hidden = true;
  // Tight line heights let letters overhang by a few pixels, so only half a line or more counts as hidden text.
  if (text.scrollHeight - text.clientHeight < parseFloat(getComputedStyle(text).fontSize) / 2) return;
  text.setAttribute('data-truncated', '');
  toggle.hidden = false;
  if (focused) toggle.focus({ preventScroll: true });
};

// Measured when first laid out, and again when the width or text size changes the line breaks.
const measured = new WeakMap<Element, string>();
const sizes = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    const key = `${Math.round(contentRect.width)}/${getComputedStyle(target).fontSize}`;
    if (measured.get(target) === key) continue;
    measured.set(target, key);
    offer(target);
  }
});
const watch = (root: Document | Element) => {
  for (const text of root.querySelectorAll(SELECTOR)) sizes.observe(text);
};
watch(document);
// A late web font can change where the lines break without changing the size of the box.
void document.fonts.ready.then(() => document.querySelectorAll(SELECTOR).forEach(offer));
// Cards added to the page later, by "Load more" or the saved list.
document.addEventListener('passages:added', (event) => { if (event.target instanceof Element) watch(event.target); });

document.addEventListener('click', (event) => {
  const toggle = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.preview-text__toggle') : null;
  const text = toggle?.closest(SELECTOR);
  const label = toggle?.querySelector('[data-label]');
  if (!toggle || !text || !label) return;
  const open = !isOpen(text);
  text.toggleAttribute('data-expanded', open);
  toggle.setAttribute('aria-expanded', String(open));
  label.textContent = open ? 'See less' : 'See more';
  if (open) {
    text.removeAttribute('data-truncated');
    // Open, the control follows the last word.
    (text.querySelector('p:last-child') ?? text).appendChild(toggle);
  } else {
    text.insertBefore(toggle, text.firstChild);
    offer(text);
  }
  toggle.focus({ preventScroll: true });
  // Closing a long passage must not leave the reader further down the page than the card.
  const card = text.closest('[data-passage-card]');
  if (!open && card && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start', behavior: 'instant' });
});
