import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/** Mail (ADR 0111): connect your own mailbox over IMAP + SMTP, read, reply, and see the reply in Sent items. */

const IMAP_CONTROL = 'http://127.0.0.1:4421';
const ORIGIN = { origin: 'http://localhost:3000' };

async function deliver(page: Page, mail: { from: string; to: string; subject: string; text: string; folder?: string; seen?: boolean }) {
  const res = await page.request.post(`${IMAP_CONTROL}/deliver`, { data: mail });
  expect(res.ok()).toBe(true);
}

test('connects a mailbox, reads an email from a contact, replies, and finds the reply in Sent items', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Mail Co');
  const tag = Math.random().toString(36).slice(2, 8);
  const subject = `Pricing for Q1 ${tag}`;
  await page.request.post('/api/v1/contacts', { data: { firstName: 'Ana', lastName: 'Lopez', email: `ana-${tag}@acme.test` }, headers: ORIGIN });
  await deliver(page, { from: `Ana Lopez <ana-${tag}@acme.test>`, to: 'rep@mail.test', subject, text: `Hi,\n\nCould you send the Q1 price list?\n\nThanks, Ana (${tag})` });

  // Nothing connected yet: the welcome screen leads to Mail settings.
  await page.goto('/app/mail');
  await expect(page.getByRole('heading', { name: 'All your email, in SampForce' })).toBeVisible();
  await page.getByRole('link', { name: 'Connect your mailbox' }).click();
  await expect(page).toHaveURL(/\/app\/mail\/connect/);

  await page.getByTestId('mail-preset-other').click();
  await page.getByLabel('Your email address', { exact: true }).fill('rep@mail.test');
  await page.getByLabel('Password', { exact: true }).fill('app-password');
  await page.locator('#imap-host').fill('127.0.0.1');
  await page.locator('#imap-port').fill('4420');
  await page.locator('#imap-security').selectOption('none');
  await page.locator('#smtp-host').fill('127.0.0.1');
  await page.locator('#smtp-port').fill('4400');
  await page.locator('#smtp-security').selectOption('none');
  await page.getByRole('button', { name: 'Connect and test' }).click();
  await expect(page.getByTestId('mail-state')).toHaveText('Connected');
  await expect(page.getByTestId('mail-connection')).toContainText('Receiving (IMAP)');
  await expect(page.getByTestId('mail-connection')).toContainText('Sending (SMTP)');

  // The inbox shows the email; opening it shows the body and who it is from in the CRM.
  await page.getByRole('link', { name: 'Open Mail' }).click();
  await expect(page).toHaveURL(/\/app\/mail$/);
  const list = page.getByTestId('mail-list');
  await expect(list.getByText(subject)).toBeVisible({ timeout: 30_000 });
  await list.getByText(subject).click();
  const reader = page.getByTestId('mail-reader');
  await expect(reader.getByRole('heading', { name: subject })).toBeVisible();
  await expect(page.frameLocator('[data-testid="mail-body"]').getByText('Could you send the Q1 price list?')).toBeVisible();

  // Reply from your own mailbox.
  await reader.getByRole('button', { name: 'Reply', exact: true }).click();
  const compose = page.getByTestId('mail-compose');
  await expect(compose.getByLabel('To')).toHaveValue(`ana-${tag}@acme.test`);
  await expect(compose.getByLabel('Subject')).toHaveValue(`Re: ${subject}`);
  await compose.getByLabel('Message').press('Home');
  await compose.getByLabel('Message').pressSequentially('Here it is, attached by Friday.');
  await compose.getByRole('button', { name: 'Send' }).click();
  await expect(compose).toBeHidden({ timeout: 20_000 });

  // The reply is filed in Sent items on the server and shows in SampForce.
  await page.getByRole('navigation', { name: 'Folders' }).getByRole('button', { name: /Sent items/ }).click();
  await expect(list.getByText(`Re: ${subject}`)).toBeVisible({ timeout: 30_000 });
  const folders = (await (await page.request.get(`${IMAP_CONTROL}/folders`)).json()) as { path: string; messages: unknown[] }[];
  expect(folders.find((f) => f.path === 'Sent')!.messages.length).toBeGreaterThan(0);
});
