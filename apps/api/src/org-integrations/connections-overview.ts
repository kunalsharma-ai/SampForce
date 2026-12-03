import type { ApiKey, AppConnection, Dialer, IntegrationConnection, OrgIntegration, Webhook } from '@dealflow/database';
import {
  ATTENTION_STATES,
  type ConnectionDetailItem,
  type ConnectionsOverview,
  type ConnectionSummary,
  type IntegrationEntry,
  ORG_INTEGRATION_STATUS_TO_STATE,
  OWN_AI_NAMES,
  type OrgIntegrationState,
} from '@dealflow/types';

/**
 * "Your connections" (ADR 0110): turns every kind of saved connection into one row shape. Pure functions over rows the
 * service has loaded, so the mapping is easy to test. Nothing here opens a sealed secret: a secret shows only as
 * "Saved" or the hint ("••••1234") its own screen already shows.
 */

export const SAVED = 'Saved';

type Err = { at: string; message: string } | null | undefined;

/** connected when the last check passed, error when the last check failed, untested when there was none. */
function fromChecks(lastOkAt: string | null | undefined, lastError: Err): { state: OrgIntegrationState; at: string | null; error: string | null } {
  if (lastError && (!lastOkAt || lastError.at > lastOkAt)) return { state: 'error', at: lastError.at, error: lastError.message };
  if (lastOkAt) return { state: 'connected', at: lastOkAt, error: null };
  return { state: 'untested', at: null, error: null };
}

const item = (label: string, value: string | number | null | undefined, secret = false): ConnectionDetailItem[] =>
  value === null || value === undefined || value === '' ? [] : [{ label, value: String(value), ...(secret ? { secret: true } : {}) }];

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

const SECURITY: Record<string, string> = { tls: 'SSL/TLS', starttls: 'STARTTLS', none: 'None' };

const base = (over: Partial<ConnectionSummary> & Pick<ConnectionSummary, 'id' | 'source' | 'key' | 'name' | 'category' | 'label' | 'state'>): ConnectionSummary => ({
  account: null,
  details: [],
  note: null,
  lastCheckedAt: null,
  lastError: null,
  connectedAt: null,
  connectedBy: null,
  owner: null,
  panel: null,
  href: null,
  testPath: null,
  ...over,
});

/** A catalogue connection (OrgIntegration): its fields by their labels, secrets as their saved hint. */
export function catalogueRow(r: OrgIntegration, entry: IntegrationEntry | undefined, people: Map<string, string>, webhookUrl: string | null): ConnectionSummary {
  const config = (r.config ?? {}) as Record<string, string>;
  const hints = (r.secretHints ?? {}) as Record<string, string>;
  const fields = entry?.fields ?? [];
  const details: ConnectionDetailItem[] = [];
  for (const f of fields) {
    if (f.kind === 'secret') details.push(...item(f.label, hints[f.key] ?? null, true));
    else details.push(...item(f.label, config[f.key]));
  }
  // Values saved under keys the entry no longer lists (a custom API that changed) still show.
  for (const [k, v] of Object.entries(config)) if (!fields.some((f) => f.key === k)) details.push(...item(k, v));
  if (webhookUrl) details.push({ label: 'Address the provider posts to', value: webhookUrl });
  const state = ORG_INTEGRATION_STATUS_TO_STATE[r.status];
  return base({
    id: `org:${r.id}`,
    source: 'catalogue',
    key: r.key,
    name: entry?.name ?? r.key,
    category: entry?.category ?? 'custom',
    label: r.label,
    state,
    account: r.account,
    details,
    note: state === 'prepared' ? 'Prepared for you. Add the keys and test it to switch it on.' : null,
    lastCheckedAt: iso(r.lastTestedAt),
    lastError: r.lastError,
    connectedAt: iso(r.createdAt),
    connectedBy: r.createdById ? (people.get(r.createdById) ?? null) : null,
    panel: { kind: 'org', id: r.id },
    testPath: state === 'prepared' || state === 'connecting' ? null : `/org-integrations/${r.id}/test`,
  });
}

