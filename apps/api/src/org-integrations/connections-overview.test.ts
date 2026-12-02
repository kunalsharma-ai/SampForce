import type { AppConnection, IntegrationConnection } from '@dealflow/database';
import { describe, expect, it } from 'vitest';
import { appRow, mailboxRow, overviewOf } from './connections-overview';

const people = new Map([['u1', 'Kunal'], ['u2', 'Asha']]);
const app = (provider: string, settings: object, extra: Partial<AppConnection> = {}): AppConnection =>
  ({ id: 'a1', tenantId: 't', provider, externalAccountId: 'x', accountName: 'acct', scopes: [], credentialsEncrypted: 'sealed', settings, status: 'CONNECTED', lastError: null, lastUsedAt: null, connectedById: 'u1', createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01'), ...extra }) as AppConnection;
const mailbox = (provider: string, extra: object = {}): IntegrationConnection =>
  ({ id: 'm1', tenantId: 't', userId: 'u2', provider, accountEmail: 'asha@fr.test', scopes: [], credentialsEncrypted: 'sealed', status: 'CONNECTED', mailCursor: null, calendarCursor: null, lastSyncAt: new Date('2026-12-02'), nextSyncAt: new Date(), consecutiveFailures: 0, lastError: null, createdAt: new Date('2026-12-01'), updatedAt: new Date(), ...extra }) as unknown as IntegrationConnection;

describe('Your connections rows (ADR 0110)', () => {
  it('own AI keys: one row, failing when any provider failed last, keys only as hints', () => {
    const r = appRow(
      app('AI', {
        useShared: true,
        providers: [
          { kind: 'openai', model: 'gpt-4o-mini', baseUrl: null, keyHint: '••••abcd', lastOkAt: '2026-12-01T10:00:00Z', lastError: null },
          { kind: 'gemini', model: 'gemini-2.0-flash', baseUrl: null, keyHint: '••••wxyz', lastOkAt: '2026-12-01T09:00:00Z', lastError: { at: '2026-12-01T11:00:00Z', message: 'Quota exceeded' } },
        ],
      }),
      people,
    )!;
    expect(r).toMatchObject({ id: 'app:AI', key: 'own_ai', state: 'error', lastError: 'Quota exceeded', panel: { kind: 'ai' } });
    expect(r.details[0]!.value).toContain('key ••••abcd');
  });

  it('a disconnected app, or SampBidx without an address, is not listed', () => {
    expect(appRow(app('TWILIO', {}, { status: 'DISCONNECTED' }), people)).toBeNull();
    expect(appRow(app('SAMPBIDX', { baseUrl: '' }), people)).toBeNull();
  });

  it('an IMAP mailbox shows its servers and links to the mail settings; someone else’s mail stays private', () => {
    const r = mailboxRow(
      mailbox('IMAP', { settings: { auth: 'password', preset: 'outlook', imap: { host: 'outlook.office365.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' }, username: 'asha@fr.test' } }),
      people,
      'u1',
    )!;
    expect(r).toMatchObject({ key: 'imap_mailbox', name: 'Email inbox (IMAP)', owner: 'Asha', state: 'connected', panel: null, href: '/app/mail/connect' });
    expect(r.details).toEqual(
      expect.arrayContaining([
        { label: 'Incoming mail (IMAP)', value: 'outlook.office365.com:993 (SSL/TLS)' },
        { label: 'Outgoing mail (SMTP)', value: 'smtp.office365.com:587 (STARTTLS)' },
        { label: 'Password', value: 'Saved', secret: true },
      ]),
    );
    expect(r.note).toContain('only its owner');
    expect(mailboxRow(mailbox('IMAP', { settings: { auth: 'microsoft' } }), people, 'u2')!.details).toEqual(expect.arrayContaining([{ label: 'Signed in with', value: 'Microsoft' }]));
  });

  it('counts and orders: problems first, then not tested, then working, then off', () => {
    const o = overviewOf([
      appRow(app('DOCUSIGN', {}), people),
      appRow(app('SMTP', { host: 'h', port: 25, security: 'none', fromAddress: 'a@b.test', lastOkAt: null, lastError: null }), people),
      mailboxRow(mailbox('GOOGLE', { status: 'ERROR', lastError: 'Sign in again' }), people, 'u2'),
      null,
    ]);
    expect(o.connections.map((c) => c.state)).toEqual(['error', 'untested', 'connected']);
    expect(o.totals).toEqual({ all: 3, working: 1, attention: 1, untested: 1 });
  });
});
