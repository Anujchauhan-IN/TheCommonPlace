import { expect, test } from '@playwright/test';

test('administrator recovery pages are responsive and do not expose signup', async ({ page }) => {
  for (const width of [320, 360, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/admin/recover');
    await expect(page.getByRole('heading', { name: 'Recover administrator password' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send recovery link' })).toHaveCSS('min-height', '44px');
    await expect(page.getByText(/sign up|register/i)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  }
});

test('invalid recovery links use one safe state', async ({ page }) => {
  await page.goto('/admin/recovery/callback?token_hash=invalid&type=recovery');
  await expect(page).toHaveURL(/\/admin\/recovery\/callback\?invalid=1$/);
  await expect(page.getByRole('alert')).toContainText('invalid, expired or has already been used');
});