type Settings = Record<string, unknown>;
const str = (s: Settings, k: string) => (typeof s[k] === 'string' && s[k] ? (s[k] as string) : null);

/** The built-in apps and own servers, all saved as one AppConnection per provider. */
export function appRow(c: AppConnection, people: Map<string, string>): ConnectionSummary | null {
  if (c.status === 'DISCONNECTED') return null;
  const s = (c.settings ?? {}) as Settings;
  const common = {
    connectedAt: iso(c.createdAt),
    connectedBy: people.get(c.connectedById) ?? null,
    account: c.accountName || null,
    lastError: c.lastError,
    lastCheckedAt: iso(c.lastUsedAt),
  };
  const appState: OrgIntegrationState = c.status === 'ERROR' ? 'error' : 'connected';
  switch (c.provider) {
    case 'SMTP': {
      const check = fromChecks(str(s, 'lastOkAt'), s.lastError as Err);
      const from = str(s, 'fromAddress');
      const fromName = str(s, 'fromName');
      return base({
        ...common,
        id: 'app:SMTP',
        source: 'own_server',
        key: 'smtp',
        name: 'Email server (SMTP)',
        category: 'communication',
        label: from ?? 'Email server',
        account: from,
        state: check.state,
        lastCheckedAt: check.at,
        lastError: check.error,
        details: [
          ...item('Server', s.host ? `${String(s.host)}:${String(s.port ?? '')}` : null),
          ...item('Security', SECURITY[String(s.security)] ?? null),
          ...item('User name', str(s, 'username')),
          { label: 'Password', value: SAVED, secret: true },
          ...item('Sends from', from ? (fromName ? `${fromName} <${from}>` : from) : null),
        ],
        panel: { kind: 'smtp' },
        testPath: '/own-servers/email/test',
      });
    }
    case 'AI': {
      const providers = Array.isArray(s.providers) ? (s.providers as { kind: keyof typeof OWN_AI_NAMES; model?: string; baseUrl?: string | null; keyHint?: string | null; lastOkAt?: string | null; lastError?: Err }[]) : [];
      if (!providers.length) return null;
      const checks = providers.map((p) => fromChecks(p.lastOkAt, p.lastError));
      const failing = checks.find((x) => x.state === 'error');
      const ok = checks.filter((x) => x.state === 'connected').sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))[0];
      return base({
        ...common,
        id: 'app:AI',
        source: 'own_server',
        key: 'own_ai',
        name: 'Your own AI keys',
        category: 'ai',
        label: providers.map((p) => OWN_AI_NAMES[p.kind] ?? p.kind).join(', '),
        account: null,
        state: failing ? 'error' : ok ? 'connected' : 'untested',
        lastCheckedAt: failing?.at ?? ok?.at ?? null,
        lastError: failing?.error ?? null,
        details: [
          ...providers.map((p) => ({ label: OWN_AI_NAMES[p.kind] ?? p.kind, value: [p.model, p.baseUrl, p.keyHint ? `key ${p.keyHint}` : null].filter(Boolean).join(' · ') || SAVED })),
          { label: 'Shared SampForce AI as backup', value: s.useShared === false ? 'No' : 'Yes' },
        ],
        panel: { kind: 'ai' },
      });
    }
    case 'WHATSAPP':
      return base({
        ...common,
        id: 'app:WHATSAPP',
        source: 'app',
        key: 'whatsapp',
        name: 'WhatsApp Business',
        category: 'communication',
        label: str(s, 'verifiedName') ?? c.accountName,
        state: appState,
        details: [
          ...item('Phone number', str(s, 'displayPhoneNumber')),
          ...item('Phone number ID', str(s, 'phoneNumberId')),
          ...item('Business account ID', str(s, 'wabaId')),
          { label: 'Access token and app secret', value: SAVED, secret: true },
          ...item('Callback address', str(s, 'webhookUrl')),
        ],
        note: s.lastWebhookAt ? null : 'Waiting for Meta’s first message: add the callback address and verify token in your Meta app.',
        panel: { kind: 'whatsapp' },
      });
    case 'TWILIO':
      return base({
        ...common,
        id: 'app:TWILIO',
        source: 'app',
        key: 'twilio_sms',
        name: 'SMS (Twilio)',
        category: 'communication',
        label: str(s, 'fromNumber') ?? c.accountName,
        state: appState,
        details: [
          ...item('Account', str(s, 'friendlyName')),
          ...item('Account SID', str(s, 'accountSid')),
          ...item('Sends from', str(s, 'fromNumber')),
          { label: 'Auth token', value: SAVED, secret: true },
          ...item('Incoming messages address', str(s, 'inboundUrl')),
          ...(s.trial ? [{ label: 'Account type', value: 'Trial' }] : []),
        ],
        note: s.lastWebhookAt ? null : 'Waiting for Twilio’s first incoming message: set the incoming address on your number.',
        panel: { kind: 'twilio' },
      });
    case 'PAYMENTS':
      return base({
        ...common,
        id: 'app:PAYMENTS',
        source: 'app',
        key: str(s, 'provider') === 'razorpay' ? 'razorpay_payments' : 'stripe_payments',
        name: str(s, 'provider') === 'razorpay' ? 'Razorpay (card payments)' : 'Stripe (card payments)',
        category: 'payments',
        label: c.accountName,
        state: appState,
        details: [
          ...item('Provider', str(s, 'provider') === 'razorpay' ? 'Razorpay' : 'Stripe'),
          ...item('Mode', str(s, 'mode') === 'live' ? 'Live' : 'Test mode'),
          { label: 'Keys and webhook secret', value: SAVED, secret: true },
          ...item('Webhook address', str(s, 'webhookUrl')),
        ],
        note: s.lastWebhookAt ? null : 'No payment confirmation has arrived yet: add the webhook address in your provider’s dashboard.',
        panel: { kind: 'payments' },
      });
    case 'DOCUSIGN':
      return base({
        ...common,
        id: 'app:DOCUSIGN',
        source: 'app',
        key: 'docusign',
        name: 'DocuSign',
        category: 'documents',
        label: c.accountName,
        state: appState,
        details: [...item('Account', c.accountName), ...item('Account ID', c.externalAccountId), { label: 'Sign-in', value: SAVED, secret: true }],
        panel: { kind: 'docusign' },
      });
    case 'SAMPBIDX': {
      const check = (s.lastCheck ?? null) as { at: string; ok: boolean; message: string | null } | null;
      if (!str(s, 'baseUrl')) return null;
      return base({
        ...common,
        id: 'app:SAMPBIDX',
        source: 'app',
        key: 'sampbidx',
        name: 'SampBidx',
        category: 'sampledge',
        label: str(s, 'accountName') ?? c.accountName,
        state: c.status === 'ERROR' || (check && !check.ok) ? 'error' : 'connected',
        lastCheckedAt: check?.at ?? common.lastCheckedAt,
        lastError: check && !check.ok ? check.message : c.lastError,
        details: [
          ...item('SampBidx address', str(s, 'baseUrl')),
          ...item('Account', str(s, 'accountName')),
          { label: 'API key', value: SAVED, secret: true },
          ...item('Callback address', str(s, 'callbackUrl')),
        ],
        note: s.lastCallbackAt ? null : 'Status updates start when SampBidx sends its first signed callback.',
        panel: { kind: 'sampbidx' },
        testPath: '/apps/sampbidx/diagnose',
      });
    }
    default:
      return null;
  }
}

