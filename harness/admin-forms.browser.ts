import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcerptEditor from '../src/components/admin/ExcerptEditor.astro';
import SourceRecordForm from '../src/components/admin/SourceRecordForm.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import { emptyExcerptValues } from '../src/server/excerpt-records';
import { openPage, startHarness, type Harness } from './support';

const ADA = '1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e';
const BRONTE = '7b9e2c10-4d3f-4a6b-8c1e-2f5a6b7c8d9e';
const CICERO = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';
const authors = [{ id: ADA, label: 'Ada' }, { id: BRONTE, label: 'Brontë' }, { id: CICERO, label: 'Cicero' }];
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const inLayout = async (path: string, content: string) => container.renderToString(AdminLayout, {
    props: { title: 'Harness', heading: 'Harness', csrf: 'x' }, slots: { default: content }, partial: false,
    request: new Request(`http://harness${path}`),
  });
  const book = await container.renderToString(SourceRecordForm, { props: { collection: 'books', csrf: 'x', values: { title: 'A book', author_ids: [ADA] }, options: { authors, books: [] } } });
  const excerpt = await container.renderToString(ExcerptEditor, { props: { csrf: 'x', values: { ...emptyExcerptValues(), body: 'Body' }, options: { authors, books: [], editions: [], topics: [] } } });
  harness = await startHarness({ '/admin/books/new': await inLayout('/admin/books/new', book), '/admin/excerpts/new': await inLayout('/admin/excerpts/new', excerpt) });
});
afterAll(async () => { await harness?.close(); });

describe('book form', () => {
  it('shows primary fields first with additional information collapsed and no type selector', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/books/new');
    expect(await page.locator('select[name="work_type"]').count()).toBe(0);
    expect(await page.locator('input[name="original_title"]').isVisible()).toBe(false);
    const top = async (selector: string) => (await page.locator(selector).boundingBox())?.y ?? 0;
    const order = [await top('input[name="title"]'), await top('#book-authors'), await top('input[name="publication_year"]'), await top('textarea[name="description"]'), await top('.admin-additional')];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
    expect(errors).toEqual([]);
    await close();
  });

  it('searches, adds, reorders and removes authors without submitting', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, '/admin/books/new');
    const names = () => page.locator('[data-author-list] [data-author-label]').allTextContents();
    const picker = page.locator('#book-authors [data-source-selector]');
    const choose = async (query: string, name: string) => {
      await picker.locator('summary').tap();
      await picker.locator('[data-selector-search]').fill(query);
      await picker.locator('[data-selector-search]').press('Enter');
      await picker.locator('[data-selector-option]', { hasText: name }).tap();
      await page.locator('[data-author-add]').tap();
      await picker.locator('summary').tap();
      await picker.locator('[data-selector-search]').fill('');
      await picker.locator('summary').tap();
    };
    await picker.locator('summary').tap();
    expect(await picker.locator('[data-selector-option]', { hasText: 'Ada' }).isVisible()).toBe(false);
    await picker.locator('[data-selector-search]').fill('cic');
    expect(await picker.locator('[data-selector-option]', { hasText: 'Brontë' }).isVisible()).toBe(false);
    await picker.locator('[data-selector-search]').fill('');
    await picker.locator('summary').tap();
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
      await submit(() => method === 'tap' ? page.locator('[data-author-create]').tap() : page.locator('input[name="inline_author_name"]').press('Enter'));
      expect(posts).toHaveLength(1);
      expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ author_action: 'create', inline_author_name: 'New Writer', title: 'A book', description: 'Keep me', author_ids: ADA });
      expect(errors).toEqual([]);
      await close();
    });
  }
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
    await picker.locator('summary').tap();
    await picker.locator('[data-selector-search]').fill('Zed');
    await create.locator(':scope > summary').tap();
    await create.locator('input[name="inline_author_name"]').fill('Zed');
    await submit(() => create.locator('button[value="add_author"]').tap());
    expect(posts[0]?.get('action')).toBe('add_author');
    expect(errors).toEqual([]);
    await close();
  });

  it('updates the selector summary from the shared component script', async () => {
    const { page, close } = await openPage(harness, '/admin/excerpts/new');
    const picker = page.locator('[data-source-picker="author"]');
    await picker.locator('summary').tap();
    await picker.locator('[data-selector-option]', { hasText: 'Cicero' }).tap();
    expect(await picker.locator('[data-selector-summary]').textContent()).toBe('Cicero');
    await close();
  });
});
