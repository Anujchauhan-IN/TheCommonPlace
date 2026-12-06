import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import ExcerptsPage from '../src/pages/excerpts/index.astro';
import SavedPage from '../src/pages/saved.astro';
import { openPage, startHarness, type Harness } from './support';

// Finger-sized targets (44 CSS px) for the skip link, the attribution links on passage cards and the empty "My Commonplace"
// link, measured as hit areas: what a tap at each point actually reaches, not the size of the element's box.
const data = vi.hoisted(() => {
  const long = Array.from({ length: 3 }, (_, index) => `Paragraph ${index + 1}: ${'the quick brown fox jumps over the lazy dog and keeps on running. '.repeat(4)}`).join('\n\n');
  const id = (n: number) => `60000000-0000-4000-8000-00000000000${n}`;
  const excerpts = (['one', 'two', 'short'] as const).map((slug, index) => ({
    id: id(index + 1), slug, body: slug === 'short' ? 'Brief.' : long, authorName: 'A Writer', authorSlug: 'writer', authors: [{ slug: 'writer', name: 'A Writer' }],
    bookTitle: 'A Book', bookSlug: 'book', topicSlugs: [], publishedOrder: index,
  }));
  return { excerpts };
});

vi.mock('../src/server/supabase', () => ({ createPublicSupabaseClient: () => null, createRequestSupabaseClient: () => null }));
vi.mock('../src/server/excerpt-browser', () => ({
  loadExcerptBrowser: () => Promise.resolve({ query: { q: '', page: 1 }, options: { authors: [], books: [], topics: [] }, results: { items: data.excerpts, total: 3, page: 1, pages: 1 }, failed: false }),
}));

let harness: Harness;
beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (page: typeof SavedPage, path: string) => container.renderToString(page, { partial: false, locals: { showAdministration: false } as App.Locals, request: new Request(`http://harness${path}`) });
  const stub = '<!doctype html><title>stub</title><h1 id="stub">stub</h1>';
  harness = await startHarness({
    '/excerpts': await render(ExcerptsPage, '/excerpts'),
    '/saved': await render(SavedPage, '/saved'),
    '/authors/writer': stub, '/books/book': stub, '/excerpts/one': stub, '/excerpts/two': stub, '/excerpts/short': stub,
  });
}, 120_000);
afterAll(async () => { await harness?.close(); });

const WIDTHS = [320, 360] as const;
const phone = (width: number) => ({ viewport: { width, height: 740 }, hasTouch: true, isMobile: true });
type Opened = Awaited<ReturnType<typeof openPage>>['page'];

/**
 * Samples a grid of points over `height` pixels below the top of every box of the element and reports how many of them
 * reach the element itself, and the other controls (links, buttons) that receive the rest.
 */
const probe = (page: Opened, selector: string, height: number) => page.locator(selector).evaluateAll((elements, tall) => elements.map((element) => {
  element.scrollIntoView({ block: 'center' });
  const results: { own: number; total: number; stolenBy: string[]; width: number; boxHeight: number }[] = [];
  for (const box of element.getClientRects()) {
    let own = 0, total = 0;
    const stolen = new Set<string>();
    for (let y = 0.5; y < tall; y += 2) {
      for (let x = 0.5; x < box.width; x += Math.max(2, box.width / 8)) {
        const hit = document.elementFromPoint(box.left + x, box.top + y);
        total++;
        if (hit && element.contains(hit)) own++;
        else { const other = hit?.closest('a,button,summary,input,select'); if (other && other !== element) stolen.add(`${other.tagName.toLowerCase()} ${(other.textContent ?? '').trim().slice(0, 20)}`); }
      }
    }
    results.push({ own, total, stolenBy: [...stolen], width: box.width, boxHeight: box.height });
  }
  return results;
}), height);

const visit = async (width: number, path: string) => {
  const opened = await openPage(harness, path, phone(width));
  await opened.page.evaluate(() => document.fonts.ready.then(() => undefined));
  return opened;
};

