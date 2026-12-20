import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import BookEditions from '../src/components/admin/BookEditions.astro';
import ExcerptEditor from '../src/components/admin/ExcerptEditor.astro';
import InfoPageForm from '../src/components/admin/InfoPageForm.astro';
import SourceRecordForm from '../src/components/admin/SourceRecordForm.astro';
import AdminLayout from '../src/layouts/AdminLayout.astro';
import { emptyExcerptValues } from '../src/server/excerpt-records';
import { emptySourceValues, sourceCollections } from '../src/server/source-records';
import { mobile, openPage, startHarness, type Harness } from './support';

const options = { authors: [], books: [], editions: [], topics: [] };
const paths: string[] = [];
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  const pages: Record<string, string> = {};
  const add = async (path: string, component: Parameters<AstroContainer['renderToString']>[0], props: Record<string, unknown>) => {
    const content = await container.renderToString(component, { props });
    pages[path] = await container.renderToString(AdminLayout, { props: { title: 'Harness', heading: 'Harness', csrf: 'x' }, slots: { default: content }, partial: false, request: new Request(`http://harness${path}`) });
    paths.push(path);
  };
  for (const collection of sourceCollections) {
    await add(`/new-${collection}`, SourceRecordForm, { collection, csrf: 'x', values: emptySourceValues(collection), options });
    await add(`/edit-${collection}`, SourceRecordForm, { collection, csrf: 'x', values: emptySourceValues(collection), options, recordId: 'r', revision: 1 });
  }
  await add('/excerpt', ExcerptEditor, { csrf: 'x', values: emptyExcerptValues(), options });
  await add('/book-editions', BookEditions, { csrf: 'x', editions: [] });
  await add('/page', InfoPageForm, { action: '/page', csrf: 'x', adminId: 'a', values: { slug: '', title: '', body: '', seo_title: '', seo_description: '' }, submitLabel: 'Save' });
  harness = await startHarness(pages);
});
afterAll(async () => { await harness?.close(); });

/** Runs in the page: every labelled control, with what its label says and what it demands. */
const READ = `(() => {
  for (const details of document.querySelectorAll('details:not([data-source-selector])')) details.open = true;
  return [...document.querySelectorAll('form input, form textarea, form select')]
    .filter((field) => !['hidden', 'radio', 'checkbox', 'search', 'submit'].includes(field.type) && field.name !== 'author_to_add')
    .map((field) => {
      const label = field.closest('label');
      const text = label.cloneNode(true);
      for (const node of text.querySelectorAll('input, textarea, select, small')) node.remove();
      const mark = label.querySelector('span[aria-hidden="true"]');
      const words = mark?.parentElement.firstChild;
      let attached = true;
      if (mark && words) { const range = document.createRange(); range.selectNodeContents(words); const before = range.getBoundingClientRect(), after = mark.getBoundingClientRect(); const type = (node) => getComputedStyle(node).font + getComputedStyle(node).color; attached = Math.abs(before.top - after.top) < 4 && after.left - before.right < 10 && type(mark.parentElement) === type(label); }
      return { name: field.name, label: text.textContent.replace(/\\s+/g, ' ').trim(), required: field.required || field.getAttribute('aria-required') === 'true', attached };
    });
})()`;

describe('admin form field indicators', () => {
  it('marks every field as required or optional, matching what it demands', async () => {
    for (const path of paths) {
      const { page, errors, close } = await openPage(harness, path, mobile);
      const fields = await page.evaluate<{ name: string; label: string; required: boolean; attached: boolean }[]>(READ);
      expect(fields.length, path).toBeGreaterThan(0);
      for (const field of fields) {
        const where = `${path} ${field.name}: ${field.label}`;
        expect(field.label.endsWith(' *'), where).toBe(field.required);
        expect(field.label.endsWith('(Optional)'), where).toBe(!field.required);
        expect(field.attached, where).toBe(true);
      }
      expect(await page.locator('main').textContent(), path).not.toMatch(/Only the \w+ is required|generated from these years/);
      expect(errors, path).toEqual([]);
      await close();
    }
  });
});
