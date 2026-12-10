import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Universal MOM (ADR 0146): from the meeting page, write the call notes, organise them into the 11 sections by rules,
 * fix what is marked for review, save, preview the client version (no internal notes), make it final and download it.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const TZ = 'Asia/Kolkata';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, timezoneId: TZ });

async function shot(page: Page, name: string, fullPage = false) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
}

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`/api/v1${path}`, { headers: ORIGIN, data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

const NOTES = `Objective: understand Binary's panel needs for India
Panel reach:
- They need 2,000 doctors across 5 cities
- Client feedback: happy with our healthcare panel size
Commercials:
- Budget is around 12 lakh for the first wave
- Decision: we start with a pilot in Mumbai
- Rahul will share the proposal by 15 Dec
- We will schedule a demo
- Is the incentive paid by Binary?
Next step: Binary to confirm the city list
Next meeting on 18 Dec at 3 pm to review the pilot`;

test('prepares a MOM from call notes, reviews it, previews the client version and makes it final', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Frequent Research');
  const binary = await post(page, '/companies', { name: 'Binary Research', domain: 'binary.example' });
  const start = new Date(Date.now() - 2 * 3_600_000);
  start.setUTCMinutes(0, 0, 0);
  const meeting = await post(page, '/meeting-center', {
    title: 'Discovery call',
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

  await page.goto(`/app/meetings/${meeting.id}`);
  await page.getByRole('link', { name: 'Prepare MOM' }).click();
  await expect(page.getByRole('heading', { name: 'Discovery call', level: 1 })).toBeVisible();
  await page.getByRole('textbox', { name: 'Call notes' }).fill(NOTES);
  await page.getByRole('button', { name: 'Organise into MOM' }).click();
  await expect(page.getByRole('status')).toContainText('Organised by the rules');

  const decisions = page.locator('#mom-decisions');
  await expect(decisions.getByRole('textbox').first()).toHaveValue('we start with a pilot in Mumbai');
  const actions = page.locator('#mom-actions');
  await expect(actions.getByLabel('Action item 1')).toHaveValue('Rahul will share the proposal by 15 Dec');
  await expect(actions.getByLabel('Responsible person for action 1')).toHaveValue('Rahul');
  await expect(actions.getByLabel('Deadline for action 2')).toHaveValue('');
  await expect(actions.getByText(/No deadline stated: We will schedule a demo/)).toBeVisible();
  await expect(page.locator('#mom-questions').getByRole('textbox').first()).toHaveValue('Is the incentive paid by Binary?');
  await expect(page.locator('#mom-participants').getByRole('cell', { name: 'Priya Shah' })).toBeVisible();

  // Review: give the demo a deadline, mark it checked, add closing remarks and an internal note.
  await actions.getByLabel('Deadline for action 2').fill('2026-12-20');
  await actions.getByRole('button', { name: 'Checked' }).last().click();
  await page.locator('#mom-closing').getByRole('textbox').fill('Thank you for your time. We look forward to the pilot.');
  await page.getByRole('textbox', { name: 'Internal meeting notes' }).fill('They are price sensitive');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Draft saved.');
  const r = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  await shot(page, '12-mom-editor', true);

  // The client version has the decisions and no internal notes.
  await page.getByRole('button', { name: 'Preview' }).click();
  const frame = page.frameLocator('iframe[title="MOM preview"]');
  await expect(frame.getByText('we start with a pilot in Mumbai')).toBeVisible();
  await expect(frame.getByText('11. Closing remarks')).toBeVisible();
  await expect(frame.getByText('They are price sensitive')).toHaveCount(0);
  await shot(page, '13-mom-preview');
  await page.getByRole('tab', { name: 'Internal version' }).click();
  await expect(frame.getByText('They are price sensitive')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Generate final MOM' }).click();
  await expect(page.getByRole('status')).toContainText('The MOM is final');
  await expect(page.getByRole('textbox', { name: 'Call notes' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Reopen to edit' })).toBeVisible();

  const pdf = await page.request.get(`/api/v1/meeting-center/${meeting.id}/mom/pdf?version=client`);
  expect(pdf.ok()).toBe(true);
  expect(pdf.headers()['content-type']).toBe('application/pdf');

  // The meeting page shows the final MOM and its history.
  await page.getByRole('link', { name: 'Back to the meeting' }).click();
  await expect(page.getByText('1 action items · 1 decisions').or(page.getByText('2 action items · 1 decisions'))).toBeVisible();
  await expect(page.getByText('MOM made final')).toBeVisible();
});
