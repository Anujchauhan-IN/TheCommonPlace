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
  await expect(page.locator('.excerpt-container')).toHaveCount(17);
  await expect(page.getByRole('link', { name: 'Freedom' })).toHaveClass(/topic-label/);
  await expect(page.getByRole('link', { name: 'Explore author' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Explore book' })).toBeVisible();
});

test('supports accessible narrow navigation and explicit theme selection', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);

  const toggle = page.getByLabel('Open menu');
  const headerBoxBefore = await page.locator('.site-header').boundingBox();
  await toggle.click();
  await expect(page.getByLabel('Close menu')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'My Commonplace' })).toBeVisible();
  expect(await page.locator('.site-header').boundingBox()).toEqual(headerBoxBefore);

  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Open menu')).toBeFocused();
  await expect(page.getByLabel('Open menu')).toHaveAttribute('aria-expanded', 'false');

  await page.getByLabel('Open menu').click();
  await page.locator('main').click({ position: { x: 4, y: 4 } });
  await expect(page.getByLabel('Open menu')).toHaveAttribute('aria-expanded', 'false');

  await page.getByLabel('Open menu').click();
  await page.getByRole('button', { name: 'Use dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('does not duplicate primary navigation inside the desktop menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.getByLabel('Open menu').click();
  await expect(page.locator('.site-menu .menu-primary')).toBeHidden();
  await expect(page.locator('.primary-nav').getByRole('link', { name: 'Excerpts' })).toBeVisible();
});
