import { expect, test } from '@playwright/test';

test('renders the complete editorial homepage', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('The Commonplace');
  await expect(page.getByRole('link', { name: 'The Commonplace home' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Featured passage' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'A longer reading' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'On a subject' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Author spotlight' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'From the bookshelf' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recently added' })).toBeVisible();
  await expect(page.locator('.recent-list > li')).toHaveCount(10);
});

test('supports narrow navigation and explicit theme selection', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);

  await page.getByLabel('Open menu').click();
  await expect(page.getByRole('link', { name: 'My Commonplace' })).toBeVisible();
  await page.getByRole('button', { name: 'Use dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
