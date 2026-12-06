import { readFileSync } from 'node:fs';
import type { MiddlewareHandler } from 'astro';
import { describe, expect, it, vi } from 'vitest';
import { archiveFromRows, yearLabel, type Rows } from '../src/lib/content-repository';
import { authorData, bookData, breadcrumbData, pagePath, quotationData, recordPath, serializeJsonLd, siteOrigin, summary } from '../src/lib/seo';
import { escapeXml, SITEMAP_LIMIT, sitemapEntries, sitemapXml, type SitemapRows } from '../src/lib/sitemap';
import { createRequestMiddleware } from '../src/server/request-middleware';

const ORIGIN = 'https://archive.example.org';
const request = new URL('http://127.0.0.1:4321/excerpts');

describe('site origin', () => {
  it('uses only a permanent HTTPS SITE_URL in production', () => {
    expect(siteOrigin(`${ORIGIN}/`, request, false)).toBe(ORIGIN);
    for (const bad of [undefined, '', 'nonsense', 'http://archive.example.org', 'https://localhost:4321', 'https://127.0.0.1', 'https://[::1]',
      'https://site.workers.dev', 'https://a.pages.dev', 'https://x.trycloudflare.com', 'https://intranet', 'https://box.local',
      'https://user:pw@archive.example.org', 'https://archive.example.org/path', 'ftp://archive.example.org']) {
      expect(siteOrigin(bad, request, false), String(bad)).toBeNull();
    }
  });

  it('may fall back to the request origin only in development', () => {
    expect(siteOrigin(undefined, request, true)).toBe('http://127.0.0.1:4321');
    expect(siteOrigin('http://localhost:4321', request, true)).toBe('http://localhost:4321');
  });
});

describe('metadata', () => {
  it('builds one canonical path per page', () => {
    expect(pagePath('/authors/')).toBe('/authors');
    expect(pagePath('/')).toBe('/');
    expect(pagePath('/excerpts', 3)).toBe('/excerpts?page=3');
    expect(recordPath('topics', 'a b&c', 1)).toBe('/topics/a%20b%26c');
  });

  it('summarises on a word boundary without splitting characters', () => {
    expect(summary('  One\n\ntwo  ')).toBe('One two');
    expect(summary('word '.repeat(60)).endsWith('word…')).toBe(true);
    expect([...summary('𝔄'.repeat(300))]).toHaveLength(160);
  });
});

describe('structured data', () => {
  it('cannot break out of its script element', () => {
    const hostile = { text: '</script><script>alert(1)</script><!-- & \u2028 \u2029' };
    const out = serializeJsonLd(hostile);
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(out)).toEqual(hostile);
  });

  it('keeps every attributed author and omits what is unknown', () => {
    const data = quotationData(ORIGIN, { slug: 'p', body: 'Body', authors: [{ name: 'First', slug: 'first' }, { name: 'Second', slug: 'second' }] });
    expect(data.creator).toEqual([
      { '@type': 'Person', name: 'First', url: `${ORIGIN}/authors/first` },
      { '@type': 'Person', name: 'Second', url: `${ORIGIN}/authors/second` },
    ]);
    expect(Object.keys(data).sort()).toEqual(['@context', '@type', 'creator', 'text', 'url']);
    const unknown = quotationData(ORIGIN, { slug: 'p', body: 'Body', authors: [{ name: 'Unknown author', slug: '' }] });
    expect(JSON.stringify(unknown)).not.toContain('Unknown');
    expect(unknown.creator).toBeUndefined();
  });

  it('states only exact, current-era years', () => {
    expect(authorData(ORIGIN, { slug: 'a', name: 'A', birthYear: -470 }).mainEntity).toEqual({ '@type': 'Person', name: 'A', url: `${ORIGIN}/authors/a` });
    expect(authorData(ORIGIN, { slug: 'a', name: 'A', birthYear: 65, deathYear: 1900 }).mainEntity).toMatchObject({ birthDate: '0065', deathDate: '1900' });
    const book = bookData(ORIGIN, { slug: 'b', title: 'B', type: 'speech', authors: [], year: -300 });
    expect(book['@type']).toBe('CreativeWork');
    expect(book).not.toHaveProperty('datePublished');
    expect(book).not.toHaveProperty('author');
  });

  it('numbers breadcrumbs and ends on the canonical address', () => {
    expect(breadcrumbData(ORIGIN, '/books/b?page=2', [{ label: 'Books', href: '/books' }, { label: 'B' }]).itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Books', item: `${ORIGIN}/books` },
      { '@type': 'ListItem', position: 2, name: 'B', item: `${ORIGIN}/books/b?page=2` },
    ]);
  });
});

describe('source metadata labels', () => {
  const author = (id: string, birth: number | null, death: number | null, label: string | null = null) => ({ id, name: id, slug: id, birth_year: birth, death_year: death, lifespan_label: label });
  const rows: Rows = { authors: [author('a', -470, -399), author('b', 1817, null), author('c', null, 180), author('d', -4, 65), author('e', null, null), author('f', 1, 2, 'c. 1st century')], books: [], topics: [], excerpts: [], bookAuthors: [], excerptTopics: [], editions: [] };

  it('shows BCE and one-sided years without inventing the other', () => {
    expect(archiveFromRows(rows).authors.map((item) => item.lifespan)).toEqual(['470–399 BCE', 'born 1817', 'died 180', '4 BCE–65', undefined, 'c. 1st century']);
    expect(yearLabel(-1)).toBe('1 BCE');
  });
});