/** A company dialer, managed in Calls. */
export function dialerRow(d: Dialer, people: Map<string, string>): ConnectionSummary | null {
  if (d.deletedAt) return null;
  const state: OrgIntegrationState = !d.active ? 'disconnected' : d.status === 'CONNECTED' ? 'connected' : d.status === 'FAILED' ? 'error' : 'untested';
  return base({
    id: `dialer:${d.id}`,
    source: 'dialer',
    key: 'cloud_dialer',
    name: 'Company dialer',
    category: 'telephony',
    label: d.name,
    state,
    account: d.provider,
    details: [...item('Provider', d.provider), ...item('Type', d.kind), ...item('Caller phone', d.agentPhone), ...(d.secretsEncrypted || d.oauthTokenEncrypted ? [{ label: 'Keys', value: SAVED, secret: true }] : [])],
    lastCheckedAt: iso(d.statusAt),
    lastError: state === 'error' ? d.statusMessage : null,
    connectedAt: iso(d.createdAt),
    connectedBy: people.get(d.userId) ?? null,
    href: '/app/calls?tab=settings&dialer=company',
    testPath: `/calls/dialers/${d.id}/test`,
  });
}

/** IntegrationConnection.settings of an IMAP mailbox (inbox thread, 2026-12-02); absent on Google/Microsoft rows. */
interface MailboxSettings {
  auth?: 'password' | 'microsoft';
  preset?: string;
  imap?: { host?: string; port?: number; security?: string };
  smtp?: { host?: string; port?: number; security?: string };
  username?: string;
  displayName?: string;
}

