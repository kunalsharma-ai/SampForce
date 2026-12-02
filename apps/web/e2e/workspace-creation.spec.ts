import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { createWorkspaceInPage, legacyInvite, signUp, workspaceAction } from './helpers';

const ORIGIN = { origin: 'http://localhost:3000' };
/** Set PREVIEW_DIR to save screenshots of each screen (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string, fullPage = false) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

/**
 * Settings > Workspaces is the one place to create workspaces (ADR 0112): Manager or Executive, never Super. The
 * person's details, the workspace and everything it may use go on one page; the invitation link is shown once, and a
 * new one can be made from the workspace's Actions when it is lost.
 */
test('creates a Manager Workspace with everything, refuses a taken email, and makes a new link', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Creation Traders');
  const rahulEmail = `rahul.${Date.now()}@example.com`;
  const north = await page.request.post('/api/v1/workspaces', { data: { level: 'MANAGER', name: 'North India', person: { inviteEmail: rahulEmail, name: 'Rahul Sharma' } }, headers: ORIGIN });
  expect(north.ok(), await north.text()).toBe(true);

  // The old Team Management address lands here, and the menu says Workspaces.
  await page.goto('/app/team');
  await expect(page).toHaveURL(/\/app\/settings\/workspaces/);
  const section = page.locator('[data-create-workspace]');
  // Only Manager and Executive: never Super, and no other kinds.
  await expect(section.locator('[data-create-type]')).toHaveCount(2);
  await expect(section.locator('[data-create-type="SUPER"]')).toHaveCount(0);
  await expect(section.locator('[data-create-type="HR"]')).toHaveCount(0);
  await expect(section.getByRole('radio', { name: /^Super Workspace/ })).toHaveCount(0);
  await expect(page.getByText(/Job role|Sales Representative|Viewer/)).toHaveCount(0);
  await axe(page);
  await shot(page, '01-workspaces-create-section', true);

  // Manager: the person, the workspace and the permissions on one page.
  await section.locator('[data-create-type="MANAGER"]').click();
  const form = section.locator('[data-create-form]');
  await expect(form.getByRole('heading', { name: '1. The person' })).toBeVisible();
  await expect(form.getByRole('heading', { name: '2. The workspace' })).toBeVisible();
  await expect(form.getByRole('heading', { name: '3. What it may use and do' })).toBeVisible();
  await expect(form.getByRole('textbox', { name: 'Designation' })).toHaveAttribute('placeholder', 'Sales Manager');
  await form.getByLabel('Work email').fill(rahulEmail);
  await expect(form.getByText('This email already has a pending invitation to North India. Withdraw that invitation first.')).toBeVisible();
  const meera = `meera.${Date.now()}@example.com`;
  await form.getByLabel('Full name').fill('Meera Kapoor');
  await form.getByLabel('Work email').fill(meera);
  await expect(form.getByText('This email is free to use.')).toBeVisible();
  await form.getByLabel('Workspace name').fill('People Team');
  await form.getByRole('button', { name: 'Give everything allowed' }).click();
  await axe(page);
  await shot(page, '02-manager-form-everything', true);
  await form.getByRole('button', { name: 'Create workspace' }).click();
  const done = section.locator('[data-workspace-created]');
  await expect(done).toBeVisible();
  const firstLink = await done.getByLabel('Invitation link').inputValue();
  expect(firstLink).toContain('/invite/');
  await shot(page, '03-created-with-link');
  await done.getByRole('button', { name: 'Done' }).click();

  const row = page.locator('[data-workspace="People Team"]');
  await expect(row).toContainText('Manager Workspace');
  await expect(row).toContainText('Sales Manager');

  // A lost link: a new one replaces it, and the old one stops working.
  await workspaceAction(page, 'People Team', 'New invitation link');
  const dialog = page.locator('[data-invite-dialog]');
  await expect(dialog).toContainText(`${meera} was invited and has not joined yet.`);
  await dialog.getByRole('button', { name: 'Make a new link' }).click();
  const secondLink = await dialog.locator('[data-invite-link]').getByLabel('Invitation link').inputValue();
  expect(secondLink).not.toBe(firstLink);
  await axe(page);
  await shot(page, '04-new-invitation-link');
  await dialog.getByRole('button', { name: 'Done' }).click();
  const anon = await browser.newContext();
  const old = await anon.request.get(`http://localhost:3000/api/v1/auth/invitations/${firstLink.split('/invite/')[1]}`);
  expect(old.ok()).toBe(false);

  // The person joins with the new link as Sales Manager, and gets what the workspace was given.
  const invitee = await anon.newPage();
  await invitee.goto(`/invite/${secondLink.split('/invite/')[1]}`);
  await expect(invitee.getByText(/You were invited as Sales Manager/)).toBeVisible();
  await invitee.getByLabel('Choose a password').fill('a-long-password-1');
  await invitee.getByRole('button', { name: /^Join / }).click();
  await expect(invitee).toHaveURL(/\/app/);
  const me = await (await invitee.request.get('/api/v1/auth/me')).json();
  expect(me.permissions).toContain('members:manage');
  expect(me.permissions).not.toContain('billing:manage');
  await anon.close();
});

