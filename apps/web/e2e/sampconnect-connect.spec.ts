import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Connecting the SampConnect calendar the way SampConnect's handover guide describes (ADR 0148), against the stand-in
 * on port 4995: the admin pastes only the address and key, SampForce makes the signing secret and shows it next to the
 * webhook address to copy into SampConnect, and Add meeting offers SampConnect's audio-only room.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const KEY = 'scc_test_key_0123456789abcdef';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

test('the SampConnect calendar connection shows the webhook address and the secret SampForce made', async ({ page }) => {
  test.setTimeout(60_000);
  await signUp(page, 'Frequent Research');
  const res = await page.request.post('/api/v1/org-integrations', { headers: ORIGIN, data: { key: 'sampconnect_calendar', label: 'SampConnect calendar', values: { base_url: 'http://127.0.0.1:4995', api_key: KEY } } });
  expect(res.ok(), await res.text()).toBe(true);
  const connection = (await res.json()) as { id: string; sharedSecret: { value: string } | null };
  expect(connection.sharedSecret?.value).toMatch(/^whsec_/);

  await page.goto(`/app/integrations?open=org:${connection.id}`);
  const card = page.locator('[data-webhook-url]');
  await expect(card).toContainText(`/api/v1/hooks/sampconnect-calendar/${connection.id}`);
  const secret = card.locator('[data-shared-secret]');
  await expect(secret).toContainText('Webhook signing secret');
  await expect(secret).not.toContainText(connection.sharedSecret!.value);
  await secret.getByRole('button', { name: 'Show' }).click();
  await expect(secret).toContainText(connection.sharedSecret!.value);
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'sampconnect-connection-secret');
  const axe = await new AxeBuilder({ page }).include('[data-webhook-url]').analyze();
  expect(axe.violations).toEqual([]);

  await page.goto('/app/meetings');
  await page.getByRole('button', { name: /^Add meeting$/ }).first().click();
  const media = page.locator('[data-meeting-media]');
  await expect(media.getByRole('radio', { name: 'Video call' })).toHaveAttribute('aria-checked', 'true');
  await media.getByRole('radio', { name: 'Audio only' }).click();
  await expect(media.getByRole('radio', { name: 'Audio only' })).toHaveAttribute('aria-checked', 'true');
  await shot(page, 'sampconnect-audio-room');
});
