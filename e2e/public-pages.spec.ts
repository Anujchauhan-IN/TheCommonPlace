import { expect, test } from '@playwright/test';

for (const route of ['/excerpts', '/authors', '/books', '/topics']) {
  test(route + ' renders without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto(route);
    // Scoped to the page: the development toolbar has its own headings outside it.
    await expect(page.getByRole('main').locator('h1')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  });
}

test('homepage destinations and detail relationships resolve', async ({ page }) => {
  await page.goto('/excerpts/where-i-lived-and-what-i-lived-for');
  await expect(page.getByRole('heading', { name: 'To live deliberately' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Henry David Thoreau' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Walden' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nature' })).toBeVisible();
});

test('unknown detail URLs return useful 404 content', async ({ page }) => {
  const response = await page.goto('/authors/not-a-real-author');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Author not found' })).toBeVisible();
});

test('public pages do not scroll sideways at 320px with doubled text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  for (const route of ['/', '/excerpts', '/authors', '/books', '/topics', '/books/walden', '/authors/emily-dickinson', '/search', '/saved', '/about', '/contact']) {
    await page.goto(route);
    await page.locator('html').evaluate((element) => { element.style.fontSize = '36px'; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), route).toBe(0);
  }
});
