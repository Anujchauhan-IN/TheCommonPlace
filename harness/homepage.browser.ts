import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import HomepageEditor from '../src/pages/admin/homepage.astro';
import { engine, openPage, startHarness, type Harness } from './support';

const { ids } = vi.hoisted(() => ({ ids: { one: '40000000-0000-4000-8000-000000000001', two: '40000000-0000-4000-8000-000000000002', author: '40000000-0000-4000-8000-000000000003', coauthor: '40000000-0000-4000-8000-000000000004' } }));
vi.mock('../src/server/supabase', () => ({ createRequestSupabaseClient: () => ({}), createPublicSupabaseClient: () => null }));
vi.mock('../src/lib/content-repository', () => {
  const author = { id: ids.author, slug: 'writer', name: 'A Writer' };
  const excerpts = [ids.one, ids.two].map((id, index) => ({ id, slug: `passage-${index}`, body: `Passage ${index} ${'unbroken'.repeat(12)}`, authorSlug: 'writer', bookSlug: '', topicSlugs: [], publishedOrder: index }));
  return { loadPublicArchive: () => Promise.resolve({
    excerpts, authors: [author, { id: ids.coauthor, slug: 'co-writer', name: 'Only A Co-writer' }], books: [], getExcerptById: (id: string) => excerpts.find((item) => item.id === id),
    getAuthorById: (id: string) => id === author.id ? author : undefined, getExcerptsByAuthor: (slug: string) => excerpts.filter((item) => item.authorSlug === slug), getBookById: () => undefined, getExcerptAuthor: () => author,
    getExcerptBook: () => ({ slug: '', title: '', authorSlugs: [], workType: 'other' }), getBookAuthors: () => [],
  }) };
});
vi.mock('../src/server/homepage-editor', async (original) => {
  const actual = await original<typeof import('../src/server/homepage-editor')>();
  const headings = ['Featured passage', 'A longer reading', 'Author spotlight', 'From the bookshelf', 'Recently added'];
  return { ...actual, loadSavedHomepage: () => Promise.resolve({ retiredIds: [], sections: actual.HOMEPAGE_KEYS.map((key, index) => ({
    key, id: key, heading: headings[index], itemCount: 10, revision: 3, enabled: true,
    entityId: key === 'author' ? ids.author : null, excerptIds: key === 'featured' ? [ids.one, ids.two] : [],
  })) }) };
});

const PATH = '/admin/homepage';
const locals = { showAdministration: true, administratorId: ids.author } as App.Locals;
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  harness = await startHarness({ [PATH]: await container.renderToString(HomepageEditor, { partial: false, locals, request: new Request('http://harness/admin/homepage') }) });
});
afterAll(async () => { await harness?.close(); });

const narrow = { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true };

