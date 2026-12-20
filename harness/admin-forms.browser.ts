import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcerptEditor from '../src/components/admin/ExcerptEditor.astro';
import DirectorySearch from '../src/components/DirectorySearch.astro';
import SourceRecordForm from '../src/components/admin/SourceRecordForm.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import { emptyExcerptValues } from '../src/server/excerpt-records';
import { mobile, openPage, startHarness, type Harness } from './support';

const ADA = '1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e';
const BRONTE = '7b9e2c10-4d3f-4a6b-8c1e-2f5a6b7c8d9e';
const CICERO = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';
const TIME = 'aaaaaaaa-1111-4222-8333-444444444444';
const NATURE = 'bbbbbbbb-1111-4222-8333-444444444444';
const authors = [{ id: ADA, label: 'Ada' }, { id: BRONTE, label: 'Brontë' }, { id: CICERO, label: 'Cicero' }];
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const inLayout = async (path: string, content: string) => container.renderToString(AdminLayout, {
    props: { title: 'Harness', heading: 'Harness', csrf: 'x' }, slots: { default: content }, partial: false,
    request: new Request(`http://harness${path}`),
  });
  const author = await container.renderToString(SourceRecordForm, { props: { collection: 'authors', csrf: 'x', values: { name: 'A Writer', birth_year: '', death_year: '' }, options: { authors: [], books: [] } } });
  const book = await container.renderToString(SourceRecordForm, { props: { collection: 'books', csrf: 'x', values: { title: 'A book', author_ids: [ADA] }, options: { authors, books: [] } } });
  const excerpt = await container.renderToString(ExcerptEditor, { props: { csrf: 'x', values: { ...emptyExcerptValues(), body: 'Body' }, options: { authors, books: [], editions: [], topics: [{ id: TIME, label: 'Time' }, { id: NATURE, label: 'Nature' }] } } });
  // Styles only: no page uses the component at present, so there is no built script to serve with it.
  const search = (await container.renderToString(DirectorySearch, { props: { label: 'Filter authors', value: '', placeholder: 'Author name' } })).replace(/<script[\s\S]*?<\/script>/g, '');
  harness = await startHarness({ '/admin/authors/new': await inLayout('/admin/authors/new', author), '/search': await inLayout('/admin/authors', search), '/admin/books/new': await inLayout('/admin/books/new', book), '/admin/excerpts/new': await inLayout('/admin/excerpts/new', excerpt) });
});
afterAll(async () => { await harness?.close(); });

describe('author form', () => {
  it('previews the lifespan generated from the years, with no label field', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/authors/new');
    expect(await page.locator('input[name="lifespan_label"]').count()).toBe(0);
    await page.locator('[data-record-preview] summary').tap();
    const detail = page.locator('[data-preview-detail]');
    for (const [birth, death, label] of [['1933', '2015', '1933–2015'], ['1933', '', 'Born 1933'], ['', '', '']] as const) {
      await page.locator('input[name="birth_year"]').fill(birth);
      await page.locator('input[name="death_year"]').fill(death);
      expect(await detail.textContent()).toBe(label);
      expect(await detail.isVisible()).toBe(label !== '');
    }
    expect(errors).toEqual([]);
    await close();
  });
});

