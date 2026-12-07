import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/** Email template library (ADR 0113): activities, the two ready-made templates, your own, and writing an email with one. */

const ORIGIN = { origin: 'http://localhost:3000' };

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('shows activities and ready-made templates, adds an activity and a template of your own', async ({ page }) => {
  test.setTimeout(60_000);
  await signUp(page, 'Templates Co');
  await page.goto('/app/email-templates');
  await expect(page.getByRole('heading', { name: 'Email templates', level: 1 })).toBeVisible();
  const tiles = page.getByTestId('activity-tile');
  await expect(tiles).toHaveText([/All templates\s*2/, /Bids\s*1/, /Project management\s*1/, /Follow-ups\s*0/]);
  const bids = page.getByRole('article', { name: 'Loop in Bids Team' });
  await expect(bids).toContainText('Ready-made');
  await expect(bids).toContainText('I’m looping in our Bids Team');
  await axe(page);

  // The preview reads as a sample recipient will see it, with the Sampledge redirects.
  await page.getByRole('button', { name: 'Preview Loop in Project Management Team' }).click();
  const preview = page.getByTestId('template-preview');
  await expect(preview).toContainText('Hi Priya,');
  await expect(preview).toContainText('* OVERQUOTA - https://platform.sampledge.com/response/status?status=overquota&uid=xxxx');
  await expect(preview).toContainText('2. Any speeder in place?');
  await page.getByRole('button', { name: 'Close' }).first().click();

  // A new activity with its own colour and icon.
  await page.getByRole('button', { name: 'New activity' }).click();
  const activity = page.getByTestId('activity-dialog');
  await activity.getByLabel('Activity name').fill('Invoicing');
  await activity.getByLabel('Description (optional)').fill('Invoices and payment reminders');
  await activity.locator('label').filter({ has: page.getByLabel('Rose') }).click();
  await expect(activity.getByLabel('Rose')).toBeChecked();
  await activity.locator('label').filter({ has: page.getByLabel('receipt') }).click();
  await activity.getByRole('button', { name: 'Add activity' }).click();
  await expect(activity).toBeHidden();
  await expect(tiles.filter({ hasText: 'Invoicing' })).toContainText('0');

  // A template of your own in it, with the recipient's first name from a field button.
  await tiles.filter({ hasText: 'Invoicing' }).click();
  await page.getByRole('button', { name: 'New template' }).first().click();
  const editor = page.getByTestId('template-editor');
  await editor.getByLabel('Template name').fill('Payment reminder');
  await expect(editor.getByRole('radio', { name: 'Invoicing' })).toBeChecked();
  await editor.getByLabel('Subject').fill('Invoice reminder');
  await editor.getByLabel('Message').fill('Hello ');
  await editor.getByRole('button', { name: '+ First name' }).click();
  await editor.getByLabel('Message').press('End');
  await editor.getByLabel('Message').pressSequentially(', a friendly reminder that the invoice is due.');
  await expect(editor.getByTestId('editor-preview')).toContainText('Hello Priya, a friendly reminder that the invoice is due.');
  await editor.getByRole('button', { name: 'Create template' }).click();
  await expect(editor).toBeHidden();
  const mine = page.getByRole('article', { name: 'Payment reminder' });
  await expect(mine).toContainText('Only you');
  await expect(tiles.filter({ hasText: 'Invoicing' })).toContainText('1');
  await axe(page);

  // Restoring a ready-made template brings its wording back after an edit.
  await tiles.filter({ hasText: 'Bids' }).click();
  await page.getByRole('button', { name: 'Edit Loop in Bids Team' }).click();
  await editor.getByLabel('Message').fill('Changed by mistake');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(bids).toContainText('Changed by mistake');
  await page.getByRole('button', { name: 'More actions for Loop in Bids Team' }).click();
  await page.getByRole('menuitem', { name: 'Restore original text' }).click();
  await expect(bids).toContainText('I’m looping in our Bids Team');
});

test('writes an email from a template in Email & Communication, filling the name from the CRM', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Template Mail Co');
  const tag = Math.random().toString(36).slice(2, 8);
  await page.request.post('/api/v1/contacts', { data: { firstName: 'Priya', lastName: 'Shah', email: `priya-${tag}@client.test` }, headers: ORIGIN });

  // "Write email" on the templates page opens the compose box in Email & Communication with the template; the name
  // fills in once the recipient is known.
  await page.goto('/app/email-templates');
  await page.getByRole('link', { name: 'Write an email with Loop in Project Management Team' }).click();
  await expect(page).toHaveURL(/\/app\/communication/);
  const compose = page.getByRole('dialog', { name: 'New email' });
  await expect(compose.getByLabel('Message')).toHaveValue(/^Hi there,\n\nThanks for the new project\./);
  await expect(compose.getByLabel('Subject')).toHaveValue('Redirects for your new project');
  // The template is used once, not again each time the page reads its address.
  await expect(page).not.toHaveURL(/template=/);
  await compose.getByLabel('To').fill(`priya-${tag}@client.test`);
  await compose.getByLabel('Subject').click();
  await expect(compose.getByLabel('Message')).toHaveValue(/^Hi Priya,\n\nThanks for the new project\./);
  await expect(compose.getByLabel('Message')).toHaveValue(/status=terminate&uid=xxxx/);
  await expect(compose.getByTestId('template-filled')).toContainText('filled in for Priya Shah');
  await axe(page);

  // Another template from the compose box's own picker replaces the first one's text.
  await compose.getByTestId('compose-templates').click();
  const panel = compose.getByTestId('template-panel');
  await panel.getByRole('radio', { name: /Bids/ }).click();
  await panel.getByTestId('template-option').filter({ hasText: 'Loop in Bids Team' }).click();
  await expect(compose.getByLabel('Message')).toHaveValue(/^Hi Priya,\n\n/);
  await expect(compose.getByLabel('Message')).toHaveValue(/Bids Team/);

  // The library counts the uses.
  await page.keyboard.press('Escape');
  await page.goto('/app/email-templates');
  await expect(page.getByRole('article', { name: 'Loop in Project Management Team' })).toContainText('Used 1 time');
  await expect(page.getByRole('article', { name: 'Loop in Bids Team' })).toContainText('Used 1 time');
});
