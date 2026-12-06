import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotFound from '../src/pages/404.astro';
import InfoRoute from '../src/pages/[slug].astro';

// Route-level behaviour of the public informational pages against a small in-memory database. It answers as the
// anonymous client does under row-level security: only published, visible pages are ever returned.
type Row = { slug: string; title: string; body: string; seo_title: string | null; seo_description: string | null; published: boolean; hidden: boolean; position: number };
const db = vi.hoisted(() => ({ pages: [] as Row[], redirects: [] as { old_path: string; new_path: string }[], email: null as string | null, queries: [] as string[] }));


vi.mock('../src/server/supabase', () => ({
  createRequestSupabaseClient: () => null,
  createPublicSupabaseClient: () => ({
    from(table: string) {
      const filters: [string, unknown][] = [];
      const source = (): Record<string, unknown>[] => table === 'pages' ? db.pages.filter((row) => row.published && !row.hidden).sort((a, b) => a.position - b.position)
        : table === 'redirects' ? db.redirects : table === 'site_settings' ? [{ id: 1, brand: 'The Commonplace', description: '', footer_text: '', contact_email: db.email }] : [];
      const matching = () => source().filter((row) => filters.every(([column, value]) => row[column] === value));
      const query: Record<string, unknown> = {};
      for (const name of ['select', 'order', 'neq']) query[name] = () => query;
      query.eq = (column: string, value: unknown) => { filters.push([column, value]); db.queries.push(`${table}:${column}`); return query; };
      query.maybeSingle = () => Promise.resolve({ data: matching()[0] ?? null, error: null });
      query.then = (done: (value: unknown) => unknown) => Promise.resolve(done({ data: matching(), error: null }));
      return query;
    },
  }),
}));

const page = (slug: string, extra: Partial<Row> = {}): Row => ({ slug, title: slug, body: `Text of ${slug}`, seo_title: null, seo_description: null, published: true, hidden: false, position: db.pages.length + 1, ...extra });
let container: Awaited<ReturnType<typeof AstroContainer.create>>;

