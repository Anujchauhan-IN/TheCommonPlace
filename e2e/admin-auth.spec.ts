import { expect, test } from '@playwright/test';

test('administrator login controls are visible and responsive in both themes', async ({ page }) => {
  for (const width of [320, 360, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/admin/login');

    for (const theme of ['light', 'dark']) {
      await page.locator('html').evaluate((element, selectedTheme) => {
        element.dataset.theme = selectedTheme;
      }, theme);

      const input = page.getByLabel('Email');
      const button = page.getByRole('button', { name: 'Continue' });
      await expect(input).toHaveCSS('border-top-width', '1px');
      await expect(input).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(button).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);

      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(hasHorizontalOverflow, `horizontal overflow at ${width}px in ${theme} mode`).toBe(false);
    }
  }

  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/admin/login');
  await page.locator('html').evaluate((element) => {
    element.style.fontSize = '36px';
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
    'horizontal overflow with a 200% root font-size proxy',
  ).toBe(false);
});
