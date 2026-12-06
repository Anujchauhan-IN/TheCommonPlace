import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadExcerptSubset } from '../src/lib/content-repository';
import { loadSiteSettings } from '../src/lib/site-settings';
import { createPublicReadFetch } from '../src/server/supabase-fetch';

const database = vi.hoisted(() => ({ requests: [] as string[], rows: [] as unknown[] }));
vi.mock('../src/server/supabase', () => ({
  createPublicSupabaseClient: () => ({
    from(table: string) {
      database.requests.push(table);
      const result = { data: table === 'site_settings' ? { brand: 'Saved brand', description: '', footer_text: '', contact_email: null } : database.rows, error: null, count: database.rows.length };
      const query = { select: () => query, eq: () => query, in: () => query, order: () => query, range: () => query, overrideTypes: () => Promise.resolve(result), maybeSingle: () => Promise.resolve(result) };
      return query;
    },
  }),
}));

afterEach(() => { database.requests.length = 0; database.rows = []; });

const failure = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
const run = (answers: (Response | Error)[], init?: RequestInit, options = {}) => {
  const base = vi.fn<typeof fetch>(() => { const next = answers.shift()!; return next instanceof Error ? Promise.reject(next) : Promise.resolve(next); });
  return { base, result: createPublicReadFetch(base, { pausesMs: [0, 0, 0], ...options })('https://project.invalid/rest/v1/x', init) };
};

describe('public read requests', () => {
  it('tries once more when nothing was sent, for reads and read-only procedures alike', async () => {
    for (const method of ['GET', 'POST']) {
      const { base, result } = run([failure('EAI_AGAIN'), new Response('ok')], { method });
      expect(await (await result).text()).toBe('ok');
      expect(base).toHaveBeenCalledTimes(2);
    }
  });

  it('gives up after four attempts and reports the last failure', async () => {
    const last = failure('EAI_AGAIN');
    const { base, result } = run([failure('EAI_AGAIN'), failure('EAI_AGAIN'), failure('EAI_AGAIN'), last]);
    await expect(result).rejects.toBe(last);
    expect(base).toHaveBeenCalledTimes(4);
  });

  it('starts no further attempt once the page has already waited long', async () => {
    const { base, result } = run([failure('EAI_AGAIN'), new Response('ok')], undefined, { retryWithinMs: 0 });
    await expect(result).rejects.toThrow('fetch failed');
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('does not resend a procedure that may have arrived, or repeat one that ran out of time', async () => {
    const reset = run([failure('ECONNRESET')], { method: 'POST' });
    await expect(reset.result).rejects.toThrow('fetch failed');
    const slow = run([Object.assign(new Error('late'), { name: 'TimeoutError' })]);
    await expect(slow.result).rejects.toThrow('late');
    expect([reset.base.mock.calls.length, slow.base.mock.calls.length]).toEqual([1, 1]);
  });

  it('repeats an unavailable answer only for reads, and leaves other answers alone', async () => {
    const read = run([503, 503, 503, 503].map((status) => new Response('', { status })));
    expect((await read.result).status).toBe(503);
    const procedure = run([new Response('', { status: 503 })], { method: 'POST' });
    expect((await procedure.result).status).toBe(503);
    const refused = run([new Response('', { status: 401 })]);
    expect((await refused.result).status).toBe(401);
    expect([read.base.mock.calls.length, procedure.base.mock.calls.length, refused.base.mock.calls.length]).toEqual([4, 1, 1]);
  });

  it('limits how long an attempt may take', async () => {
    const base = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error))));
    await expect(createPublicReadFetch(base, { timeoutMs: 10 })('https://project.invalid/rest/v1/x')).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(base).toHaveBeenCalledTimes(1);
  });
});

describe('shared reads', () => {
  it('reads the site settings once however many ask at the same time', async () => {
    const context = { locals: { showAdministration: false } } as unknown as Parameters<typeof loadSiteSettings>[0];
    const [first, second] = await Promise.all([loadSiteSettings(context), loadSiteSettings(context)]);
    expect([first.brand, second]).toEqual(['Saved brand', first]);
    expect(database.requests).toEqual(['site_settings']);
  });

  it('assembles passages and their sources from one request, in the order asked, leaving hidden records out', async () => {
    const ada = { id: 'a1', name: 'Ada', slug: 'ada', birth_year: null, death_year: null, lifespan_label: null };
    const base = { title: null, body: 'Text', edition_id: null, source_title: null, context: null, chapter: null, page_reference: null, source_url: null, publish_at: null, authors: null, books: null, editions: null };
    database.rows = [
      { ...base, id: '1', slug: 'one', author_id: null, book_id: 'b1', edition_id: 'e1', editions: { id: 'e1', title: 'Second', translator: 'T', source_url: null },
        books: { id: 'b1', title: 'Work', slug: 'work', work_type: 'book', publication_year: 1850, date_label: null, book_authors: [{ book_id: 'b1', author_id: 'a1', position: 0, authors: ada }, { book_id: 'b1', author_id: 'hidden', position: 1, authors: null }] },
        excerpt_topics: [{ excerpt_id: '1', topic_id: 't1', topics: { id: 't1', name: 'Art', slug: 'art', description: null } }, { excerpt_id: '1', topic_id: 'hidden', topics: null }] },
      { ...base, id: '2', slug: 'two', author_id: 'a1', book_id: null, authors: ada, excerpt_topics: [] },
    ];
    const context = {} as Parameters<typeof loadExcerptSubset>[0];
    const archive = await loadExcerptSubset(context, ['2', 'withdrawn', '1'], true);
    expect(database.requests).toEqual(['excerpts']);
    expect(archive.excerpts.map((item) => [item.slug, item.authorName, item.bookTitle, item.topicSlugs, item.translator])).toEqual([['two', 'Ada', '', [], undefined], ['one', 'Ada', 'Work', ['art'], 'T']]);
    expect(archive.getBook('work')?.authorSlugs).toEqual(['ada']);
    expect([archive.authors.length, archive.topics.length]).toEqual([1, 1]);
  });
});
