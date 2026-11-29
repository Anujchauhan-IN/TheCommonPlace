import { expect, test } from '@playwright/test';

test('serves the Phase 00 foundation page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('The Commonplace');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Commonplace');
});
