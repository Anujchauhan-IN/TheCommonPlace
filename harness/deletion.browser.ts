import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import BooksList from '../src/pages/admin/[collection]/index.astro';
import RecycleBin from '../src/pages/admin/recycle.astro';
import { openPage, startHarness, type Harness } from './support';

const ADMIN = '10000000-0000-4000-8000-0000000000a1';
const OP = '10000000-0000-4000-8000-0000000000b1';
const id = (n: number) => `50000000-0000-4000-8000-00000000000${n}`;

// A stand-in for the database: it answers like the migrated functions, so the pages' own handling is what runs.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- the cast widens the empty starting value so later replies type-check
const { db } = vi.hoisted(() => ({ db: { bin: [] as Array<{ entity_type: string; id: string; label: string; revision: number }>, calls: [] as Array<{ name: string; args: Record<string, unknown> }>, reply: { processed: [] } as { processed: Array<{ type?: string | undefined; id: string; label: string }>; skipped?: unknown[]; repeated?: boolean } } }));
vi.mock('../src/server/supabase', () => ({
  createPublicSupabaseClient: () => null,
  createRequestSupabaseClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      db.calls.push({ name, args });
      if (name === 'admin_recycle_bin') {
        return Promise.resolve({ data: db.bin.map((row) => ({ ...row, detail: row.entity_type, deleted_at: '2026-12-07T08:00:00Z', blockers: 0, total: db.bin.length })), error: null });
      }
      const reply = db.reply;
      db.bin = db.bin.filter((row) => !reply.processed.some((item) => item.id === row.id));
      return Promise.resolve({ data: db.reply, error: null });
    },
  }),
}));
vi.mock('../src/server/security', () => ({
  issueCsrfToken: () => 'token', verifySameOrigin: () => true, verifyCsrfToken: () => true,
  readFormDataWithinLimit: (context: { request: Request }) => context.request.formData(),
}));
vi.mock('../src/server/source-records', async (original) => {
  const actual = await original<typeof import('../src/server/source-records')>();
  return {
    ...actual,
    listSourceRecords: () => Promise.resolve({ items: db.bin.map((row) => ({ id: row.id, label: row.label, detail: null, slug: row.id, deletedAt: null, updatedAt: '2026-12-07T08:00:00Z', revision: row.revision })), total: db.bin.length, page: 1, pageCount: 1, query: '', sort: 'updated', state: 'active' }),
  };
});
vi.mock('../src/server/source-listing', () => ({ describeSourceListing: () => Promise.resolve(new Map<string, string>()) }));

const locals = { showAdministration: true, administratorId: ADMIN } as App.Locals;
let harness: Harness;
let container: AstroContainer;

const post = (path: string, items: string[], extra: Record<string, string>) => {
  const body = new FormData();
  for (const [key, value] of Object.entries({ csrf: 'token', admin_id: ADMIN, operation_id: OP, ...extra })) body.set(key, value);
  for (const item of items) body.append('item', item);
  return new Request(`http://harness${path}`, { method: 'POST', body });
};
const narrow = { viewport: { width: 320, height: 800 }, hasTouch: true, isMobile: true };

beforeAll(async () => {
  container = await AstroContainer.create();
  db.bin = [1, 2, 3, 4].map((n) => ({ entity_type: ['author', 'book', 'edition', 'topic'][n - 1] ?? 'topic', id: id(n), label: `Record ${n}`, revision: n }));
  const select = new Request('http://harness/admin/recycle?select=page');
  const fresh = await container.renderToString(RecycleBin, { partial: false, locals, request: select });

  // Restoring four records: three are restored, one was changed meanwhile and is skipped with its reason.
  db.reply = {
    processed: [1, 2, 4].map((n) => ({ type: db.bin[n - 1]?.entity_type, id: id(n), label: `Record ${n}` })),
    skipped: [{ type: 'edition', id: id(3), label: 'Record 3', code: '40001', reason: 'It changed, or was already handled, since the page loaded.' }],
    repeated: false,
  };
  const partial = await container.renderToString(RecycleBin, { partial: false, locals, request: post('/admin/recycle?select=page', [1, 2, 3, 4].map((n) => `${db.bin[n - 1]?.entity_type}:${id(n)}:${n}::`), { bulk: 'restore', confirmation: '' }) });

  // Books: one recycled, one skipped (it was already recycled by someone else).
  db.bin = [1, 2].map((n) => ({ entity_type: 'book', id: id(n), label: `Book ${n}`, revision: n }));
  db.reply = { processed: [{ type: 'book', id: id(1), label: 'Book 1' }], skipped: [{ type: 'book', id: id(2), label: 'Book 2', code: '40001', reason: 'It changed, or was already handled, since the page loaded.' }], repeated: false };
  const books = await container.renderToString(BooksList, { partial: false, locals, params: { collection: 'books' }, request: post('/admin/books?select=page', [`book:${id(1)}:1::`, `book:${id(2)}:2::`], { bulk: 'recycle' }) });
  harness = await startHarness({ '/admin/recycle': fresh, '/admin/recycle-result': partial, '/admin/books-result': books });
});
afterAll(async () => { await harness?.close(); });

