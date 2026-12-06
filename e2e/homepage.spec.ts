import { expect, test } from '@playwright/test';

test('renders the complete editorial homepage without passage metadata', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('The Commonplace');
  // querySelectorAll covers the whole page but not the development toolbar's shadow roots.
  expect(await page.evaluate(() => document.querySelectorAll('h1').length)).toBe(1);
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
  // The spotlight's own link to the author; passage links also carry the name.
  await expect(page.locator('a.identity-banner[href="/authors/emily-dickinson"]')).toHaveAccessibleName(/Emily Dickinson/);
  await expect(page.locator('a.identity-banner[href="/authors/emily-dickinson"]')).toBeVisible();
  // A screen reader must hear each passage, not a label that replaces it.
  for (const card of await page.locator('[data-passage-card]').all()) {
    const link = card.locator('a.passage-card__link');
    const passage = (await card.locator('.passage-text p').first().textContent() ?? '').trim().slice(0, 30);
    expect((await link.ariaSnapshot()).replace(/\\"/g, '"'), passage).toContain(passage.slice(0, 15));
    await expect(link).not.toHaveAttribute('aria-label');
  }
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
  // The backdrop is also named "Close menu", so the toggle is addressed directly.
  const menuToggle = page.locator('.site-header .site-menu__toggle');
  await expect(menuToggle).toHaveAccessibleName('Close menu');
  await expect(menuToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'My Commonplace' })).toBeVisible();
  expect(await page.locator('.site-header').boundingBox()).toEqual(headerBoxBefore);

  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Open menu')).toBeFocused();
  await expect(page.getByLabel('Open menu')).toHaveAttribute('aria-expanded', 'false');

  await page.getByLabel('Open menu').click();
  // A tap outside the panel: the backdrop takes it, closes the menu and nothing underneath is activated.
  const panel = (await page.locator('.site-menu__panel').boundingBox())!;
  expect(panel.x).toBeGreaterThan(4);
  await page.mouse.click(4, 400);
  await expect(page.getByLabel('Open menu')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.site-menu__panel')).toBeHidden();
  await expect(page).toHaveURL('/');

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
