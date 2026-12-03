import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/**
 * Communication Settings (ADR 0116): add a shared mailbox through the 8-step wizard (tested against the local IMAP and
 * SMTP stand-ins), give a person read-only access, see Mail hide reply, send and delete for them, then allow replies
 * and send one from the shared address. Health and the activity log show what happened.
 */

const IMAP_CONTROL = 'http://127.0.0.1:4421';

async function deliver(page: Page, mail: { from: string; to: string; subject: string; text: string }) {
  const res = await page.request.post(`${IMAP_CONTROL}/deliver`, { data: mail });
  expect(res.ok()).toBe(true);
}

test('adds a shared mailbox in the wizard, gives read-only access, then allows replies', async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Comm Settings Co');
  const tag = Math.random().toString(36).slice(2, 8);
  const subject = `RFQ for 800 completes ${tag}`;
  await deliver(page, { from: `Buyer <buyer-${tag}@client.test>`, to: 'rep@mail.test', subject, text: `Please quote by Friday (${tag}).` });

  await page.goto('/app/communication-settings');
  await expect(page.getByRole('heading', { name: 'Communication Settings' })).toBeVisible();
  await expect(page.getByText('Connect your first shared mailbox')).toBeVisible();

  // The wizard: provider, connect, SMTP, IMAP, test, workspace, permissions, activate.
  await page.getByRole('button', { name: 'Add email account' }).first().click();
  const wizard = page.getByRole('dialog');
  await wizard.getByRole('button', { name: /Other \/ custom mail server/ }).click();
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel('Account name').fill(`Sales team ${tag}`);
  await wizard.getByLabel('Email address').fill('rep@mail.test');
  await wizard.getByLabel('Password or app password').fill('app-password');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.locator('#smtp-host').fill('127.0.0.1');
  await wizard.locator('#smtp-port').fill('4400');
  await wizard.locator('#smtp-sec').selectOption('none');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.locator('#imap-host').fill('127.0.0.1');
  await wizard.locator('#imap-port').fill('4420');
  await wizard.locator('#imap-sec').selectOption('none');
  await wizard.getByRole('button', { name: 'Next' }).click();
  // Next stays off until both servers pass.
  await expect(wizard.getByRole('button', { name: 'Next' })).toBeDisabled();
  await wizard.getByRole('button', { name: 'Run the test' }).click();
  await expect(wizard.getByText('Signed in. It works.')).toHaveCount(2, { timeout: 30_000 });
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Next' }).click();
  // Give the signed-in person read-only access.
  await wizard.getByLabel('Add a person').selectOption({ index: 1 });
  await expect(wizard.getByRole('combobox', { name: /Permissions for/ })).toHaveValue('read_only');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Activate account' }).click();
  await expect(page.getByText(`Sales team ${tag} is connected and ready.`)).toBeVisible({ timeout: 30_000 });

  // The account card, and the SMTP connection tests from its row.
  await expect(page.getByRole('button', { name: new RegExp(`Sales team ${tag}`) })).toBeVisible();
  await page.getByRole('tab', { name: 'SMTP' }).click();
  const smtpRow = page.getByRole('row', { name: new RegExp(`Sales team ${tag}`) });
  await smtpRow.getByRole('button', { name: 'Test' }).click();
  await expect(page.getByText('Test passed.')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('tab', { name: 'Health' }).click();
  await expect(page.getByRole('button', { name: /Healthy/ })).toBeVisible();

  // Mail: read only. The email opens, but reply, forward, new email and delete are not offered.
  await page.goto('/app/mail');
  await expect(page.getByTestId('mail-read-only')).toBeVisible();
  await expect(page.getByTestId('mail-new')).toHaveCount(0);
  const list = page.getByTestId('mail-list');
  await expect(list.getByText(subject)).toBeVisible({ timeout: 30_000 });
  await list.getByText(subject).click();
  const reader = page.getByTestId('mail-reader');
  await expect(reader.getByRole('heading', { name: subject })).toBeVisible();
  await expect(page.frameLocator('[data-testid="mail-body"]').getByText(`Please quote by Friday (${tag}).`)).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Forward' })).toHaveCount(0);
  await expect(reader.getByTitle('Delete')).toHaveCount(0);

  // Allow replies (Permissions & access), then answer from the shared address.
  await page.goto('/app/communication-settings?tab=permissions');
  await page.getByRole('option', { name: new RegExp(`Sales team ${tag}`) }).click();
  await page.getByRole('button', { name: 'Change' }).click();
  await page.getByRole('button', { name: 'Read + reply', exact: true }).click();
  await page.getByRole('button', { name: 'Save permissions' }).click();
  await expect(page.getByText('Read + reply').first()).toBeVisible();

  await page.goto('/app/mail');
  await expect(page.getByTestId('mail-read-only')).toHaveCount(0);
  await list.getByText(subject).click();
  await reader.getByRole('button', { name: 'Reply', exact: true }).click();
  const compose = page.getByTestId('mail-compose');
  await expect(compose.getByLabel('To')).toHaveValue(`buyer-${tag}@client.test`);
  await compose.getByLabel('Message').press('Home');
  await compose.getByLabel('Message').pressSequentially('Quote attached by Friday.');
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose).toBeHidden({ timeout: 20_000 });
  // Reply all and forward are still not given.
  await expect(reader.getByRole('button', { name: 'Reply all' })).toHaveCount(0);

  // The activity log shows the send with who sent it.
  await page.goto('/app/communication-settings?tab=activity');
  await expect(page.getByText(/Sent an email to 1 person from rep@mail.test/)).toBeVisible({ timeout: 20_000 });
});
