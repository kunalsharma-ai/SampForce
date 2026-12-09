import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConnectionsOverview, ConnectionSummary } from '@dealflow/types';
import { api, asTenant, giveIntegrations, registerUser, setPlan, startApp, type TestUser, workspacePerson } from './helpers';

/**
 * "Your connections" (ADR 0110): every connection an organisation has, in one list, wherever it was set up. Kunal
 * (2026-12-02) connected an email server (SMTP) and it did not show under Integrations, because the list only had
 * catalogue connections and company dialers. Now the email server, AI keys, apps, dialers, mailboxes, API keys and
 * webhooks are all listed, with what was entered and secrets hidden.
 */
describe('Your connections (ADR 0110)', () => {
  let app: INestApplication;
  let owner: TestUser;
  let other: TestUser;
  let userId = '';
  let base = '';
  const TOKEN = 'overview-token-5678';
  const SMTP_PASSWORD = 'smtp-password-never-shown';
  const server: Server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.headers['x-token'] === TOKEN) return void res.end(JSON.stringify({ name: 'Acme Ops' }));
    res.statusCode = 401;
    res.end('{}');
  });
  const h = () => api(owner);
  const overview = async (u = owner) => (await api(u).get('/org-integrations/overview').expect(200)).body as ConnectionsOverview;
  const row = (o: ConnectionsOverview, id: string) => o.connections.find((c) => c.id === id) as ConnectionSummary;

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    app = await startApp();
    owner = await registerUser(app, 'Overview Co');
    other = await registerUser(app, 'Someone Else');
    await setPlan(owner.tenantId, 'enterprise_plus');
    await giveIntegrations(owner.tenantId, 'custom_rest');
    userId = ((await h().get('/auth/me').expect(200)).body as { user: { id: string } }).user.id;
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it('starts empty', async () => {
    expect(await overview()).toEqual({ connections: [], totals: { all: 0, working: 0, attention: 0, untested: 0 } });
  });

  it('moves the email server (SMTP) to Communication Settings and lists one row that opens it, with no secret (ADR 0116)', async () => {
    await asTenant(owner.tenantId, (tx) =>
      tx.appConnection.create({
        data: {
          tenantId: owner.tenantId,
          provider: 'SMTP',
          externalAccountId: 'smtp',
          accountName: 'smtp.office365.com:587',
          scopes: [],
          credentialsEncrypted: `sealed:${SMTP_PASSWORD}`,
          settings: { host: 'smtp.office365.com', port: 587, security: 'starttls', username: 'kunal@frequentresearch.test', fromAddress: 'sales@frequentresearch.test', fromName: 'Frequent Research', lastOkAt: new Date().toISOString(), lastError: null },
          connectedById: userId,
        },
      }),
    );
    const o = await overview();
    expect(o.connections.find((c) => c.id === 'app:SMTP')).toBeUndefined();
    const email = row(o, 'communication:email');
    expect(email).toMatchObject({ key: 'communication_settings', name: 'Email accounts (SMTP)', state: 'connected', label: '1 email address', href: '/app/communication-settings' });
    expect(email.details).toEqual(expect.arrayContaining([{ label: 'SMTP connections', value: '1' }]));
    expect(JSON.stringify(o)).not.toContain(SMTP_PASSWORD);
    expect(o.totals).toEqual({ all: 1, working: 1, attention: 0, untested: 0 });
    // Moved, not copied: the old row is gone and the registry holds the sealed password as it was.
    const moved = await asTenant(owner.tenantId, async (tx) => ({
      apps: await tx.appConnection.count({ where: { tenantId: owner.tenantId, provider: 'SMTP' } }),
      conn: await tx.emailConnection.findFirstOrThrow({ where: { tenantId: owner.tenantId, kind: 'SMTP' } }),
    }));
    expect(moved.apps).toBe(0);
    expect(moved.conn).toMatchObject({ systemSender: true, isDefault: true, host: 'smtp.office365.com', address: 'sales@frequentresearch.test', credentialsEncrypted: `sealed:${SMTP_PASSWORD}` });
  });

  it('shows a failed email connection as needing attention, first in the list', async () => {
    await asTenant(owner.tenantId, async (tx) => {
      const c = await tx.emailConnection.findFirstOrThrow({ where: { tenantId: owner.tenantId, kind: 'SMTP' } });
      await tx.emailConnection.update({ where: { id: c.id }, data: { status: 'ERROR', lastError: 'The server refused the password.', lastErrorAt: new Date(Date.now() + 1000) } });
    });
    const email = row(await overview(), 'communication:email');
    expect(email).toMatchObject({ state: 'error', lastError: 'The server refused the password.' });
  });

  it('lists catalogue connections, apps, company dialers, mailboxes, API keys and webhooks together', async () => {
    const made = (await h().post('/org-integrations', { key: 'custom_rest', label: 'Acme ERP', values: { base_url: base, auth_type: 'header', auth_name: 'X-Token', secret: TOKEN, test_path: '/me' } }).expect(201)).body as { id: string };
    await asTenant(owner.tenantId, async (tx) => {
      await tx.appConnection.create({
        data: {
          tenantId: owner.tenantId,
          provider: 'WHATSAPP',
          externalAccountId: 'hook-wa',
          accountName: 'Frequent Research (+91 98765 43210)',
          scopes: [],
          credentialsEncrypted: 'sealed',
          settings: { phoneNumberId: '1234567890', wabaId: '555', displayPhoneNumber: '+91 98765 43210', verifiedName: 'Frequent Research', webhookUrl: 'https://app.test/api/v1/apps/whatsapp/webhooks/hook-wa', verifyToken: 'verify-token-hidden', lastWebhookAt: null },
          connectedById: userId,
        },
      });
      await tx.dialer.create({ data: { tenantId: owner.tenantId, userId, name: 'Office phones', kind: 'API', provider: 'Exotel', company: true, status: 'CONNECTED', statusAt: new Date() } });
      await tx.integrationConnection.create({ data: { tenantId: owner.tenantId, userId, provider: 'MICROSOFT', accountEmail: 'kunal@frequentresearch.test', scopes: [], credentialsEncrypted: 'sealed', lastSyncAt: new Date() } });
      await tx.apiKey.create({ data: { tenantId: owner.tenantId, name: 'Power BI', prefix: 'sf_live_ab12', keyHash: `hash-${owner.tenantId}`, scopes: ['deals:read'], createdById: userId } });
      await tx.apiKey.create({ data: { tenantId: owner.tenantId, name: 'Old key', prefix: 'sf_live_zz99', keyHash: `hash-old-${owner.tenantId}`, scopes: [], createdById: userId, revokedAt: new Date() } });
      await tx.webhook.create({ data: { tenantId: owner.tenantId, url: 'https://hooks.example.test/sampforce', events: ['deal.won'], secretEncrypted: 'sealed', createdById: userId, consecutiveFailures: 0 } });
    });

    const o = await overview();
    const ids = o.connections.map((c) => c.id).sort();
    expect(ids).toEqual(expect.arrayContaining(['communication:email', `org:${made.id}`, 'app:WHATSAPP']));
    expect(o.connections.filter((c) => c.source === 'dialer')).toHaveLength(1);
    expect(o.connections.filter((c) => c.source === 'mailbox')).toHaveLength(1);
    // A revoked API key is gone; the live one shows only its prefix.
    expect(o.connections.filter((c) => c.source === 'api_key').map((c) => c.label)).toEqual(['Power BI']);
    expect(o.connections.filter((c) => c.source === 'webhook')).toHaveLength(1);
    expect(o.totals).toEqual({ all: 7, working: 6, attention: 1, untested: 0 });
    expect(o.connections[0]!.id).toBe('communication:email');

    const custom = row(o, `org:${made.id}`);
    expect(custom).toMatchObject({ source: 'catalogue', key: 'custom_rest', label: 'Acme ERP', state: 'connected', panel: { kind: 'org', id: made.id }, testPath: `/org-integrations/${made.id}/test` });
    expect(custom.details).toEqual(expect.arrayContaining([expect.objectContaining({ value: base }), expect.objectContaining({ value: '••••5678', secret: true })]));

    const wa = row(o, 'app:WHATSAPP');
    expect(wa).toMatchObject({ key: 'whatsapp', label: 'Frequent Research', panel: { kind: 'whatsapp' } });
    expect(wa.note).toContain('Waiting for Meta');
    expect(wa.details).toEqual(expect.arrayContaining([{ label: 'Phone number', value: '+91 98765 43210' }]));

    const dialer = o.connections.find((c) => c.source === 'dialer')!;
    expect(dialer).toMatchObject({ key: 'cloud_dialer', label: 'Office phones', account: 'Exotel', state: 'connected', href: '/app/calls?tab=settings&dialer=company' });
    const mailbox = o.connections.find((c) => c.source === 'mailbox')!;
    expect(mailbox).toMatchObject({ name: 'Outlook and Microsoft calendar', label: 'kunal@frequentresearch.test', state: 'connected', panel: { kind: 'mailbox' }, note: null });

    const text = JSON.stringify(o);
    for (const secret of [TOKEN, 'verify-token-hidden', 'hash-', 'sealed']) expect(text).not.toContain(secret);
  });

  it('is for the organisation’s own Super Workspace only', async () => {
    expect((await overview(other)).connections).toEqual([]);
    const manager = await workspacePerson(app, owner, 'MANAGER', 'Mona Overview');
    await api(manager).get('/org-integrations/overview').expect(403);
  });
});