const MAILBOX_NAMES: Record<string, string> = { GOOGLE: 'Gmail and Google Calendar', MICROSOFT: 'Outlook and Microsoft calendar', IMAP: 'Email inbox (IMAP)' };

/** One person's linked mailbox. Only the account and its health show here; the mail stays private to its owner. */
export function mailboxRow(m: IntegrationConnection, people: Map<string, string>, me: string): ConnectionSummary | null {
  const provider = String(m.provider);
  const s = ((m as IntegrationConnection & { settings?: unknown }).settings ?? {}) as MailboxSettings;
  const state: OrgIntegrationState = m.status === 'DISCONNECTED' ? 'disconnected' : m.status === 'ERROR' ? 'error' : m.lastSyncAt ? 'connected' : 'untested';
  if (state === 'disconnected') return null;
  const imap = provider === 'IMAP';
  const server = (x?: { host?: string; port?: number; security?: string }) => (x?.host ? `${x.host}:${x.port ?? ''}${x.security ? ` (${SECURITY[x.security] ?? x.security})` : ''}` : null);
  return base({
    id: `mailbox:${m.id}`,
    source: 'mailbox',
    key: imap ? 'imap_mailbox' : provider === 'GOOGLE' ? 'google_mailbox' : 'microsoft_mailbox',
    name: MAILBOX_NAMES[provider] ?? 'Mailbox',
    category: 'calendar',
    label: m.accountEmail,
    state,
    account: m.accountEmail,
    owner: people.get(m.userId) ?? null,
    details: [
      ...item('Email address', m.accountEmail),
      ...(imap
        ? [
            ...item('Signed in with', s.auth === 'microsoft' ? 'Microsoft' : 'Password'),
            ...item('Incoming mail (IMAP)', server(s.imap)),
            ...item('Outgoing mail (SMTP)', server(s.smtp)),
            ...item('User name', s.username),
            ...(s.auth === 'microsoft' ? [] : [{ label: 'Password', value: SAVED, secret: true }]),
          ]
        : [{ label: 'Sign-in', value: SAVED, secret: true }]),
    ],
    lastCheckedAt: iso(m.lastSyncAt),
    lastError: m.lastError,
    connectedAt: iso(m.createdAt),
    connectedBy: people.get(m.userId) ?? null,
    note: m.userId === me ? null : 'A personal mailbox: only its owner can read its mail.',
    panel: imap ? null : { kind: 'mailbox' },
    href: imap ? '/app/mail/connect' : null,
  });
}

export function apiKeyRow(k: ApiKey, people: Map<string, string>, now = new Date()): ConnectionSummary | null {
  if (k.revokedAt || (k.expiresAt && k.expiresAt <= now)) return null;
  return base({
    id: `api_key:${k.id}`,
    source: 'api_key',
    key: 'api_keys',
    name: 'API key',
    category: 'developer',
    label: k.name,
    state: 'connected',
    details: [
      { label: 'Key', value: `${k.prefix}••••`, secret: true },
      ...item('Access', k.scopes.length ? k.scopes.join(', ') : null),
      ...item('Expires', k.expiresAt ? k.expiresAt.toISOString().slice(0, 10) : 'Never'),
    ],
    lastCheckedAt: iso(k.lastUsedAt),
    connectedAt: iso(k.createdAt),
    connectedBy: people.get(k.createdById) ?? null,
    note: k.lastUsedAt ? null : 'Not used yet.',
    panel: { kind: 'api_keys' },
  });
}

