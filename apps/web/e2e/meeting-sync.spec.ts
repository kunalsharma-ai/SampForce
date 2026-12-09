import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Meetings with SampConnect, contract v2 (ADR 0146), against the SampConnect calendar stand-in on port 4995: a meeting
 * made here goes there, a meeting made in SampConnect comes here under its company, a repeated delivery is ignored,
 * and the sync log shows each step, also on the meeting page.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const TZ = 'Asia/Kolkata';
const KEY = 'scc_test_key_0123456789abcdef';
const SECRET = 'sampconnect-calendar-secret-0123456789';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, timezoneId: TZ });

async function shot(page: Page, name: string) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`/api/v1${path}`, { headers: ORIGIN, data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function hook(page: Page, connectionId: string, body: object) {
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000);
  const sig = `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex')}`;
  const res = await page.request.post(`/api/v1/hooks/sampconnect-calendar/${connectionId}`, { headers: { 'content-type': 'application/json', 'x-sampforce-signature': sig }, data: raw });
  expect(res.status(), await res.text()).toBe(200);
}

const at = (days: number, hhmm: string) => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86_400_000));
  return new Date(`${day}T${hhmm}:00+05:30`).toISOString();
};

test('meetings go to SampConnect and come back from it, with every step in the sync log', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Frequent Research');
  const binary = await post(page, '/companies', { name: 'Binary Research', domain: 'binary.example' });
  const connection = await post(page, '/org-integrations', { key: 'sampconnect_calendar', label: 'SampConnect', values: { base_url: 'http://127.0.0.1:4995', api_key: KEY, webhook_secret: SECRET } });
  const ours = await post(page, '/meeting-center', { title: 'Requirement gathering', meetingType: 'requirements', companyId: binary.id, startAt: at(2, '11:00'), endAt: at(2, '12:00'), timeZone: TZ, platform: 'SAMPCONNECT' });

  // Made in SampConnect: comes in under Binary Research. Sent twice, it is taken in once.
  const eventId = `evt_e2e_${Date.now()}`;
  const created = { id: `dlv_${eventId}`, event: 'calendar.event.created', data: { eventId, title: 'Panel review', start: at(3, '15:00'), end: at(3, '15:45'), timeZone: TZ, status: 'confirmed', joinUrl: 'https://connect.example.com/room/xyz', attendees: [{ name: 'Priya Shah', email: 'priya@binary.example' }], revision: 1 } };
  await hook(page, connection.id, created);
  await hook(page, connection.id, created);

  await page.goto('/app/meetings?tab=upcoming');
  await expect(page.getByText('Panel review', { exact: true })).toHaveCount(1);
  // The chip in the page header (it always ends with "Sync log"); meeting rows also name SampConnect.
  const chip = page.getByRole('button', { name: /^(Synced with SampConnect|SampConnect: could not read the calendar).*Sync log$/ });
  await expect(chip).toBeVisible({ timeout: 15_000 });
  await chip.click();
  const dialog = page.getByRole('dialog', { name: 'SampConnect calendar sync' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Meeting made in SampConnect').first()).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText(/Taken in as MTG-\d{5}, company Binary Research/)).toBeVisible();
  await expect(dialog.getByText('Sent a new meeting')).toBeVisible();
  await expect(dialog.getByRole('link', { name: /Requirement gathering/ }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Sync now' }).click();
  await expect(dialog.getByRole('status')).toContainText('Up to date');
  const r = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  await shot(page, '10-sync-log');
  await page.keyboard.press('Escape');

  // Moved in SampConnect: the meeting follows, and its page shows where the change came from.
  await hook(page, connection.id, { id: `dlv_${eventId}_u`, event: 'calendar.event.updated', data: { eventId, start: at(3, '16:00'), end: at(3, '16:45'), revision: 2 } });
  const rows = (await (await page.request.get('/api/v1/meeting-center?scope=upcoming')).json()) as { id: string; title: string }[];
  await page.goto(`/app/meetings/${rows.find((m) => m.title === 'Panel review')!.id}`);
  await expect(page.getByRole('heading', { name: 'Panel review', level: 1 })).toBeVisible();
  await expect(page.getByText(/Moved in SampConnect from .* to /)).toBeVisible();
  await page.getByText('Sync log', { exact: true }).click();
  await expect(page.getByText('Changed in SampConnect')).toBeVisible();
  await shot(page, '11-meeting-from-sampconnect');

  await page.goto(`/app/meetings/${ours.id}`);
  await expect(page.getByText('In SampConnect')).toBeVisible();
});