describe('book form', () => {
  it('shows primary fields first with additional information collapsed and no type selector', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/books/new');
    expect(await page.locator('select[name="work_type"]').count()).toBe(0);
    expect(await page.locator('input[name="original_title"]').isVisible()).toBe(false);
    const top = async (selector: string) => (await page.locator(selector).boundingBox())?.y ?? 0;
    const order = [await top('input[name="title"]'), await top('#book-authors'), await top('input[name="publication_year"]'), await top('textarea[name="description"]'), await top('.admin-additional >> nth=0')];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // The manual slug waits under Advanced, and an address the browser rejects reveals it.
    expect(await page.locator('input[name="slug"]').isVisible()).toBe(false);
    await page.locator('input[name="slug"]').evaluate((input: HTMLInputElement) => { input.value = 'Not Valid'; input.checkValidity(); });
    expect(await page.locator('input[name="slug"]').isVisible()).toBe(true);
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
    expect(errors).toEqual([]);
    await close();
  });

  it('searches, adds, reorders and removes authors without submitting', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/books/new');
    const names = () => page.locator('[data-author-list] [data-author-label]').allTextContents();
    const picker = page.locator('#book-authors [data-source-selector]');
    const search = page.locator('#book-authors [data-selector-search]');
    const choose = async (query: string, name: string) => {
      await search.tap();
      await search.fill(query);
      await picker.locator('[data-selector-option]', { hasText: name }).tap();
      expect(await picker.getAttribute('open')).toBeNull();
      await page.locator('[data-author-add]').tap();
    };
    await search.tap();
    expect(await picker.locator('[data-selector-option]', { hasText: 'Ada' }).isVisible()).toBe(false);
    await search.fill('cic');
    expect(await picker.locator('[data-selector-option]', { hasText: 'Brontë' }).isVisible()).toBe(false);
    await search.press('Escape');
    await page.locator('[data-author-add]').tap();
    expect(await page.locator('[data-author-feedback]').textContent()).toContain('Select an author');
    await choose('cic', 'Cicero');
    await choose('bro', 'Brontë');
    expect(await names()).toEqual(['Ada', 'Cicero', 'Brontë']);
    await page.locator('[data-author-list] li:nth-child(3) [data-move="up"]').tap();
    await page.locator('[data-author-list] li:nth-child(1) [data-remove]').tap();
    expect(await names()).toEqual(['Brontë', 'Cicero']);
    expect(posts).toEqual([]);
    await submit(() => page.locator('.admin-sticky-actions button[type="submit"]').tap());
    expect(posts[0]?.getAll('author_ids')).toEqual([BRONTE, CICERO]);
    expect(posts[0]?.has('author_action')).toBe(false);
    expect(errors).toEqual([]);
    await close();
  });

  for (const method of ['tap', 'Enter'] as const) {
    it(`submits inline author creation with all book data by ${method}`, async () => {
      const { page, errors, posts, submit, close } = await openPage(harness, '/admin/books/new');
      await page.locator('textarea[name="description"]').fill('Keep me');
      await page.locator('[data-inline-author] > summary').tap();
      await page.locator('input[name="inline_author_name"]').fill('New Writer');
      expect(await page.locator('input[name="inline_author_lifespan_label"]').count()).toBe(0);
      await page.locator('[data-inline-author] details summary').tap();
      await page.locator('input[name="inline_author_birth_year"]').fill('1933');
      await page.locator('input[name="inline_author_death_year"]').fill('2015');
      await submit(() => method === 'tap' ? page.locator('[data-author-create]').tap() : page.locator('input[name="inline_author_name"]').press('Enter'));
      expect(posts).toHaveLength(1);
      expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ author_action: 'create', inline_author_name: 'New Writer', inline_author_birth_year: '1933', inline_author_death_year: '2015', title: 'A book', description: 'Keep me', author_ids: ADA });
      expect(errors).toEqual([]);
      await close();
    });
  }
});

