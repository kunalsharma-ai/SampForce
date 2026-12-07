import { expect, test } from '@playwright/test';
import { signUp } from './helpers';

/**
 * Communication Settings (ADR 0116, SMTP only since ADR 0124): add a shared sending account through the 7-step wizard
 * (tested against the local SMTP stand-in), give a person "Send + reply", change them to "Send only", and see the
 * connection's test, Health and the activity log. There is no IMAP step, tab or Mail page any more.
 */
test('adds a shared sending account in the wizard and changes what a person may do', async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, 'Comm Settings Co');
  const tag = Math.random().toString(36).slice(2, 8);

  await page.goto('/app/communication-settings');
  await expect(page.getByRole('heading', { name: 'Communication Settings' })).toBeVisible();
  await expect(page.getByText('Connect your first shared sending account')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'IMAP' })).toHaveCount(0);

  // The wizard: provider, connect, SMTP, test, workspace, permissions, activate.
  await page.getByRole('button', { name: 'Add email account' }).first().click();
  const wizard = page.getByRole('dialog');
  await expect(wizard.getByText('Step 1 of 7: Provider')).toBeVisible();
  await wizard.getByRole('button', { name: /Other \/ custom mail server/ }).click();
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByLabel('Account name').fill(`Sales team ${tag}`);
  await wizard.getByLabel('Email address').fill('rep@mail.test');
  await wizard.getByLabel('Password or app password').fill('app-password');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.locator('#smtp-host').fill('127.0.0.1');
  await wizard.locator('#smtp-port').fill('4400');
  await wizard.locator('#smtp-sec').selectOption('none');
  await expect(wizard.locator('#imap-host')).toHaveCount(0);
  await wizard.getByRole('button', { name: 'Next' }).click();
  // Next stays off until the server passes.
  await expect(wizard.getByRole('button', { name: 'Next' })).toBeDisabled();
  await wizard.getByRole('button', { name: 'Run the test' }).click();
  await expect(wizard.getByText('Signed in. It works.')).toHaveCount(1, { timeout: 30_000 });
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Next' }).click();
  // Give the signed-in person access; it starts as "Send + reply".
  await wizard.getByLabel('Add a person').selectOption({ index: 1 });
  await expect(wizard.getByRole('combobox', { name: /Permissions for/ })).toHaveValue('send_reply');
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

  // Change the person to "Send only" (Permissions & access). Reading permissions are no longer offered.
  await page.goto('/app/communication-settings?tab=permissions');
  await page.getByRole('option', { name: new RegExp(`Sales team ${tag}`) }).click();
  await page.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByRole('checkbox', { name: /Read emails/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Send only', exact: true }).click();
  await page.getByRole('button', { name: 'Save permissions' }).click();
  await expect(page.getByText('Send only').first()).toBeVisible();

  // The activity log shows what happened.
  await page.goto('/app/communication-settings?tab=activity');
  await expect(page.getByText(new RegExp(`Added and activated Sales team ${tag}`))).toBeVisible({ timeout: 20_000 });
});