describe('administrator deletion pages at a narrow width', () => {
  it('lists every record with its own checkbox and two clearly different actions', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/recycle', narrow);
    expect(await page.locator('input[name="item"]').count()).toBe(4);
    expect(await page.locator('[data-bulk-count]').innerText()).toBe('0 selected');
    expect(await page.locator('.recycle-list__blocked').count()).toBe(0);
    const restore = page.getByRole('button', { name: /^Restore/ });
    const remove = page.getByRole('button', { name: /^Delete permanently/ });
    expect(await restore.isDisabled() && await remove.isDisabled()).toBe(true);
    await page.getByRole('button', { name: 'Select this page' }).tap();
    expect(await page.locator('[data-bulk-count]').innerText()).toBe('4 selected');
    expect(await restore.innerText()).toBe('Restore (4)');
    expect(await remove.innerText()).toBe('Delete permanently (4)');
    for (const button of [restore, remove]) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const fill = (locator: typeof restore) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(await fill(restore)).not.toBe(await fill(remove));
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect(errors).toEqual([]);
    await close();
  });

  it('after a partly successful restoration shows what was done and what was skipped, refreshes the list and clears the selection', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/recycle-result', narrow);
    const notice = page.locator('.admin-inline-notice');
    expect(await notice.innerText()).toBe('3 records restored. Nothing was published. 1 record skipped. Edition “Record 3”: It changed, or was already handled, since the page loaded.');
    expect(await notice.getAttribute('role')).toBe('status');
    // Only the skipped record is left in the bin, and nothing is selected.
    expect(await page.locator('input[name="item"]').count()).toBe(1);
    expect(await page.locator('input[name="item"]:checked').count()).toBe(0);
    expect(await page.locator('[data-bulk-count]').innerText()).toBe('0 selected');
    expect(await page.locator('[data-bulk]').getAttribute('data-bulk')).toBe('restore');
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect(errors).toEqual([]);
    await close();
  });

  it('moves editions and books to the recycle bin on their own and reports a skipped one without stopping', async () => {
    const { page, errors, close } = await openPage(harness, '/admin/books-result', narrow);
    expect(await page.locator('.admin-inline-notice').innerText()).toBe('1 record moved to the recycle bin. 1 record skipped. Book “Book 2”: It changed, or was already handled, since the page loaded.');
    expect(await page.locator('input[name="item"]:checked').count()).toBe(0);
    expect(await page.locator('.bulk-select__note').innerText()).toContain('Anything that refers to them stays');
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    expect(errors).toEqual([]);
    await close();
  });

  it('sent the database each record with the revision the page showed', () => {
    const restoring = db.calls.find((call) => call.name === 'admin_bulk_restore');
    expect(restoring?.args).toMatchObject({ p_operation_id: OP });
    expect(restoring?.args.p_items).toEqual([1, 2, 3, 4].map((n) => ({ type: ['author', 'book', 'edition', 'topic'][n - 1], id: id(n), revision: n })));
    const recycling = db.calls.find((call) => call.name === 'admin_bulk_recycle');
    expect(recycling?.args.p_items).toEqual([{ type: 'book', id: id(1), revision: 1 }, { type: 'book', id: id(2), revision: 2 }]);
  });
});