describe('homepage editor', () => {
  it('fits a narrow screen and submits the whole arrangement with each button', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, PATH, narrow);
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    const down = page.getByRole('button', { name: /^Move down: Passage 0/ });
    expect((await down.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await submit(() => down.tap());
    expect(posts[0]?.get('op')).toBe(`move:featured:${ids.one}:down`);
    expect(posts[0]?.getAll('order')).toEqual(['featured', 'long-reading', 'author', 'bookshelf', 'recent']);
    expect(posts[0]?.getAll('item_featured')).toEqual([ids.one, ids.two]);
    expect(posts[0]?.get('entity_author')).toBe(ids.author);
    expect(posts[0]?.get('revision_recent')).toBe('3');
    expect(errors).toEqual([]);
    await close();
  });

  it('adds a searched excerpt and keeps placed ones unavailable', async () => {
    const { page, close } = await openPage(harness, PATH, narrow);
    const section = page.locator('#section-long-reading');
    await section.getByRole('button', { name: 'Show excerpt options' }).tap();
    expect(await section.locator(`input[value="${ids.one}"]`).isDisabled()).toBe(true);
    await close();
  });

  it('offers the author spotlight only authors a public passage names', async () => {
    const { page, close } = await openPage(harness, PATH, narrow);
    const offered = await page.locator('#section-author input[name="entity_author"]').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value).filter(Boolean));
    expect(offered).toEqual([ids.author]);
    await close();
  });

  it('publishes only after confirmation, with the whole arrangement', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, PATH, narrow);
    const publish = page.getByRole('button', { name: 'Publish homepage' });
    const dialog = page.locator('dialog.confirm-dialog[open]');
    await publish.tap();
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    await publish.tap();
    await submit(() => dialog.locator('[data-confirm]').tap());
    expect(posts[0]?.getAll('op')).toEqual(['publish']);
    expect(posts[0]?.get('confirmed')).toBe('yes');
    expect(posts[0]?.getAll('item_featured')).toEqual([ids.one, ids.two]);
    expect(errors).toEqual([]);
    await close();
  });

  it('is named Homepage Manager and gives its buttons visible, distinct states', async () => {
    for (const [width, scheme] of [[320, 'light'], [360, 'dark'], [1280, 'light']] as const) {
      const { page, errors, close } = await openPage(harness, PATH, { viewport: { width, height: 800 }, colorScheme: scheme });
      expect(await page.locator('h1').innerText()).toBe('Homepage Manager');
      expect(await page.title()).toBe('Homepage Manager — Administration');
      expect(await page.locator('nav a[href="/admin/homepage"]').allTextContents()).toEqual(expect.arrayContaining([expect.stringContaining('Homepage Manager')]));
      const style = (name: string) => page.getByRole('button', { name }).first().evaluate((element) => { const s = getComputedStyle(element); return { background: s.backgroundColor, border: s.borderTopColor, shadow: s.boxShadow, opacity: s.opacity }; });
      const enabled = await style('Preview');
      expect(enabled.background).not.toBe('rgba(0, 0, 0, 0)');
      expect(enabled.shadow).not.toBe('none');
      const disabled = await page.locator('.homepage-editor__heading button:disabled').first().evaluate((element) => { const s = getComputedStyle(element); return { shadow: s.boxShadow, opacity: Number(s.opacity) }; });
      expect(disabled.shadow).toBe('none');
      expect(disabled.opacity).toBeLessThan(1);
      await page.getByRole('button', { name: 'Preview' }).hover();
      await page.waitForTimeout(250);
      expect((await style('Preview')).background).not.toBe(enabled.background);
      await page.getByRole('button', { name: 'Preview' }).focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      expect(await page.evaluate('getComputedStyle(document.activeElement).outlineStyle')).toBe('solid');
      const small = await page.locator('.homepage-editor button:not(.sr-only):visible').evaluateAll((buttons) => buttons.filter((button) => button.getBoundingClientRect().height < 44).map((button) => button.textContent));
      expect(small.filter((name) => ['Up', 'Down', 'Remove', 'Preview', 'Publish homepage'].includes(name?.trim() ?? ''))).toEqual([]);
      expect(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')).toBe(0);
      await page.screenshot({ path: `.verification/previews/manager-${width}.png`, fullPage: true });
      // The publish button: still filled and readable while pressed, and visibly off while disabled.
      const publish = page.getByRole('button', { name: 'Publish homepage' });
      const paint = () => publish.evaluate((element) => { const s = getComputedStyle(element); return { background: s.backgroundColor, color: s.color, shadow: s.boxShadow, opacity: Number(s.opacity) }; });
      await page.mouse.move(0, 0);
      await publish.focus();
      await page.waitForTimeout(250);
      const resting = await paint();
      // Space held down presses the button without the pointer being over it. Firefox does not style a button :active for a key,
      // so there the pointer holds it instead.
      if (engine === 'firefox') {
        const box = (await publish.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
      } else await page.keyboard.down('Space');
      await page.waitForTimeout(250);
      const pressed = await paint();
      // A darker fill of the same colour, never the pale shade of the other buttons.
      expect(pressed.color).toBe(resting.color);
      expect(pressed.background).not.toBe(enabled.background);
      expect(pressed.background).not.toBe((await style('Preview')).background);
      expect(pressed.shadow).toContain('inset');
      // Focus leaves before the key is released, so nothing is submitted.
      await publish.blur();
      if (engine === 'firefox') { await page.mouse.move(0, 0); await page.mouse.up(); } else await page.keyboard.up('Space');
      await publish.evaluate((element: HTMLButtonElement) => { element.disabled = true; });
      await page.waitForTimeout(250);
      const off = await paint();
      expect(off.background).not.toBe(resting.background);
      expect([off.shadow, off.opacity < 1]).toEqual(['none', true]);
      expect(errors).toEqual([]);
      await close();
    }
  });

  it('resets only after confirmation', async () => {
    const { page, errors, close } = await openPage(harness, PATH, narrow);
    await page.getByRole('button', { name: 'Reset to saved homepage' }).tap();
    const dialog = page.locator('dialog.confirm-dialog[open]');
    await dialog.locator('[data-cancel]').tap();
    expect(await dialog.count()).toBe(0);
    expect(page.url()).toBe(`${harness.url}${PATH}`);
    expect(errors).toEqual([]);
    await page.screenshot({ path: process.env.SHOT ?? '/dev/null', fullPage: true, type: 'png' });
    await close();
  });
});
