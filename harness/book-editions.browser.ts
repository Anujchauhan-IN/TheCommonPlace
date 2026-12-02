import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import BookEditions from '../src/components/admin/BookEditions.astro';
import SourceRecordForm from '../src/components/admin/SourceRecordForm.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import { emptySourceValues } from '../src/server/source-records';
import { openPage, startHarness, type Harness } from './support';

const BOOK = '30000000-0000-4000-8000-000000000001';
const EDITION = '30000000-0000-4000-8000-000000000002';
const PATH = '/admin/books/edit';
const locals = { showAdministration: true, administratorId: BOOK } as App.Locals;
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const edition = (id: string, label: string, excerpts: number, deletedAt: string | null = null) => ({ id, revision: 4, deletedAt, label, detail: 'A translator · ' + 'long'.repeat(30), excerpts, values: { ...emptySourceValues('editions'), title: label } });
  const form = await container.renderToString(SourceRecordForm, { locals, props: { collection: 'books', values: { ...emptySourceValues('books'), title: 'A book' }, csrf: 'token', revision: 1, recordId: BOOK, options: { authors: [], books: [] } } });
  const section = await container.renderToString(BookEditions, { locals, props: { csrf: 'token', editions: [edition(EDITION, 'Free edition', 0), edition(BOOK, 'Used edition', 2), edition(PATH, 'Old edition', 0, '2026-12-01T00:00:00Z')] } });
  harness = await startHarness({ [PATH]: await container.renderToString(AdminLayout, { props: { title: 'Harness', heading: 'A book', csrf: 'x' }, slots: { default: form + section }, partial: false, locals, request: new Request('http://harness/admin/books/x/edit') }) });
});
afterAll(async () => { await harness?.close(); });

const narrow = { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true };

describe('editions on the book editing page', () => {
  it('fits a narrow screen and saves one edition with its own revision', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, PATH, narrow);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect(await page.getByRole('button', { name: 'Move to recycle bin: Used edition' }).isDisabled()).toBe(true);
    await page.locator('summary[aria-label="Edit edition: Free edition"]').tap();
    const form = page.locator('.book-editions li[data-edition-id="' + EDITION + '"] form.admin-record-form');
    await form.locator('input[name="translator"]').fill('New translator');
    await submit(() => form.getByRole('button', { name: 'Save edition' }).tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ edition_action: 'update', edition_id: EDITION, edition_revision: '4', translator: 'New translator', title: 'Free edition' });
    expect(errors).toEqual([]);
    await close();
  });

  it('creates with every field blank, and names unsaved book changes before leaving', async () => {
    const { page, posts, submit, close } = await openPage(harness, PATH, narrow);
    await page.locator('input[name="title"]').first().fill('Changed but unsaved');
    await page.locator('.book-editions__new > summary').tap();
    const create = page.getByRole('button', { name: 'Create edition' });
    await create.tap();
    const dialog = page.locator('dialog.confirm-dialog[open]');
    expect(await dialog.innerText()).toContain('Unsaved changes to the book will be lost');
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    await create.tap();
    await submit(() => dialog.locator('[data-confirm]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ edition_action: 'create', title: '', source_url: '' });
    await close();
  });

  it('recycles only after confirmation', async () => {
    const { page, posts, submit, close } = await openPage(harness, PATH, narrow);
    const recycle = page.getByRole('button', { name: 'Move to recycle bin: Free edition' });
    const dialog = page.locator('dialog.confirm-dialog[open]');
    await recycle.tap();
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    await recycle.tap();
    await submit(() => dialog.locator('[data-confirm]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ edition_action: 'recycle', edition_id: EDITION, edition_revision: '4' });
    await close();
  });
});
