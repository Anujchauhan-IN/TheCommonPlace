/** Manual sign-in and MFA, then an owner-only session file. Nothing typed or received here is printed or stored besides that file. */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { launchChromium } from '../support.ts';
import { Refused, SESSION_FILE, targetOrigin } from './config.ts';
import { forgetSession, loadSession, openAuthenticated, requireServer, saveSession, sessionIsValid, VIEWPORT } from './session.ts';

function ask(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({ write(chunk: Buffer, _encoding, done) { if (!muted) process.stdout.write(chunk); done(); } });
  const reader = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    reader.question(question, (answer) => { reader.close(); if (hidden) process.stdout.write('\n'); resolve(answer.trim()); });
    muted = hidden;
  });
}

async function capture(headed: boolean): Promise<void> {
  if (!headed && !process.stdin.isTTY) throw new Refused('Run this in an interactive terminal; the password and code are typed there.');
  const browser = await launchChromium(!headed);
  try {
    const context = await browser.newContext(headed ? {} : VIEWPORT);
    const page = await context.newPage();
    await page.goto(`${targetOrigin()}/admin/login`);
    if (headed) {
      console.log('Sign in and complete MFA in the browser window (5 minutes).');
      await page.waitForURL((url) => url.pathname === '/admin', { timeout: 300_000 });
    } else {
      const email = await ask('Administrator email: ');
      const password = await ask('Password (hidden): ', true);
      // Errors from filling fields can quote the typed value, so they are replaced.
      try {
        await page.fill('input[name="email"]', email);
        await page.fill('input[name="password"]', password);
        await Promise.all([page.waitForURL((url) => url.pathname === '/admin/mfa', { timeout: 60_000 }), page.click('button[type="submit"]')]);
      } catch { throw new Refused('Sign-in did not reach the MFA step. Check the email, password and connection.'); }
      const code = await ask('Authenticator code: ', true);
      try {
        await page.fill('input[name="code"]', code);
        await Promise.all([page.waitForURL((url) => url.pathname === '/admin', { timeout: 60_000 }), page.getByRole('button', { name: 'Verify and enter' }).click()]);
      } catch { throw new Refused('MFA was not accepted. Wait for a new code and try again.'); }
    }
    if (!await sessionIsValid(page)) throw new Refused('The application did not accept the new session.');
    await saveSession(context);
    console.log(`Session saved to ${SESSION_FILE} (owner-only, git-ignored). It is a credential: remove it with \`npm run e2e:session -- --logout\`.`);
  } finally { await browser.close(); }
}

async function main(argument: string | undefined): Promise<void> {
  await requireServer();
  if (argument === '--logout') {
    const browser = await launchChromium();
    try {
      loadSession();
      const session = await openAuthenticated(browser);
      await session.page.goto(`${targetOrigin()}/admin`);
      // Signing out through the application revokes the session; deleting the file alone would not.
      await session.page.locator('form[action="/admin/logout"] button').last().evaluate((button: HTMLElement) => button.click());
      await session.page.waitForURL((url) => url.pathname.startsWith('/admin/login') || url.pathname === '/');
      await session.context.close();
      console.log('Signed out.');
    } catch { console.log('The saved session was not active.'); }
    finally { forgetSession(); await browser.close(); console.log('Session file removed.'); }
    return;
  }
  if (argument === '--status') {
    const browser = await launchChromium();
    try { const session = await openAuthenticated(browser); await session.close(); console.log('The saved session is valid.'); }
    finally { await browser.close(); }
    return;
  }
  await capture(argument === '--headed');
}

await main(process.argv[2]).catch((error: unknown) => {
  console.error(error instanceof Refused ? error.message : 'Session setup failed. No credential was stored or printed.');
  process.exitCode = 1;
});
