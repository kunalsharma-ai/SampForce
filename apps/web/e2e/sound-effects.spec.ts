import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

const ORIGIN = { origin: 'http://localhost:3000' };
/** Set PREVIEW_DIR to save screenshots of each screen (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function axe(page: Page, include?: string) {
  let b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']);
  if (include) b = b.include(include);
  const r = await b.analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

async function post(req: APIRequestContext, path: string, data: object) {
  const res = await req.post(`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

/** A browser audio stand-in that is always allowed to play: a headless browser has no speakers anyway. */
const FAKE_AUDIO = () => {
  class Node {
    connect(n: unknown) {
      return n;
    }
  }
  class FakeContext {
    state = 'running';
    currentTime = 0;
    destination = new Node();
    resume() {
      return Promise.resolve();
    }
    decodeAudioData() {
      return Promise.resolve({ duration: 0.5 });
    }
    createGain() {
      return Object.assign(new Node(), { gain: { value: 0 } });
    }
    createBufferSource() {
      return Object.assign(new Node(), { buffer: null, start() {}, stop() {} });
    }
  }
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeContext;
};

type Played = { event: string; sound: string; level: number; source: string };
const played = (page: Page) => page.evaluate(() => ((globalThis as { __sfSounds?: Played[] }).__sfSounds ?? []).slice());
const last = async (page: Page) => (await played(page)).at(-1);

async function join(browser: Browser, inviteUrl: string, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: 'reduce' });
  await ctx.addInitScript(FAKE_AUDIO);
  const page = await ctx.newPage();
  const token = inviteUrl.split('/invite/')[1]!;
  const res = await page.request.post('/api/v1/auth/invitations/accept', { data: { token, name, password: 'a-long-password-1' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return page;
}

/**
 * Sound effects (ADR 0143): each kind of event has its own sound and volume. A task assigned to you plays the "new
 * work" sound, finishing it yourself plays the "completed" tick, the person who assigned it hears the same tick from
 * the notification, a silenced kind stays quiet, and the own-actions switch turns off the sounds for your own work.
 */
test('every kind of event has its own sound, for notifications and for your own finished work', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const stamp = Date.now();
  await signUp(page, 'Frequent Research Sounds');
  const m = await post(page.request, '/workspaces', { level: 'MANAGER', name: 'West Sales', person: { inviteEmail: `meera.${stamp}@example.com` } });
  const manager = await join(browser, m.inviteUrl, 'Meera Iyer');
  const perms = await page.request.put(`/api/v1/workspaces/${m.id}/permissions`, { data: { canCreateExecutives: true }, headers: ORIGIN });
  expect(perms.ok()).toBe(true);
  const e = await post(manager.request, '/workspaces', { level: 'EXECUTIVE', name: 'Arjun Rao', person: { inviteEmail: `arjun.${stamp}@example.com` } });
  const executive = await join(browser, e.inviteUrl, 'Arjun Rao');

  // 1. The settings: one row per kind of event with its own sound, saved and kept after a reload.
  await executive.goto('/app/notifications#preferences');
  const effects = executive.locator('[data-sound-effects]');
  await expect(effects.locator('[data-sound-event]')).toHaveCount(14);
  await expect(effects.getByLabel('Calendar and meetings', { exact: true })).toHaveValue('knock');
  await expect(effects.getByLabel('Messages', { exact: true })).toHaveValue('pop');
  await expect(effects.getByLabel('Completed', { exact: true })).toHaveValue('tick');
  const saved = () => executive.waitForResponse((r) => r.url().endsWith('/api/v1/notifications/preferences') && r.request().method() === 'PUT' && r.ok());
  let save = saved();
  await effects.getByLabel('Calendar and meetings', { exact: true }).selectOption('bell');
  await save;
  // Choosing a sound plays it once, so the person hears what they picked.
  expect(await last(executive)).toMatchObject({ event: 'preview', sound: 'bell', source: 'preview' });
  await effects.getByRole('button', { name: 'Play the Messages sound' }).click();
  expect(await last(executive)).toMatchObject({ event: 'preview', sound: 'pop' });
  await executive.reload();
  await expect(executive.locator('[data-sound-effects]').getByLabel('Calendar and meetings', { exact: true })).toHaveValue('bell');
  await executive.locator('[data-sound-effects]').evaluate((n) => n.scrollIntoView({ block: 'start' }));
  await shot(executive, '01-sound-for-each-kind-of-event');
  await axe(executive, '#preferences');

  // 2. A task arrives while SampForce is open: the "new work" sound, at the main volume.
  await executive.goto('/app');
  await expect(executive.locator('[data-notification-bell]')).toBeVisible();
  await executive.waitForTimeout(1500);
  expect((await played(executive)).filter((p) => p.source === 'notification')).toEqual([]);
  const task = await post(manager.request, '/assigned-tasks', { title: 'Send the Q3 tracker quote', workspaceId: e.id });
  await expect.poll(async () => (await played(executive)).find((p) => p.source === 'notification'), { timeout: 15_000 }).toMatchObject({ event: 'task', sound: 'marimba', level: 0.4 });

  // 3. The executive finishes it: their own completion ticks, and the manager hears the same tick from the notification.
  await manager.goto('/app');
  await expect(manager.locator('[data-notification-bell]')).toBeVisible();
  await manager.waitForTimeout(1500);
  await executive.goto(`/app/tasks?task=${task.id}`);
  const dialog = executive.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Mark done' }).click();
  await expect(dialog.locator('[data-task-history]')).toContainText('Status: Open → Done');
  await expect.poll(async () => (await played(executive)).find((p) => p.source === 'own')).toMatchObject({ event: 'completion', sound: 'tick' });
  await expect.poll(async () => (await played(manager)).find((p) => p.source === 'notification'), { timeout: 15_000 }).toMatchObject({ event: 'completion', sound: 'tick' });

  // 4. Silence one kind of event and switch off own-action sounds: neither plays any more.
  await executive.goto('/app/notifications#preferences');
  save = saved();
  await executive.locator('[data-sound-effects]').getByLabel('New work for you', { exact: true }).selectOption('none');
  await save;
  save = saved();
  await executive.getByRole('checkbox', { name: 'Play a sound when I finish something myself' }).click();
  await save;
  await executive.goto('/app');
  await expect(executive.locator('[data-notification-bell]')).toBeVisible();
  await executive.waitForTimeout(1500);
  const quiet = await post(manager.request, '/assigned-tasks', { title: 'Quiet follow-up task', workspaceId: e.id });
  await expect(executive.locator('[data-notification-bell]')).toHaveAttribute('aria-label', /1 unread|2 unread/, { timeout: 15_000 });
  await executive.waitForTimeout(1000);
  expect((await played(executive)).filter((p) => p.source !== 'preview')).toEqual([]);
  await executive.goto(`/app/tasks?task=${quiet.id}`);
  await executive.getByRole('dialog').getByRole('button', { name: 'Mark done' }).click();
  await expect(executive.getByRole('dialog').locator('[data-task-history]')).toContainText('Status: Open → Done');
  await executive.waitForTimeout(500);
  expect((await played(executive)).filter((p) => p.source === 'own')).toEqual([]);
});
