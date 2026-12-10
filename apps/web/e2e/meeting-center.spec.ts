import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Meetings (ADR 0146): add a meeting from the calendar with a company, its employee and a new person; see several
 * meetings on one day in the month, week, day, year and agenda views; open the meeting; move it with the history kept;
 * and find it under the company.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const TZ = 'Asia/Kolkata';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, timezoneId: TZ });

async function shot(page: Page, name: string, fullPage = false) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
}

async function axe(page: Page, scope = 'main') {
  const r = await new AxeBuilder({ page }).include(scope).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`/api/v1${path}`, { headers: ORIGIN, data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

/** YYYY-MM-DD `days` from today in Asia/Kolkata. */
function dayFromToday(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
const iso = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`).toISOString();

test('adds a meeting from the calendar, shows several a day in every view, and keeps its history', async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, 'Frequent Research');
  const binary = await post(page, '/companies', { name: 'Binary Research', domain: 'binary.example', industry: 'Market research', country: 'IN' });
  await post(page, '/contacts', { firstName: 'Priya', lastName: 'Shah', email: 'priya@binary.example', jobTitle: 'Director', companyId: binary.id });
  const day = dayFromToday(2);

  await page.goto('/app/meetings?tab=calendar');
  await expect(page.getByRole('heading', { name: 'Meetings', level: 1 })).toBeVisible();
  await page.getByRole('tab', { name: 'Day', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: /Add a meeting on .* at 11:00/ }).click();

  const form = page.getByRole('dialog', { name: 'Add a meeting' });
  await expect(form.getByLabel('Date')).toHaveValue(day);
  await expect(form.getByLabel('Start time')).toHaveValue('11:00');
  await form.getByLabel('Search companies').fill('Bin');
  await form.getByRole('button', { name: /Binary Research/ }).click();
  await form.getByRole('button', { name: /Priya Shah/ }).click();
  await form.getByRole('button', { name: 'Add participant' }).click();
  await form.getByLabel('Name').last().fill('Rahul Mehta');
  await form.getByLabel('Designation').last().fill('Research Manager');
  await form.getByLabel('Email').last().fill('rahul@binary.example');
  await expect(form.getByLabel('Meeting title')).toHaveValue('Initial discovery call – Binary Research');
  await form.getByLabel('Agenda').fill('Panel reach in India\nTimelines and budget');
  await form.getByLabel('Internal notes').fill('They are price sensitive');
  await form.getByRole('radio', { name: /Meeting scheduled elsewhere/ }).click();
  await form.getByLabel('Platform').fill('Zoom');
  await form.getByLabel('Meeting link').fill('https://zoom.example/j/123');
  await shot(page, '02-add-meeting-form');
  await form.getByRole('button', { name: 'Save meeting' }).click();

  // The meeting page: company, people, agenda, internal notes and its reference.
  await expect(page.getByRole('heading', { name: 'Initial discovery call – Binary Research', level: 1 })).toBeVisible();
  await expect(page.getByText(/^MTG-\d{5}$/)).toBeVisible();
  const people = page.getByRole('table');
  await expect(people.getByRole('cell', { name: 'Priya Shah' })).toBeVisible();
  await expect(people.getByRole('cell', { name: 'rahul@binary.example' })).toBeVisible();
  await expect(page.getByText('They are price sensitive')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Join meeting' })).toHaveAttribute('href', 'https://zoom.example/j/123');
  await axe(page);
  await shot(page, '03-meeting-page', true);

  // Two more that day, one at the same time: all three stay visible.
  await post(page, '/meeting-center', { title: 'Business discussion', meetingType: 'business', startAt: iso(day, '11:00'), endAt: iso(day, '12:00'), timeZone: TZ, platform: 'EXTERNAL', platformName: 'Teams' });
  await post(page, '/meeting-center', { title: 'Follow-up call', meetingType: 'follow_up', companyId: binary.id, startAt: iso(day, '15:00'), endAt: iso(day, '15:30'), timeZone: TZ, platform: 'SAMPCONNECT' });

  await page.goto('/app/meetings?tab=calendar');
  // The month grid also shows the edges of the next month, so the day is there even at the end of a month.
  const cellDay = page.getByRole('button', { name: new RegExp(`^Open \\w+, \\w+ ${Number(day.slice(8))}$`) }).last();
  await expect(cellDay).toBeVisible();
  await cellDay.click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByText('3 meetings')).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Binary Research' })).toHaveCount(2);
  await expect(panel.getByRole('link', { name: 'Business discussion' })).toBeVisible();
  await shot(page, '05-day-panel');
  await page.keyboard.press('Escape');
  await shot(page, '04-month');
  await axe(page);

  await page.getByRole('tab', { name: 'Week' }).click();
  await expect(page.getByRole('link', { name: /Binary Research/ }).first()).toBeVisible();
  await shot(page, '06-week');
  await page.getByRole('tab', { name: 'Year' }).click();
  await expect(page.getByRole('button', { name: /meetings: 3/ })).toBeVisible();
  await shot(page, '07-year');
  await page.getByRole('tab', { name: 'Agenda' }).click();
  await expect(page.getByText('Follow-up call')).toBeVisible();
  await shot(page, '08-agenda');

  // The dashboard counts them and lists the next ones.
  await page.goto('/app/meetings');
  await expect(page.getByRole('heading', { name: 'Next meetings' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^3\s*Upcoming/ })).toBeVisible();
  await axe(page);
  await shot(page, '01-dashboard', true);

  // Move the first meeting: the old time stays in its history.
  await page.getByRole('link', { name: 'Binary Research' }).first().click();
  await page.getByRole('button', { name: 'Edit or reschedule' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit meeting' });
  await edit.getByLabel('Start time').fill('16:00');
  await edit.getByLabel(/Why it moves/).fill('Client asked for the afternoon');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Rescheduled', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Moved from .* to .*: Client asked for the afternoon/)).toBeVisible();

  // The company page lists its meetings.
  await page.goto(`/app/companies/${binary.id}`);
  const section = page.getByTestId('company-meetings');
  await expect(section.getByText('2 coming · 0 past')).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await shot(page, '09-company-meetings');
});
