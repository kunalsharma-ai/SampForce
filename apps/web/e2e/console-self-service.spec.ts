import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { E2E_DATABASE_URL } from './helpers';

/** Set PREVIEW_DIR to save screenshots of each screen (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function axe(page: Page) {
  await expect(page).toHaveTitle(/\S/);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

const api = (script: string, env: Record<string, string> = {}) =>
  execFileSync('node', ['-r', '@swc-node/register', `scripts/${script}`], { cwd: '../api', env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, ...env }, encoding: 'utf8' });

/** What deploy/scripts/console-key.sh prints on the server: a one-time key (ADR 0153). */
const serverKey = () => /Console server key:\s+([A-Z0-9-]{19})/.exec(api('console-key.ts'))![1]!;

/**
 * Console self-service (ADR 0153): a forgotten password is reset on the sign-in page with a server key when email is
 * not an option, and the first Super Admin is created on the sign-in page while the Console has none.
 */
test('Forgot password: reset with a server key, then sign in with the new password', async ({ browser }) => {
  test.setTimeout(120_000);
  const suffix = String(Date.now()).slice(-6);
  const email = `ops-key-${suffix}@platform.test`;
  api('create-operator.ts', { OPERATOR_EMAIL: email, OPERATOR_PASSWORD: 'operator-password-1', OPERATOR_NAME: 'Kiran Key', OPERATOR_ROLE: 'ADMIN' });

  const page = await (await browser.newContext()).newPage();
  await page.goto('/operator/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your Console password' })).toBeVisible();
  // The last resort, below the recovery code and email ways.
  await page.getByRole('button', { name: 'use a server key' }).click();
  await expect(page.getByTestId('server-key-help')).toContainText('deploy/scripts/console-key.sh');
  await axe(page);
  await shot(page, '01-forgot-password-server-key');

  // A wrong key is refused, and nothing changes.
  await page.getByLabel('Server key').fill('AAAA-BBBB-CCCC-DDDD');
  await page.getByLabel('Your Console email').fill(email);
  await page.getByLabel('New password', { exact: true }).fill('new-passphrase-22');
  await page.getByLabel('Type it again').fill('new-passphrase-22');
  await page.getByRole('button', { name: 'Save password and sign in' }).click();
  await expect(page.getByText('This server key is not right, has expired or was already used.')).toBeVisible();

  await page.getByLabel('Server key').fill(serverKey().toLowerCase());
  await page.getByRole('button', { name: 'Save password and sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible({ timeout: 20_000 });

  const again = await (await browser.newContext()).newPage();
  await again.goto('/operator/login');
  await again.getByLabel('Email').fill(email);
  await again.getByLabel('Password').fill('operator-password-1');
  await again.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(again.getByText('Email or password is incorrect.')).toBeVisible();
  await again.getByLabel('Password').fill('new-passphrase-22');
  await again.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(again.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible({ timeout: 20_000 });
});

/**
 * The e2e database always has Super Admins (other specs make them), so the "no Super Admin yet" answer is stood in
 * for here; the API's own tests (apps/api/test/console-self-service.e2e.test.ts) cover setup against the database.
 */
test('First-time setup: like a WordPress install, the sign-in page creates the first Super Admin', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  let sent: Record<string, string> | null = null;
  const openUntil = new Date(Date.now() + 20 * 3_600_000).toISOString();
  await page.route('**/api/v1/operator/setup', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { setupOpen: true, emailReady: false, keyRequired: false, openUntil } });
    sent = route.request().postDataJSON() as Record<string, string>;
    return route.fulfill({ json: { signedIn: false, recoveryCodes: ['abcde-fghjk', 'mnpqr-stuvw', 'xyz23-45678', 'a2b3c-d4e5f', 'g6h7j-k8m9n', 'pqrst-uvwxy', 'z2345-6789a', 'bcdef-ghjkm'] } });
  });
  await page.goto('/operator/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Set up the Console' })).toBeVisible();
  await expect(page.getByTestId('open-setup-until')).toContainText('Open until');
  // In the first hours no server key is asked for.
  await expect(page.getByLabel('Server key')).toHaveCount(0);
  await axe(page);
  await shot(page, '02-first-time-setup');

  await page.getByLabel('Username').fill('Fran');
  await page.getByLabel('Your name').fill('Fran Founder');
  await page.getByLabel('Your email').fill('fran@platform.test');
  await page.getByLabel('Choose a password').fill('first-passphrase-1');
  await page.getByLabel('Type it again').fill('first-passphrase-2');
  await page.getByRole('button', { name: 'Create Super Admin and sign in' }).click();
  await expect(page.getByText('The two passwords are different.')).toBeVisible();
  await page.getByLabel('Type it again').fill('first-passphrase-1');
  await page.getByRole('button', { name: 'Create Super Admin and sign in' }).click();
  // The recovery codes come first, once.
  await expect(page.getByRole('heading', { level: 1, name: 'Save your recovery codes' })).toBeVisible();
  await expect(page.getByTestId('recovery-codes').getByRole('listitem')).toHaveCount(8);
  await axe(page);
  await shot(page, '04-recovery-codes');
  await page.getByRole('button', { name: 'I have saved them, open the Console' }).click();
  // With two-step verification already on for that email, the person signs in with the new password and a code.
  await expect(page.getByText('Your password is saved. Sign in with it and your authentication code.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Operator sign-in' })).toBeVisible();
  expect(sent).toEqual({ username: 'Fran', name: 'Fran Founder', email: 'fran@platform.test', password: 'first-passphrase-1' });
});