describe('shared focus styling', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    it(`gives form controls one inset border without resizing them in ${colorScheme}`, async () => {
      for (const [path, selectors] of [['/admin/excerpts/new', ['input[name="title"]', 'textarea[name="body"]', 'select[name="classification"]', '[data-source-picker="author"] [data-selector-search]']], ['/search', ['#directory-query']]] as const) {
        const { page, close } = await openPage(harness, path, { ...mobile, colorScheme });
        for (const selector of selectors) {
          const control = page.locator(selector);
          // Document-relative geometry, unaffected by focus scrolling an off-screen control into view.
          const geometry = () => control.evaluate((element) => { const box = element.getBoundingClientRect(); return [box.x, box.y + window.scrollY, box.width, box.height]; });
          const before = await geometry();
          await page.keyboard.press('Shift');
          await control.focus();
          expect(await control.evaluate((element) => { const style = getComputedStyle(element); return [style.outlineStyle, style.outlineWidth, style.outlineOffset]; }), selector).toEqual(['solid', '2px', '-2px']);
          // Document-relative positions add a fractional scroll offset, so engines differ in the last binary digits.
          const after = await geometry();
          before.forEach((value, index) => expect(after[index], selector).toBeCloseTo(value, 2));
        }
        await close();
      }
    });
  }

  it('keeps the offset ring on buttons and links', async () => {
    const { page, close } = await openPage(harness, '/admin/excerpts/new', { viewport: { width: 1280, height: 900 } });
    for (let index = 0; index < 2; index += 1) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate('[getComputedStyle(document.activeElement).outlineWidth, getComputedStyle(document.activeElement).outlineOffset]')).toEqual(['3px', '3px']);
    }
    await close();
  });
});

