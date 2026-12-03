import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import HomepageSections from '../src/components/HomepageSections.astro';
import type { HomepageContent } from '../src/lib/homepage-repository';
import { openPage, startHarness, type Harness } from './support';

const passage = (n: number) => ({ slug: `p${n}`, body: `Passage ${n}`, author: 'Author', work: 'Work' });
const section = (numbers: number[], next?: string): HomepageContent => [{ key: 'recent', heading: 'Recently added', passages: numbers.map(passage), hasMore: Boolean(next), ...(next ? { next } : {}) }];
let harness: Harness;
let second = '';
let third = '';

beforeAll(async () => {
  const container = await AstroContainer.create();
  const render = (content: HomepageContent) => container.renderToString(HomepageSections, { props: { content, loadMore: true } });
  const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main>${body}</main></body></html>`;
  second = page(`<div data-recent-batch>${(await render(section([3, 4], 'cursor-two'))).replace(/<script[\s\S]*?<\/script>/g, '')}</div>`);
  third = page(`<div data-recent-batch>${(await render(section([5]))).replace(/<script[\s\S]*?<\/script>/g, '')}</div>`);
  harness = await startHarness({ '/': page(await render(section([1, 2], 'cursor-one'))) });
});
afterAll(async () => { await harness?.close(); });

describe('load more on the homepage', () => {
  it('appends older passages in place until none remain', async () => {
    const { page, errors, close } = await openPage(harness, '/', { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    await page.route('**/?before=*', (route) => route.fulfill({ contentType: 'text/html', body: route.request().url().endsWith('cursor-one') ? second : third }));
    const items = page.locator('.recent-list > li');
    await page.getByRole('link', { name: 'Load more' }).click();
    await page.getByText('2 more passages loaded.').waitFor({ state: 'attached' });
    expect(await items.count()).toBe(4);
    expect(await page.evaluate('document.activeElement.getAttribute("href")')).toBe('/excerpts/p3');
    expect(await page.getByRole('link', { name: 'Load more' }).getAttribute('href')).toBe('/?before=cursor-two');
    expect(new URL(page.url()).search).toBe('');
    await page.getByRole('link', { name: 'Load more' }).click();
    await page.getByText('1 more passage loaded.').waitFor({ state: 'attached' });
    expect(await items.count()).toBe(5);
    expect(await page.getByRole('link', { name: 'Load more' }).count()).toBe(0);
    expect(errors).toEqual([]);
    await close();
  });

  it('is an ordinary link without JavaScript', async () => {
    const { page, close } = await openPage(harness, '/', { viewport: { width: 320, height: 640 }, javaScriptEnabled: false });
    await Promise.all([page.waitForURL(/before=cursor-one/), page.getByRole('link', { name: 'Load more' }).click()]);
    await close();
  });
});