const get = async (slug: string) => {
  if (!container) { container = await AstroContainer.create(); container.insertPageRoute('/404', NotFound); }
  const response = await container.renderToResponse(InfoRoute, { params: { slug }, locals: { showAdministration: false } as App.Locals, request: new Request(`http://harness/${slug}`) });
  return { status: response.status, location: response.headers.get('location'), html: await response.text() };
};
const robots = (html: string) => /<meta name="robots" content="([^"]*)"/.exec(html)?.[1];
const menu = (html: string) => [...html.matchAll(/<ul class="menu-group menu-secondary"[\s\S]*?<\/ul>/g)].flatMap((block) => [...block[0].matchAll(/href="([^"]*)"/g)].map((match) => match[1]));

beforeEach(() => {
  db.pages = [page('about', { title: 'About', position: 1 }), page('editorial-policy', { title: 'Editorial policy', position: 2 }), page('privacy', { title: 'Privacy', position: 3 }), page('contact', { title: 'Contact', body: '', position: 4 })];
  db.redirects = []; db.email = null; db.queries = [];
});

describe.each(['about', 'editorial-policy', 'privacy', 'contact'])('the seeded page /%s', (slug) => {
  it('is served while it is published and visible', async () => {
    db.pages.find((row) => row.slug === slug)!.body = `Saved text of ${slug}`;
    const result = await get(slug);
    expect(result.status).toBe(200);
    expect(result.html).toContain(`Saved text of ${slug}`);
    expect(result.html).toContain(`href="/${slug}"`);
  });

  it('answers 404 when it is unpublished, and when it is hidden, and when it is deleted', async () => {
    const row = db.pages.find((item) => item.slug === slug)!;
    db.email = 'editor@example.org';
    row.published = false;
    expect((await get(slug)).status).toBe(404);
    row.published = true; row.hidden = true;
    expect((await get(slug)).status).toBe(404);
    row.hidden = false;
    expect((await get(slug)).status).toBe(200);
    db.pages = db.pages.filter((item) => item.slug !== slug);
    const gone = await get(slug);
    expect(gone.status).toBe(404);
    expect(robots(gone.html)).toContain('noindex');
  });

  it('redirects its old address to the new one after a rename, while the new page is public', async () => {
    const row = db.pages.find((item) => item.slug === slug)!;
    row.slug = 'renamed-page'; row.body = 'Renamed text';
    db.redirects.push({ old_path: `/${slug}`, new_path: '/renamed-page' });
    const old = await get(slug);
    expect([old.status, old.location]).toEqual([301, '/renamed-page']);
    expect((await get('renamed-page')).status).toBe(200);
    // The target is no longer public: the old address does not redirect to a missing page.
    row.hidden = true;
    expect((await get(slug)).status).toBe(404);
    row.hidden = false; row.published = false;
    expect((await get(slug)).status).toBe(404);
  });
});

describe('an added page', () => {
  it('is served with its saved search title and description', async () => {
    db.pages.push(page('reading-notes', { title: 'Reading notes', seo_title: 'Notes — The Commonplace', seo_description: 'About my notes.' }));
    const result = await get('reading-notes');
    expect(result.status).toBe(200);
    expect(result.html).toContain('<title>Notes — The Commonplace</title>');
    expect(result.html).toContain('content="About my notes."');
  });

  it('answers 404 for an unknown, unpublished or hidden address, and looks nothing up for a name it cannot be', async () => {
    db.pages.push(page('draft-page', { published: false }), page('private-page', { hidden: true }));
    for (const slug of ['nothing-here', 'draft-page', 'private-page']) expect((await get(slug)).status, slug).toBe(404);
    db.queries = [];
    for (const slug of ['Bad Slug', 'a', 'x'.repeat(61), '..', 'dot.dot']) expect((await get(slug)).status, slug).toBe(404);
    // The 404 page reads site settings and the menu; nothing looks the page or a redirect up by address.
    expect(db.queries.filter((query) => query === 'pages:slug' || query.startsWith('redirects:'))).toEqual([]);
  });

  it('can never take the address of an application route: the route answers 404 without a lookup', async () => {
    db.queries = [];
    for (const slug of ['search', 'saved', 'my-commonplace', 'random', 'appearance', 'create-image', 'excerpts', 'authors', 'books', 'topics', 'admin', 'api', 'sitemap', 'robots']) {
      db.pages.push(page(slug, { body: 'should never be shown' }));
      const result = await get(slug);
      expect(result.status, slug).toBe(404);
      expect(result.html).not.toContain('should never be shown');
    }
    expect(db.queries.filter((query) => query === 'pages:slug' || query.startsWith('redirects:'))).toEqual([]);
  });
});

describe('the Utilities menu', () => {
  it('lists the public pages in order after the functional utilities, and follows publication and visibility', async () => {
    db.pages.push(page('reading-notes', { title: 'Reading notes', position: 5 }));
    expect(menu((await get('about')).html)).toEqual(['/search', '/saved', '/random', '/about', '/editorial-policy', '/privacy', '/contact', '/reading-notes']);
    db.pages.find((row) => row.slug === 'privacy')!.published = false;
    db.pages.find((row) => row.slug === 'reading-notes')!.hidden = true;
    expect(menu((await get('about')).html)).toEqual(['/search', '/saved', '/random', '/about', '/editorial-policy', '/contact']);
    db.pages.find((row) => row.slug === 'privacy')!.published = true;
    db.pages.find((row) => row.slug === 'reading-notes')!.hidden = false;
    expect(menu((await get('about')).html)).toContain('/privacy');
    expect(menu((await get('about')).html)).toContain('/reading-notes');
  });

  it('keeps the functional utilities when every page is gone', async () => {
    db.pages = [page('about')];
    const result = await get('about');
    db.pages = [];
    const gone = await get('about');
    expect(result.status).toBe(200);
    expect(gone.status).toBe(404);
    expect(menu(gone.html)).toEqual(['/search', '/saved', '/random']);
  });
});

describe('the Contact page and the contact address', () => {
  it('is listed and served whether or not an address is configured', async () => {
    for (const email of [null, 'editor@example.org']) {
      db.email = email;
      const result = await get('contact');
      expect(result.status, String(email)).toBe(200);
      expect(menu(result.html), String(email)).toContain('/contact');
    }
  });

  it('does not claim an address when none is configured, and is kept out of search results while it is empty', async () => {
    const empty = await get('contact');
    expect(empty.html).toContain('No public contact address has been configured.');
    expect(empty.html).not.toContain('mailto:');
    expect(robots(empty.html)).toBe('noindex, follow');
    // With text the page has content to index, still without inventing an address.
    db.pages.find((row) => row.slug === 'contact')!.body = 'Ask in person.';
    const written = await get('contact');
    expect(written.html).toContain('Ask in person.');
    expect(written.html).not.toContain('mailto:');
    expect(robots(written.html)).toBeUndefined();
  });

  it('shows the address, and is indexable, when one is configured', async () => {
    db.email = 'editor@example.org';
    const result = await get('contact');
    expect(result.html).toContain('href="mailto:editor@example.org"');
    expect(result.html).not.toContain('No public contact address');
    expect(robots(result.html)).toBeUndefined();
  });

  it('stays in Utilities after the address is cleared, and leaves only through its own state', async () => {
    db.email = 'editor@example.org';
    expect(menu((await get('about')).html)).toContain('/contact');
    db.email = null;
    expect(menu((await get('about')).html)).toContain('/contact');
    db.pages.find((row) => row.slug === 'contact')!.hidden = true;
    expect(menu((await get('about')).html)).not.toContain('/contact');
    expect((await get('contact')).status).toBe(404);
    db.pages.find((row) => row.slug === 'contact')!.hidden = false;
    db.email = 'editor@example.org';
    expect(menu((await get('about')).html)).toContain('/contact');
  });
});