describe('excerpt editor', () => {
  it('defaults classification to Not specified and sends the chosen value', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/excerpts/new');
    const classification = page.locator('select[name="classification"]');
    expect(await classification.inputValue()).toBe('');
    await classification.selectOption('speech');
    await submit(() => page.locator('.excerpt-editor__toolbar button[value="save"]').tap());
    expect(posts[0]?.get('classification')).toBe('speech');
    expect(posts[0]?.get('action')).toBe('save');
    expect(errors).toEqual([]);
    await close();
  });

  it('keeps the inline creation action when submit buttons are disabled', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/excerpts/new');
    const create = page.locator('[data-inline-create="author"]');
    const picker = page.locator('[data-source-picker="author"]');
    await picker.locator('[data-selector-search]').fill('Zed');
    await picker.locator('[data-selector-create]').tap();
    await create.locator('input[name="inline_author_name"]').fill('Zed');
    await submit(() => create.locator('button[value="add_author"]').tap());
    expect(posts[0]?.get('action')).toBe('add_author');
    expect(errors).toEqual([]);
    await close();
  });

  it('is one collapsed control per source and keeps only one panel open', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/excerpts/new');
    const picker = (kind: string) => page.locator(`[data-source-picker="${kind}"]`);
    const isOpen = async (kind: string) => (await picker(kind).locator('details').getAttribute('open')) !== null;
    const search = (kind: string) => picker(kind).locator('[data-selector-search]');
    // Edition selection sits in the collapsed optional section.
    expect(await picker('edition').isVisible()).toBe(false);
    await page.locator('[data-reference] > summary').tap();
    for (const kind of ['author', 'book', 'edition', 'topic']) {
      expect(await isOpen(kind)).toBe(false);
      expect(await picker(kind).locator('summary').isVisible()).toBe(false);
      expect(await picker(kind).locator('input[type="search"]:visible').count()).toBe(1);
    }
    expect(await search('book').getAttribute('aria-label')).toBe('Search book');
    await search('author').tap();
    expect(await picker('author').getByText('Clear selection').isVisible()).toBe(false);
    // An open list overlays the fields below it, so the first one is closed before the next is used.
    await page.locator('.excerpt-body-field').tap();
    await search('topic').tap();
    expect([await isOpen('author'), await isOpen('topic')]).toEqual([false, true]);
    await page.locator('.excerpt-body-field').tap();
    expect(await isOpen('topic')).toBe(false);
    await search('author').tap();
    await search('author').press('Escape');
    expect(await isOpen('author')).toBe(false);
    expect(errors).toEqual([]);
    await close();
  });

  it('selects, shows and clears a single record by touch', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/excerpts/new');
    const picker = page.locator('[data-source-picker="author"]');
    const search = picker.locator('[data-selector-search]');
    const clear = picker.locator('[data-selector-clear]');
    expect(await clear.isVisible()).toBe(false);
    await search.tap();
    expect((await picker.locator('input[type="radio"]').nth(1).boundingBox())?.width).toBeLessThanOrEqual(1);
    await picker.locator('[data-selector-option]', { hasText: 'Cicero' }).tap();
    expect(await search.inputValue()).toBe('Cicero');
    expect(await picker.locator('details').getAttribute('open')).toBeNull();
    await clear.tap();
    expect(await search.inputValue()).toBe('');
    expect(await clear.isVisible()).toBe(false);
    await submit(() => page.locator('.excerpt-editor__toolbar button[value="save"]').tap());
    expect(posts[0]?.get('author_id')).toBe('');
    expect(errors).toEqual([]);
    await close();
  });

  it('supports keyboard selection without selecting while arrowing, and multi-selects topics', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/excerpts/new', { viewport: { width: 1280, height: 900 } });
    const author = page.locator('[data-source-picker="author"]');
    const search = author.locator('[data-selector-search]');
    await search.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    expect(await author.locator('input:checked').getAttribute('value')).toBe('');
    await page.keyboard.press('Enter');
    expect(await search.inputValue()).toBe('Brontë');
    expect(await author.locator('details').getAttribute('open')).toBeNull();
    const topics = page.locator('[data-source-picker="topic"]');
    await topics.locator('[data-selector-search]').click();
    await topics.locator('[data-selector-option]', { hasText: 'Time' }).click();
    await topics.locator('[data-selector-option]', { hasText: 'Nature' }).click();
    expect(await topics.locator('details').getAttribute('open')).not.toBeNull();
    await page.keyboard.press('Escape');
    await topics.locator('[data-remove-source]').first().click();
    expect(posts).toEqual([]);
    await submit(() => page.locator('.excerpt-editor__toolbar button[value="save"]').click());
    expect(posts[0]?.get('author_id')).toBe(BRONTE);
    expect(posts[0]?.getAll('topic_ids')).toEqual([NATURE]);
    expect(errors).toEqual([]);
    await close();
  });

  it('opens as an overlay without moving fields, the page or focus', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/excerpts/new');
    const picker = page.locator('[data-source-picker="author"]');
    const search = picker.locator('[data-selector-search]');
    const state = async () => ({ next: (await page.locator('[data-source-picker="book"]').boundingBox())?.y, scroll: await page.evaluate('scrollY') });
    await search.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    expect(await picker.locator('.source-control__chevron').isVisible()).toBe(true);
    const before = await state();
    await search.tap();
    expect(await state()).toEqual(before);
    await picker.locator('[data-selector-option]', { hasText: 'Cicero' }).tap();
    expect(await page.evaluate('document.activeElement.tagName')).toBe('BODY');
    expect(await state()).toEqual(before);
    await picker.locator('[data-selector-clear]').tap();
    expect(await state()).toEqual(before);
    expect(errors).toEqual([]);
    await close();
  });

  for (const kind of ['author', 'book', 'edition', 'topic']) {
    it(`separates typing from browsing on the ${kind} selector`, async () => {
      const { page, errors, posts, close } = await openPage(harness, '/admin/excerpts/new');
      const picker = page.locator(`[data-source-picker="${kind}"]`);
      const search = picker.locator('[data-selector-search]');
      const toggle = picker.locator('[data-selector-toggle]');
      const isOpen = async () => (await picker.locator('details').getAttribute('open')) !== null;
      if (kind === 'edition') await page.locator('[data-reference] > summary').tap();
      const focused = () => search.evaluate((element) => element === document.activeElement);
      expect(await search.getAttribute('placeholder')).toBe(`Search ${kind === 'topic' ? 'topics' : kind}`);
      // The full 44px target is required. The laid-out CSS height is checked, because a rectangle taken at a fractional position can
      // differ in the last digits between engines; the rectangle stays in the message so a real shortfall can be seen.
      const target = await toggle.evaluate((element) => { const box = element.getBoundingClientRect(); return { width: box.width, height: box.height, laidOut: parseFloat(getComputedStyle(element).height) }; });
      expect([target.width, target.laidOut >= 44], JSON.stringify(target)).toEqual([44, true]);
      await toggle.tap();
      expect([await isOpen(), await focused(), await toggle.getAttribute('aria-expanded')]).toEqual([true, false, 'true']);
      await toggle.tap();
      expect([await isOpen(), await focused()]).toEqual([false, false]);
      await search.tap();
      expect([await isOpen(), await focused(), await search.getAttribute('inputmode')]).toEqual([true, true, null]);
      expect(await search.getAttribute('placeholder')).not.toContain('Tap again');
      await search.tap();
      expect([await isOpen(), await focused()]).toEqual([true, true]);
      await toggle.tap();
      expect([await isOpen(), await focused()]).toEqual([false, false]);
      await toggle.tap();
      await page.locator('.excerpt-body-meta').evaluate((element) => (element as HTMLElement).click());
      expect(await isOpen()).toBe(false);
      await toggle.focus();
      await page.keyboard.press('Enter');
      expect(await isOpen()).toBe(true);
      await page.keyboard.press('Escape');
      expect(await isOpen()).toBe(false);
      expect(posts).toEqual([]);
      expect(errors).toEqual([]);
      await close();
    });
  }

  it('clears a selection without opening the panel or focusing the input', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/excerpts/new');
    const picker = page.locator('[data-source-picker="author"]');
    await picker.locator('[data-selector-toggle]').tap();
    await picker.locator('[data-selector-option]', { hasText: 'Cicero' }).tap();
    await picker.locator('[data-selector-clear]').tap();
    expect(await picker.locator('details').getAttribute('open')).toBeNull();
    expect(await picker.locator('input[type="search"]').evaluate((element) => element === document.activeElement)).toBe(false);
    expect(await picker.locator('[data-selector-search]').inputValue()).toBe('');
    expect(errors).toEqual([]);
    await close();
  });

  for (const [edge, block, height] of [['bottom', 'end', 740], ['top', 'start', 740], ['keyboard-sized viewport', 'end', 340]] as const) {
    it(`keeps the results inside the viewport at the ${edge}`, async () => {
      const { page, close } = await openPage(harness, '/admin/excerpts/new', { ...mobile, viewport: { width: 360, height } });
      const picker = page.locator('[data-source-picker="author"]');
      const search = picker.locator('[data-selector-search]');
      await search.evaluate((element, position) => { element.scrollIntoView({ block: position }); if (position === 'start') window.scrollBy(0, -80); }, block);
      await search.tap();
      const panel = await picker.locator('.source-selector__panel').boundingBox();
      const control = await search.boundingBox();
      if (!panel || !control) throw new Error('missing geometry');
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.y + panel.height).toBeLessThanOrEqual(height);
      expect(panel.height).toBeLessThanOrEqual(240);
      expect(panel.y < control.y).toBe(block === 'end');
      await close();
    });
  }

  it('fades only when motion is allowed', async () => {
    for (const [reducedMotion, expected] of [['no-preference', '0.14s'], ['reduce', '0s']] as const) {
      const { page, close } = await openPage(harness, '/admin/excerpts/new', { ...mobile, reducedMotion });
      const picker = page.locator('[data-source-picker="author"]');
      await picker.locator('[data-selector-search]').tap();
      expect(await picker.locator('.source-selector__panel').evaluate((element) => getComputedStyle(element).animationDuration)).toBe(expected);
      await close();
    }
  });

  it('keeps native selection usable without JavaScript', async () => {
    const { page, posts, submit, close } = await openPage(harness, '/admin/excerpts/new', { ...mobile, javaScriptEnabled: false });
    const picker = page.locator('[data-source-picker="author"]');
    expect(await picker.locator('[data-selector-search]').isVisible()).toBe(false);
    await picker.locator('summary').tap();
    await picker.locator('[data-selector-option]', { hasText: 'Cicero' }).tap();
    await submit(() => page.locator('.excerpt-editor__toolbar button[value="save"]').tap());
    expect(posts[0]?.get('author_id')).toBe(CICERO);
    await close();
  });
});
