/** Manual sign-in and MFA, then an owner-only session file. Nothing typed or received here is printed or stored besides that file. */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { launchChromium } from '../support.ts';
import { verifyDirectAccess, verifyRoutesRefused } from './access.ts';
import { Refused, SECOND_SESSION_FILE, SESSION_FILE, targetOrigin } from './config.ts';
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

async function capture(headed: boolean, verify = false, file = SESSION_FILE): Promise<void> {
  if (verify && headed) throw new Refused('--verify-access uses the terminal prompts.');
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
        await Promise.all([page.waitForURL((url) => url.pathname === '/admin/mfa', { timeout: 60_000 }), page.click('.admin-auth button[type="submit"]')]);
      } catch { throw new Refused('Sign-in did not reach the MFA step. Check the email, password and connection.'); }
      if (verify) {
        // Password only (AAL1): taken before the authenticator code is entered.
        const routes = await verifyRoutesRefused(context, 'administrator AAL1');
        const direct = await verifyDirectAccess(context, 'PHASE03_ADMIN_AAL1_JWT');
        if (!routes || !direct) process.exitCode = 1;
      }
      const code = await ask('Authenticator code: ', true);
      try {
        await page.fill('input[name="code"]', code);
        await Promise.all([page.waitForURL((url) => url.pathname === '/admin', { timeout: 60_000 }), page.getByRole('button', { name: 'Verify and enter' }).click()]);
      } catch { throw new Refused('MFA was not accepted. Wait for a new code and try again.'); }
    }
    if (!await sessionIsValid(page)) throw new Refused('The application did not accept the new session.');
    if (verify && !await verifyDirectAccess(context, 'PHASE03_ADMIN_AAL2_JWT')) process.exitCode = 1;
    await saveSession(context, file);
    console.log(`Session saved to ${file} (owner-only, git-ignored). It is a credential: remove it with \`npm run e2e:session -- --logout\`.`);
  } finally { await browser.close(); }
}

/** A signed-in account without administrator membership. Nothing about it is saved. */
async function nonAdmin(): Promise<void> {
  if (!process.stdin.isTTY) throw new Refused('Run this in an interactive terminal; the password is typed there.');
  const browser = await launchChromium();
  try {
    const context = await browser.newContext(VIEWPORT);
    const page = await context.newPage();
    await page.goto(`${targetOrigin()}/admin/login`);
    const email = await ask('Temporary non-administrator email: ');
    const password = await ask('Password (hidden): ', true);
    try {
      await page.fill('input[name="email"]', email);
      await page.fill('input[name="password"]', password);
      await Promise.all([page.waitForURL((url) => url.pathname !== '/admin/login', { timeout: 60_000 }), page.click('.admin-auth button[type="submit"]')]);
    } catch { throw new Refused('Sign-in was not accepted. Check the email, password and connection.'); }
    const routes = await verifyRoutesRefused(context, 'non-administrator');
    const direct = await verifyDirectAccess(context, 'PHASE03_NON_ADMIN_JWT');
    if (!routes || !direct) process.exitCode = 1;
    console.log('Delete the temporary user in the Supabase Dashboard now.');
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
  if (argument === '--non-admin') { await nonAdmin(); return; }
  // A second, separate sign-in for checks that need two sessions at once.
  await capture(argument === '--headed', argument === '--verify-access', argument === '--second' ? SECOND_SESSION_FILE : SESSION_FILE);
}

await main(process.argv[2]).catch((error: unknown) => {
  console.error(error instanceof Refused ? error.message : 'Session setup failed. No credential was stored or printed.');
  process.exitCode = 1;
});
