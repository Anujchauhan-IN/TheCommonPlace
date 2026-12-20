import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// The made-up account of fake-supabase.mjs. Nothing here is a real credential.
const EMAIL = 'admin@example.test';
const PASSWORD = 'Correct-horse-battery-9!';
const NEW_PASSWORD = 'Another-long-passphrase-7?';
const CONTROL = 'http://127.0.0.1:4330';
const TWELVE_HOURS = 12 * 60 * 60;

interface Control { calls: string[]; blocked: string[]; mail: { redirectTo: string; token: string }[]; adminSessions: { ended: boolean }[] }
async function control(path = '/state'): Promise<Control> {
  const reply = await fetch(`${CONTROL}${path}`);
  const body: Control = await reply.json();
  return body;
}

test.beforeEach(async () => { await control('/reset'); });
// The stand-in refuses outside requests; a test must not have needed one.
test.afterEach(async () => { expect((await control()).blocked).toEqual([]); });

const authCookies = async (context: BrowserContext) => (await context.cookies()).filter((cookie) => /^sb-.*-auth-token(\.\d+)?$/.test(cookie.name) && cookie.value !== '');
const alert = (page: Page) => page.getByRole('alert');

async function enterPassword(page: Page, password = PASSWORD, email = EMAIL) {
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
}
async function enterCode(page: Page, code: string, button = 'Verify and enter') {
  await page.getByLabel('Authenticator code').fill(code);
  await page.getByRole('button', { name: button }).click();
}
async function signIn(page: Page) {
  await enterPassword(page);
  await expect(page).toHaveURL(/\/admin\/mfa$/);
  await enterCode(page, '123456');
  await expect(page).toHaveURL(/\/admin$/);
}

test.describe('password step', () => {
  for (const [label, email, password] of [['a wrong password', EMAIL, 'Wrong-password-1!'], ['an unknown address', 'someone@example.test', PASSWORD]] as const) {
    test(`refuses ${label} with one message and no session`, async ({ page, context }) => {
      await enterPassword(page, password, email);
      await expect(alert(page)).toHaveText('Invalid administrator credentials.');
      await expect(page.locator('main')).not.toContainText(/diagnostic|HTTP \d|invalid_credentials|AuthApiError/i);
      expect(await authCookies(context)).toEqual([]);
      await page.goto('/admin');
      await expect(page).toHaveURL(/\/admin\/login$/);
    });
  }

  test('does not open administration before the second factor', async ({ page }) => {
    await enterPassword(page);
    await expect(page).toHaveURL(/\/admin\/mfa$/);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/mfa$/);
    expect((await control()).adminSessions).toEqual([]);
  });
});

test.describe('second factor', () => {
  test('refuses a wrong code and accepts the right one afterwards', async ({ page }) => {
    await enterPassword(page);
    await enterCode(page, '000000');
    await expect(alert(page)).toContainText('The authenticator code was not accepted.');
    expect((await control()).adminSessions).toEqual([]);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/mfa$/);
    await enterCode(page, '123456');
    await expect(page).toHaveURL(/\/admin$/);
    expect((await control()).adminSessions).toEqual([{ ended: false }]);
  });
});

test.describe('session', () => {
  test('keeps the sign-in in cookies that scripts cannot read, for at most twelve hours', async ({ page, context }) => {
    await signIn(page);
    const cookies = await authCookies(context);
    expect(cookies.length).toBeGreaterThan(0);
    const now = Date.now() / 1000;
    for (const cookie of cookies) {
      // Secure is off only because this test server speaks plain http; tests/admin-session-cookies.test.ts covers production.
      expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', secure: false });
      expect(cookie.expires - now).toBeGreaterThan(TWELVE_HOURS - 600);
      expect(cookie.expires - now).toBeLessThanOrEqual(TWELVE_HOURS + 5);
    }
    expect(await page.evaluate(() => document.cookie)).not.toContain('sb-');
  });

  test('survives a reload and a second tab', async ({ page, context }) => {
    await signIn(page);
    await page.reload();
    await expect(page).toHaveURL(/\/admin$/);
    const second = await context.newPage();
    await second.goto('/admin');
    await expect(second).toHaveURL(/\/admin$/);
  });

  test('is refreshed when the access token is about to expire', async ({ page, context }) => {
    // Shorter than the library's refresh margin, so every request refreshes.
    await control('/access-ttl?seconds=30');
    await signIn(page);
    const before = (await authCookies(context)).map((cookie) => cookie.value).join();
    await page.reload();
    await expect(page).toHaveURL(/\/admin$/);
    expect((await control()).calls).toContain('POST /auth/v1/token?grant_type=refresh_token');
    const after = await authCookies(context);
    expect(after.map((cookie) => cookie.value).join()).not.toBe(before);
    expect(after.every((cookie) => cookie.httpOnly && cookie.sameSite === 'Lax')).toBe(true);
  });

  test('stops when the administrator session has ended, and cannot be revived with the same sign-in', async ({ page }) => {
    await signIn(page);
    await control('/end-admin-sessions');
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
    await page.goto('/admin/mfa');
    await enterCode(page, '123456');
    await expect(page).toHaveURL(/\/admin\/login$/);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
  });

  test('stops when the service no longer accepts the sign-in', async ({ page, context }) => {
    await signIn(page);
    await control('/revoke-sessions');
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
    expect(await authCookies(context)).toEqual([]);
  });
});