export function webhookRow(w: Webhook, people: Map<string, string>): ConnectionSummary | null {
  if (w.deletedAt) return null;
  const state: OrgIntegrationState = !w.active ? 'disconnected' : w.consecutiveFailures > 0 ? 'error' : 'connected';
  return base({
    id: `webhook:${w.id}`,
    source: 'webhook',
    key: 'outgoing_webhooks',
    name: w.source === 'zapier' ? 'Zapier' : 'Outgoing webhook',
    category: 'developer',
    label: w.url,
    state,
    details: [...item('Address', w.url), ...item('Events', w.events.join(', ')), { label: 'Signing secret', value: SAVED, secret: true }],
    lastError: w.disabledReason ?? (w.consecutiveFailures > 0 ? `${w.consecutiveFailures} deliveries in a row failed.` : null),
    connectedAt: iso(w.createdAt),
    connectedBy: people.get(w.createdById) ?? null,
    panel: { kind: 'webhooks' },
  });
}

/** Problems first, then the newest. Switched-off rows (an inactive webhook or dialer) stay in the list, last. */
export function overviewOf(rows: (ConnectionSummary | null)[]): ConnectionsOverview {
  const rank = (s: OrgIntegrationState) => (ATTENTION_STATES.includes(s) ? 0 : s === 'untested' || s === 'connecting' ? 1 : s === 'connected' ? 2 : 3);
  const connections = rows.filter((r): r is ConnectionSummary => !!r).sort((a, b) => rank(a.state) - rank(b.state) || (b.connectedAt ?? '').localeCompare(a.connectedAt ?? ''));
  return {
    connections,
    totals: {
      all: connections.length,
      working: connections.filter((c) => c.state === 'connected').length,
      attention: connections.filter((c) => ATTENTION_STATES.includes(c.state)).length,
      untested: connections.filter((c) => c.state === 'untested' || c.state === 'connecting').length,
    },
  };
}

/**
 * SMTP and IMAP are managed in Communication Settings (ADR 0116), not here: one row says how many there are and
 * whether any needs attention, and opens that section.
 */
export function communicationRow(
  conns: { kind: string; status: string; lastOkAt: Date | null; lastError: string | null; lastErrorAt: Date | null; address: string; createdAt: Date }[],
): ConnectionSummary | null {
  if (!conns.length) return null;
  const failing = conns.filter((c) => c.status === 'ERROR' || (c.status === 'ACTIVE' && !!c.lastError && (!c.lastOkAt || (c.lastErrorAt ?? c.createdAt) >= c.lastOkAt)));
  const smtp = conns.filter((c) => c.kind === 'SMTP').length;
  const imap = conns.filter((c) => c.kind === 'IMAP').length;
  const addresses = new Set(conns.map((c) => c.address)).size;
  const lastOk = conns.map((c) => c.lastOkAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  return base({
    id: 'communication:email',
    source: 'own_server',
    key: 'communication_settings',
    name: 'Email accounts (SMTP and IMAP)',
    category: 'communication',
    label: `${addresses} email address${addresses === 1 ? '' : 'es'}`,
    state: failing.length ? 'error' : lastOk ? 'connected' : 'untested',
    details: [
      { label: 'SMTP connections', value: String(smtp) },
      { label: 'IMAP connections', value: String(imap) },
      ...(failing.length ? [{ label: 'Need attention', value: String(failing.length) }] : []),
    ],
    lastCheckedAt: iso(lastOk),
    lastError: failing[0]?.lastError ?? null,
    connectedAt: iso(conns.map((c) => c.createdAt).sort((a, b) => a.getTime() - b.getTime())[0]),
    note: 'Managed in Communication Settings: add accounts, test them and choose who may use them there.',
    href: '/app/communication-settings',
  });
}