test('Super Workspace people from before the rule move into a workspace; Super is never invitable', async ({ page, playwright }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Legacy Traders');
  // Inviting into the Super Workspace is refused.
  const refused = await page.request.post('/api/v1/tenants/current/invitations', { data: { email: `x.${Date.now()}@example.com`, roleKey: 'sales_rep' }, headers: ORIGIN });
  expect(refused.status()).toBe(403);
  expect(JSON.stringify(await refused.json())).toContain('SUPER_WORKSPACE_ONE_PERSON');

  // Someone who joined the Super Workspace before the rule.
  const email = `old.${Date.now()}@example.com`;
  const inv = await legacyInvite(page, email);
  const other = await playwright.request.newContext({ baseURL: 'http://localhost:3000', extraHTTPHeaders: ORIGIN });
  const res = await other.post('/api/v1/auth/invitations/accept', { data: { token: inv.inviteUrl.split('/invite/')[1], name: 'Old Hand', password: 'a-long-password-1' } });
  expect(res.ok(), await res.text()).toBe(true);
  await other.dispose();

  await page.goto('/app/settings/workspaces');
  const card = page.locator('[data-super-people]');
  await expect(card).toBeVisible();
  await expect(card.locator(`[data-super-person="${email}"]`)).toContainText('Old Hand');
  await axe(page);
  await shot(page, '05-people-still-in-super', true);

  // Create a workspace for them: an Executive Workspace with the person moved, not invited.
  await card.locator(`[data-super-person="${email}"]`).getByRole('button', { name: 'Create a workspace for them' }).click();
  const section = page.locator('[data-create-workspace]');
  await section.locator('[data-create-type="EXECUTIVE"]').click();
  await expect(section.locator('[data-create-form]')).toContainText('Old Hand');
  await section.locator('[data-create-form]').getByRole('button', { name: 'Create workspace' }).click();
  await expect(section.locator('[data-workspace-created]')).toBeVisible();
  await section.locator('[data-workspace-created]').getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('[data-super-people]')).toHaveCount(0);
  await expect(page.locator('[data-level="EXECUTIVE"]')).toContainText(email);
  await shot(page, '06-moved-into-executive', true);
});

test('a manager creates Executive Workspaces in its own team only', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Manager Traders');
  await page.goto('/app/settings/workspaces');
  const managerEmail = `lead.${Date.now()}@example.com`;
  const token = await createWorkspaceInPage(page, { type: 'MANAGER', name: 'West', person: { name: 'West Lead', email: managerEmail }, everything: true });
  expect(token).toBeTruthy();

  const ctx = await browser.newContext();
  const manager = await ctx.newPage();
  await manager.goto(`/invite/${token}`);
  await manager.getByLabel('Choose a password').fill('a-long-password-1');
  await manager.getByRole('button', { name: /^Join / }).click();
  await expect(manager).toHaveURL(/\/app/);
  await manager.goto('/app/settings/workspaces');
  const section = manager.locator('[data-create-workspace]');
  await expect(section.locator('[data-create-type]')).toHaveCount(1);
  await expect(section.locator('[data-create-type="EXECUTIVE"]')).toBeVisible();
  await shot(manager, '07-manager-creates-executive');
  await createWorkspaceInPage(manager, { type: 'EXECUTIVE', person: { name: 'Asha Field', email: `asha.${Date.now()}@example.com` } });
  await expect(manager.locator('[data-workspace="Asha Field"]')).toBeVisible();
  await ctx.close();
});