test.describe('sign-out', () => {
  test('ends both sessions and removes the sign-in cookies', async ({ page, context }) => {
    await signIn(page);
    await page.getByRole('button', { name: 'Sign out' }).filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect.poll(() => authCookies(context)).toEqual([]);
    const seen = await control();
    expect(seen.calls).toContain('POST /auth/v1/logout');
    expect(seen.adminSessions).toEqual([{ ended: true }]);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login$/);
  });

  test('is refused without the form token', async ({ page, baseURL }) => {
    await signIn(page);
    const response = await page.request.post('/admin/logout', { headers: { origin: baseURL! }, form: { csrf: 'forged' } });
    expect(response.status()).toBe(403);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin$/);
  });
});

test.describe('password recovery', () => {
  async function requestLink(page: Page, email = EMAIL) {
    await page.goto('/admin/recover');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send recovery link' }).click();
    await expect(page.getByText('If that address belongs to an administrator account')).toBeVisible();
  }
  // The documented template: {{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery
  const link = (mail: { redirectTo: string; token: string }) => `${mail.redirectTo}?token_hash=${mail.token}&type=recovery`;

  test('asks for the callback on this site and answers the same for any address', async ({ page, baseURL }) => {
    await requestLink(page, 'someone@example.test');
    expect((await control()).mail).toEqual([]);
    await requestLink(page);
    expect((await control()).mail.map((mail) => mail.redirectTo)).toEqual([`${baseURL}/admin/recovery/callback`]);
  });

  test('takes the token out of the address, then needs the authenticator before a new password', async ({ page, context }) => {
    await requestLink(page);
    const mail = (await control()).mail[0]!;
    await page.goto(link(mail));
    await expect(page).toHaveURL(/\/admin\/recovery\/callback$/);
    const held = (await context.cookies()).find((cookie) => cookie.name === 'commonplace_recovery_token');
    expect(held).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/admin/recovery/callback' });
    // Opening the link alone uses nothing up: an email scanner that follows it does not spend the token.
    expect((await control()).calls).not.toContain('POST /auth/v1/verify');

    await page.getByRole('button', { name: 'Continue recovery' }).click();
    await expect(page).toHaveURL(/\/admin\/recovery\/verify$/);
    await page.goto('/admin/recovery/reset');
    await expect(page).not.toHaveURL(/\/admin\/recovery\/reset$/);

    await page.goto('/admin/recovery/verify');
    await enterCode(page, '000000', 'Verify authenticator');
    await expect(alert(page)).toContainText('The authenticator code was not accepted.');
    await enterCode(page, '123456', 'Verify authenticator');
    await expect(page).toHaveURL(/\/admin\/recovery\/reset$/);

    await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel('Confirm new password').fill(`${NEW_PASSWORD}x`);
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(alert(page)).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page).toHaveURL(/\/admin\/login\?reset=success$/);
    await expect.poll(() => authCookies(context)).toEqual([]);

    await enterPassword(page, PASSWORD);
    await expect(alert(page)).toHaveText('Invalid administrator credentials.');
    await enterPassword(page, NEW_PASSWORD);
    await expect(page).toHaveURL(/\/admin\/mfa$/);
  });

  test('refuses a link used twice', async ({ page }) => {
    await requestLink(page);
    const mail = (await control()).mail[0]!;
    await page.goto(link(mail));
    await page.getByRole('button', { name: 'Continue recovery' }).click();
    await expect(page).toHaveURL(/\/admin\/recovery\/verify$/);
    await page.context().clearCookies();
    await page.goto(link(mail));
    await page.getByRole('button', { name: 'Continue recovery' }).click();
    await expect(alert(page)).toContainText('invalid, expired or has already been used');
  });

  test('refuses an unknown or incomplete link without signing in', async ({ page, context }) => {
    await page.goto('/admin/recovery/callback?token_hash=recoveryneverissued0000000000&type=recovery');
    await page.getByRole('button', { name: 'Continue recovery' }).click();
    await expect(alert(page)).toContainText('invalid, expired or has already been used');
    await page.goto('/admin/recovery/callback?token_hash=recoveryneverissued0000000000');
    await expect(page).toHaveURL(/\?invalid=1$/);
    expect(await authCookies(context)).toEqual([]);
  });
});