const excerpt = (id: string, author: string | null, book: string | null) => ({ id, slug: id, author_id: author, book_id: book, publish_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' });
const base: SitemapRows = { excerpts: [], authors: [], books: [], topics: [], bookAuthors: [], excerptTopics: [], pages: ['about', 'editorial-policy', 'privacy'] };
const paths = (rows: SitemapRows) => sitemapEntries(rows).map((entry) => entry.path);

describe('sitemap', () => {
  it('lists only informational pages for an empty archive', () => {
    expect(paths(base)).toEqual(['/about', '/editorial-policy', '/privacy']);
    // Contact is listed like any other page when the pages query gives it.
    expect(paths({ ...base, pages: [...base.pages, 'contact'] })).toContain('/contact');
  });

  it('never lists the image tool, and lists exactly the pages it is given, in order', () => {
    expect(paths(base)).not.toContain('/create-image');
    expect(paths({ ...base, pages: ['privacy', 'reading-notes'] })).toEqual(['/privacy', '/reading-notes']);
    expect(paths({ ...base, pages: [] })).toEqual([]);
  });

  it('lists a source only for passages attributed to it', () => {
    const rows: SitemapRows = {
      ...base,
      excerpts: [excerpt('one', null, 'work'), excerpt('two', 'solo', 'work')],
      authors: [{ id: 'first', slug: 'first' }, { id: 'second', slug: 'second' }, { id: 'solo', slug: 'solo' }, { id: 'unused', slug: 'unused' }],
      books: [{ id: 'work', slug: 'work' }, { id: 'bare', slug: 'bare' }],
      topics: [{ id: 'topic', slug: 'topic' }, { id: 'hidden', slug: 'hidden' }],
      bookAuthors: [{ book_id: 'work', author_id: 'first' }, { book_id: 'work', author_id: 'second' }],
      // The second link belongs to a passage that is not public.
      excerptTopics: [{ excerpt_id: 'one', topic_id: 'topic' }, { excerpt_id: 'draft', topic_id: 'hidden' }],
    };
    const listed = paths(rows);
    expect(listed).toEqual(expect.arrayContaining(['/', '/excerpts', '/authors/first', '/authors/second', '/authors/solo', '/books/work', '/topics/topic', '/excerpts/one']));
    for (const absent of ['/authors/unused', '/books/bare', '/topics/hidden', '/search', '/saved', '/random']) expect(listed).not.toContain(absent);
    expect(new Set(listed).size).toBe(listed.length);
    expect(sitemapEntries(rows).find((entry) => entry.path === '/excerpts/one')?.lastModified).toBe('2026-01-02T00:00:00.000Z');
  });

  it('includes every page of long listings', () => {
    const many = Array.from({ length: 41 }, (_, index) => excerpt(`e${index}`, 'a', 'b'));
    const listed = paths({ ...base, excerpts: many, authors: [{ id: 'a', slug: 'a' }], books: [{ id: 'b', slug: 'b' }] });
    for (const path of ['/excerpts', '/authors/a', '/books/b']) {
      expect(listed.filter((item) => item === path || item.startsWith(`${path}?`))).toEqual([path, `${path}?page=2`, `${path}?page=3`]);
    }
    const authors = Array.from({ length: 21 }, (_, index) => ({ id: `a${index}`, slug: `a${index}` }));
    const directory = paths({ ...base, authors, excerpts: authors.map((item, index) => excerpt(`e${index}`, item.id, null)) });
    expect(directory).toContain('/authors?page=2');
    expect(directory).not.toContain('/authors?page=3');
  });

  it('escapes XML and refuses to exceed one file', () => {
    expect(escapeXml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&apos;');
    expect(sitemapXml(ORIGIN, [{ path: '/a?x=1&y=2' }])).toContain(`<loc>${ORIGIN}/a?x=1&amp;y=2</loc>`);
    expect(() => sitemapXml(ORIGIN, Array.from({ length: SITEMAP_LIMIT + 1 }, () => ({ path: '/' })))).toThrow(/limit/);
  });

  it('reads through the anonymous client only', () => {
    const source = readFileSync('src/lib/sitemap.ts', 'utf8');
    expect(source).toContain('createPublicSupabaseClient');
    expect(source).not.toMatch(/createRequestSupabaseClient|working_drafts|fixtures/);
  });
});

describe('response directives', () => {
  const run = async (path: string, status: number, available = true) => {
    const url = new URL(`${ORIGIN}${path}`);
    const context = { url, request: new Request(url), locals: {}, redirect: () => new Response(null, { status: 303 }) };
    const next = vi.fn(() => Promise.resolve(new Response('x', { status })));
    const middleware = createRequestMiddleware(() => Promise.resolve({ authorized: false, reason: 'anonymous' }), () => available);
    const response = await middleware(context as unknown as Parameters<MiddlewareHandler>[0], next) as Response;
    return { response, next };
  };

  it('marks errors noindex and leaves successful public pages indexable', async () => {
    for (const status of [404, 500, 503]) expect((await run('/authors/x', status)).response.headers.get('x-robots-tag')).toBe('noindex');
    expect((await run('/authors/x', 200)).response.headers.get('x-robots-tag')).toBeNull();
    expect((await run('/admin/login', 200)).response.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('answers 503 instead of rendering without a content source', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { response, next } = await run('/', 200, false);
    expect([response.status, response.headers.get('x-robots-tag')]).toEqual([503, 'noindex']);
    expect(next).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