test('First-time setup after the open hours asks for a server key; an existing account can still sign in', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  let sent: Record<string, string> | null = null;
  await page.route('**/api/v1/operator/setup', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { setupOpen: true, emailReady: false, keyRequired: true, openUntil: null } });
    sent = route.request().postDataJSON() as Record<string, string>;
    return route.fulfill({ json: { signedIn: false } });
  });
  await page.goto('/operator/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Set up the Console' })).toBeVisible();
  await expect(page.getByTestId('server-key-help')).toContainText('deploy/scripts/console-key.sh');
  await axe(page);
  await shot(page, '03-setup-with-server-key');
  await page.getByLabel('Server key').fill('ABCD-EFGH-JKMN-PQRS');
  await page.getByLabel('Username').fill('fran');
  await page.getByLabel('Your name').fill('Fran Founder');
  await page.getByLabel('Your email').fill('fran@platform.test');
  await page.getByLabel('Choose a password').fill('first-passphrase-1');
  await page.getByLabel('Type it again').fill('first-passphrase-1');
  await page.getByRole('button', { name: 'Create Super Admin and sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Operator sign-in' })).toBeVisible();
  expect(sent).toMatchObject({ key: 'ABCD-EFGH-JKMN-PQRS', email: 'fran@platform.test' });

  const other = await (await browser.newContext()).newPage();
  await other.route('**/api/v1/operator/setup', (route) => route.fulfill({ json: { setupOpen: true, emailReady: false, keyRequired: true, openUntil: null } }));
  await other.goto('/operator/login');
  await other.getByRole('button', { name: 'I already have a Console account' }).click();
  await expect(other.getByRole('heading', { level: 1, name: 'Operator sign-in' })).toBeVisible();
});

test('Forgot password with a recovery code: codes from the account page reset the password in the browser', async ({ browser }) => {
  test.setTimeout(120_000);
  const suffix = String(Date.now()).slice(-6);
  const email = `ops-codes-${suffix}@platform.test`;
  api('create-operator.ts', { OPERATOR_EMAIL: email, OPERATOR_PASSWORD: 'operator-password-1', OPERATOR_NAME: 'Cora Codes', OPERATOR_ROLE: 'ADMIN' });

  const page = await (await browser.newContext()).newPage();
  await page.goto('/operator/login');
  await page.getByLabel('Email or username').fill(email);
  await page.getByLabel('Password').fill('operator-password-1');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible({ timeout: 20_000 });
  await page.goto('/operator/account');
  const card = page.getByTestId('recovery-codes-card');
  await expect(card).toContainText('You have no recovery codes. Make some now.');
  await card.getByLabel('Your current password').fill('operator-password-1');
  await card.getByRole('button', { name: 'Make new codes' }).click();
  const items = card.getByTestId('recovery-codes').getByRole('listitem');
  await expect(items).toHaveCount(8);
  await shot(page, '05-account-recovery-codes');
  const code = (await items.first().textContent())!.trim();

  const other = await (await browser.newContext()).newPage();
  await other.goto('/operator/forgot-password');
  // A recovery code is the first way offered.
  await other.getByLabel('Username or email').fill(email);
  await other.getByLabel('Recovery code').fill('wrong-code1');
  await other.getByLabel('New password', { exact: true }).fill('new-passphrase-33');
  await other.getByLabel('Type it again').fill('new-passphrase-33');
  await other.getByRole('button', { name: 'Save password and sign in' }).click();
  await expect(other.getByText('That username or recovery code is not right.')).toBeVisible();
  await other.getByLabel('Recovery code').fill(code);
  await axe(other);
  await shot(other, '06-forgot-recovery-code');
  await other.getByRole('button', { name: 'Save password and sign in' }).click();
  await expect(other.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible({ timeout: 20_000 });
});
