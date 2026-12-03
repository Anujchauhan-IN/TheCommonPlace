import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import SettingsPage from '../src/pages/admin/settings.astro';
import { openPage, startHarness, type Harness } from './support';

vi.mock('../src/server/supabase', () => ({ createRequestSupabaseClient: () => ({}), createPublicSupabaseClient: () => null }));
vi.mock('../src/server/site-settings-admin', async (original) => ({
  ...await original<typeof import('../src/server/site-settings-admin')>(),
  loadAdminSettings: () => Promise.resolve({ general: { brand: 'unbroken'.repeat(12), description: 'Description', footer_text: '', contact_email: '', revision: 5 }, pages: {} }),
}));

const PATH = '/admin/settings';
const locals = { showAdministration: true, administratorId: '60000000-0000-4000-8000-000000000000' } as App.Locals;
let harness: Harness;

beforeAll(async () => {
  const container = await AstroContainer.create();
  harness = await startHarness({ [PATH]: await container.renderToString(SettingsPage, { partial: false, locals, request: new Request('http://harness/admin/settings') }) });
});
afterAll(async () => { await harness?.close(); });

describe('site settings editor', () => {
  it('fits a narrow screen and saves only after confirmation', async () => {
    const { page, errors, posts, submit, close } = await openPage(harness, PATH, { viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true });
    await page.evaluate("document.querySelector('.settings-form').setAttribute('action', location.pathname)");
    expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(320);
    const save = page.getByRole('button', { name: 'Save', exact: true });
    const dialog = page.locator('dialog.confirm-dialog[open]');
    await page.locator('input[name="contact_email"]').fill('editor@example.org');
    await save.tap();
    await dialog.locator('[data-cancel]').tap();
    expect(posts).toHaveLength(0);
    await save.tap();
    await submit(() => dialog.locator('[data-confirm]').tap());
    expect(Object.fromEntries(posts[0] ?? [])).toMatchObject({ op: 'save', confirmed: 'yes', revision: '5', contact_email: 'editor@example.org' });
    expect(errors).toEqual([]);
    await close();
  });
});