describe('skip link', () => {
  for (const width of WIDTHS) {
    it(`is at least 44px high when focused, at ${width}px`, async () => {
      const { page, errors, close } = await visit(width, '/excerpts');
      await page.keyboard.press('Tab');
      const focused = page.locator('a.skip-link:focus');
      await focused.waitFor();
      const box = await focused.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(await focused.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none');
      expect(errors).toEqual([]);
      await close();
    });
  }
});

describe('attribution links on passage cards', () => {
  for (const width of WIDTHS) {
    it(`have a 44px hit area that no neighbouring control takes, at ${width}px`, async () => {
      const { page, errors, close } = await visit(width, '/excerpts');
      const links = await probe(page, '.public-passage__meta a', 44);
      // Three cards, each with an author and a book link.
      expect(links).toHaveLength(6);
      for (const [index, [box]] of links.entries()) {
        expect(box!.width, `link ${index} width`).toBeGreaterThanOrEqual(44);
        expect(box!.own, `link ${index} hit points (${box!.stolenBy.join(', ')})`).toBe(box!.total);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      expect(errors).toEqual([]);
      await close();
    });

    it(`keeps the area to its own card and leaves the See more control and the card link alone, at ${width}px`, async () => {
      const { page, close } = await visit(width, '/excerpts');
      const card = page.locator('[data-passage-card]').first();
      const edges = await card.evaluate((element) => {
        const link = element.querySelector<HTMLElement>('.public-passage__meta a')!;
        const toggle = element.querySelector<HTMLElement>('.preview-text__toggle')!;
        element.scrollIntoView({ block: 'center' });
        const box = link.getBoundingClientRect();
        const cardBox = element.getBoundingClientRect();
        const at = (x: number, y: number) => document.elementFromPoint(x, y);
        const toggleBox = toggle.getBoundingClientRect();
        return {
          // The 44px band is the link's; the area runs 26px below the line and stops there.
          lastInside: at(box.left + 4, box.top + 43)?.closest('a') === link,
          justBelow: at(box.left + 4, box.bottom + 28)?.closest('a') === link,
          // The area ends inside the card, above the next one.
          endsInCard: box.bottom + 26 <= cardBox.bottom,
          // The centre of the toggle still toggles; the point above the link is not the link.
          toggleCentre: at(toggleBox.left + toggleBox.width / 2, toggleBox.top + toggleBox.height / 2)?.closest('button') === toggle,
          aboveLink: at(box.left + 4, box.top - 3)?.closest('a') === link,
        };
      });
      expect(edges).toEqual({ lastInside: true, justBelow: false, endsInCard: true, toggleCentre: true, aboveLink: false });
      await close();
    });

    it(`opens the author or the book when the lower part of the area is tapped, at ${width}px`, async () => {
      for (const [selector, target] of [['.public-passage__meta span a', '/authors/writer'], ['.public-passage__meta cite a', '/books/book']] as const) {
        const { page, close } = await visit(width, '/excerpts');
        const link = page.locator(selector).first();
        await link.scrollIntoViewIfNeeded();
        const box = (await link.boundingBox())!;
        // 40px below the top of the line is outside the text but inside the 44px area.
        await Promise.all([page.waitForURL(`**${target}`), page.touchscreen.tap(box.x + 6, box.y + 40)]);
        await close();
      }
    });
  }

  // Known limitation: when a byline wraps onto several lines (several long names or a long title) the lines are only about
  // 24px apart, so each link keeps the 24px of its own line and the next line's link takes the rest. The area never reaches
  // another card and each point still belongs to exactly one link. Ordinary one-line bylines are checked above.
  it('keeps every line of an unusually long wrapped byline reachable, at 320px', async () => {
    const { page, close } = await visit(320, '/excerpts');
    await page.locator('.public-passage__meta').first().evaluate((meta) => {
      meta.innerHTML = '<span><a href="/authors/a">Alexandre Dumas père</a>, <a href="/authors/b">Jean-Baptiste Poquelin Molière</a>, <a href="/authors/c">Fyodor Mikhailovich Dostoevsky</a></span><cite><a href="/books/x">A Very Long Title of a Work in Several Volumes</a></cite>';
    });
    const reached = await page.locator('.public-passage__meta a').first().evaluate((first) => {
      const meta = first.closest('.public-passage__meta')!;
      meta.scrollIntoView({ block: 'center' });
      return [...meta.querySelectorAll('a')].flatMap((link) => [...link.getClientRects()].map((box) => {
        // The middle of each line, and a point 20px below its top, both belong to that line's own link or to the next line's.
        const middle = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('a');
        const lower = document.elementFromPoint(box.left + 2, box.top + 20)?.closest('a');
        return { middleIsOwn: middle === link, lowerIsALink: Boolean(lower) };
      }));
    });
    expect(reached.length).toBeGreaterThanOrEqual(4);
    expect(reached.every((line) => line.middleIsOwn && line.lowerIsALink)).toBe(true);
    await close();
  });
});

describe('"Find a passage" on an empty My Commonplace', () => {
  for (const width of WIDTHS) {
    it(`is at least 44px high with a full hit area, and opens the archive, at ${width}px`, async () => {
      const { page, errors, close } = await visit(width, '/saved');
      const link = page.locator('[data-saved-empty] > a');
      await link.waitFor({ state: 'visible' });
      const box = (await link.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      const [boxes] = await probe(page, '[data-saved-empty] > a', 44);
      const area = boxes![0]!;
      expect(area.own, `hit points (${area.stolenBy.join(', ')})`).toBe(area.total);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      await Promise.all([page.waitForURL('**/excerpts'), page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 3)]);
      expect(errors).toEqual([]);
      await close();
    });
  }
});
