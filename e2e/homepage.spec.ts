import { expect, test } from '@playwright/test';

test('renders the complete editorial homepage without passage metadata', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('The Commonplace');
  await expect(page.getByRole('link', { name: 'The Commonplace home' })).toBeVisible();

  for (const heading of [
    'Featured passage',
    'A longer reading',
    'Author spotlight',
    'From the bookshelf',
    'Recently added',
  ]) {
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  }

  await expect(page.locator('.recent-list > li')).toHaveCount(10);
  await expect(page.locator('.passage-link > a')).toHaveCount(15);
  await expect(page.locator('.long-reading__link')).toHaveCount(1);
  await expect(page.locator('.featured-passage .opening-quote')).toHaveText('“');
  await expect(page.getByText('Open passage', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Beyond Good and Evil', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Walden', { exact: true })).toHaveCount(0);
  await expect(page.getByText('1830–1886', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Emily Dickinson' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Essays: First Series' })).toBeVisible();
});

test('has no horizontal overflow at required responsive widths', async ({ page }) => {
  for (const width of [320, 360, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow, `horizontal overflow at ${width}px`).toBe(false);
  }
});

test('supports accessible narrow navigation and explicit theme selection', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/');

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
  await expect(page.locator('.site-header')).toHaveCSS('color', 'rgb(242, 245, 242)');
});

test('does not duplicate primary navigation inside the desktop menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.getByLabel('Open menu').click();
  await expect(page.locator('.mobile-tabbar')).toBeHidden();
  await expect(page.locator('.site-menu').getByRole('link', { name: 'Excerpts' })).toHaveCount(0);
  await expect(page.locator('.primary-nav').getByRole('link', { name: 'Excerpts' })).toBeVisible();
});
