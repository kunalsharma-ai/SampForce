import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Send MOM to client (ADR 0146, part 4): a final MOM is emailed from a Communication Settings account the person may
 * send from, over SMTP (the local stand-in mail server), with the recipients and subject filled in, and the email
 * history shows it as sent only once the mail server accepted it.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const MAILBOX = 'http://127.0.0.1:4401/messages';
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const TZ = 'Asia/Kolkata';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, timezoneId: TZ });

async function shot(page: Page, name: string, fullPage = false) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
}

async function call(page: Page, method: 'post' | 'put', path: string, data: unknown) {
  const res = await page.request[method](`/api/v1${path}`, { headers: ORIGIN, data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

test('sends the final MOM to the client over SMTP and shows it in the email history', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Frequent Research');
  const me = (await (await page.request.get('/api/v1/auth/me')).json()).user as { id: string };
  const tag = Date.now().toString(36);
  const address = `minutes-${tag}@frequent.example`;
  await call(page, 'post', '/communication-settings/wizard', {
    provider: 'custom',
    name: 'Client meetings',
    address,
    displayName: 'Frequent Research',
    password: 'mail-password',
    smtp: { host: '127.0.0.1', port: 4400, security: 'none' },
    sharing: 'SHARED',
    access: [{ userId: me.id, permissions: ['send'] }],
  });

  const binary = await call(page, 'post', '/companies', { name: 'Binary Research', domain: 'binary.example' });
  const start = new Date(Date.now() - 2 * 3_600_000);
  start.setUTCMinutes(0, 0, 0);
  const meeting = await call(page, 'post', '/meeting-center', {
    title: `Discovery call ${tag}`,
    meetingType: 'discovery',
    companyId: binary.id,
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + 3_600_000).toISOString(),
    timeZone: TZ,
    platform: 'EXTERNAL',
    platformName: 'Zoom',
    participants: [
      { name: 'Priya Shah', email: 'priya@binary.example', designation: 'Director', role: 'decision_maker' },
      { name: 'Rahul Mehta', email: 'rahul@frequent.example', designation: 'Business Development', role: 'internal' },
    ],
  });
  await call(page, 'put', `/meeting-center/${meeting.id}/mom`, {
    objective: 'Understand the panel needs for India',
    decisions: ['Start with a pilot in Mumbai'],
    actions: [{ item: 'Share the proposal', owner: 'Rahul', side: 'ours', deadline: '2026-12-15', status: 'pending' }],
    internalNotes: 'They are price sensitive',
  });
  await call(page, 'post', `/meeting-center/${meeting.id}/mom/final`, {});

  await page.goto(`/app/meetings/${meeting.id}/mom`);
  await expect(page.getByText('The MOM has not been emailed yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Send to client' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send MOM to client' });
  await expect(dialog.getByLabel('Send from')).toContainText(address);
  await expect(dialog.getByLabel('To', { exact: true })).toHaveValue('priya@binary.example');
  await expect(dialog.getByLabel('CC', { exact: true })).toHaveValue('rahul@frequent.example');
  await expect(dialog.getByLabel('Subject')).toHaveValue(/^Minutes of Meeting \| Binary Research \| \d{1,2} \w+ 20\d\d$/);
  await expect(dialog.getByLabel('Message')).toHaveValue(/^Dear Priya,/);
  await expect(dialog.getByLabel('Attach the MOM as a PDF')).toBeChecked();
  const a = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(a.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  await shot(page, '14-send-mom-dialog');

  await dialog.getByRole('button', { name: 'Send now' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'The mail server accepted it' })).toContainText('Sent to priya@binary.example, rahul@frequent.example.');
  const history = page.getByRole('region', { name: 'Emails to the client' });
  await expect(history.getByText('Sent', { exact: true })).toBeVisible();
  await expect(history.getByText(/^Sent .* from minutes-/)).toBeVisible();
  await history.scrollIntoViewIfNeeded();
  await shot(page, '15-mom-email-history');

  const mails = (await (await page.request.get(MAILBOX)).json()) as { to: string[]; subject: string; raw: string }[];
  const mail = mails.find((m) => m.to.includes('priya@binary.example') && m.subject.startsWith('Minutes of Meeting | Binary Research'));
  expect(mail).toBeTruthy();
  expect(mail!.raw).toMatch(/application\/pdf/);

  // The meeting's history records it.
  await page.getByRole('link', { name: 'Back to the meeting' }).click();
  await expect(page.getByText(/MOM emailed to priya@binary\.example/)).toBeVisible();
});
