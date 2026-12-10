import { z } from 'zod';
import { PLAN_CODES } from './plan-codes';
import type { FeatureKey } from './features';

/**
 * The API & Integrations catalogue (ADR 0104). Every integration an organisation might ask for, in one list the Console
 * controls (which plans and clients may use each entry, add-ons, limits) and each organisation's Super Workspace
 * connects itself. The Console never enters a client's keys or switches a connection on (Kunal, 2026-11-28).
 *
 * Each entry says honestly how far SampForce goes with it:
 *  - built_in: a full SampForce feature with its own setup screen (SMS, WhatsApp, card payments, SampBidx...).
 *  - connect: SampForce keeps the organisation's keys sealed, tests them against the provider for real, logs every
 *    call and lets shared workspaces call the provider through SampForce. No built-in data sync for it yet.
 *  - custom: the organisation describes its own API (address, sign-in, headers); tested and used the same way.
 *  - coming_soon: listed so it can be offered, but it cannot be connected yet.
 */

export const INTEGRATION_CATEGORIES = [
  'communication',
  'telephony',
  'crm',
  'marketing',
  'support',
  'hr',
  'finance',
  'payments',
  'storage',
  'documents',
  'productivity',
  'calendar',
  'security',
  'analytics',
  'data',
  'ai',
  'research',
  'leads',
  'sampledge',
  'developer',
  'custom',
] as const;
export type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number];

export const INTEGRATION_CATEGORY_LABELS: Record<IntegrationCategory, string> = {
  communication: 'Communication',
  telephony: 'Phone & calls',
  crm: 'CRM & sales',
  marketing: 'Marketing & email',
  support: 'Customer support',
  hr: 'HR & workforce',
  finance: 'Finance & accounting',
  payments: 'Payments & e-commerce',
  storage: 'Cloud storage',
  documents: 'Documents & e-signature',
  productivity: 'Productivity & projects',
  calendar: 'Calendar & meetings',
  security: 'Sign-in & security',
  analytics: 'Data & analytics',
  data: 'Sales intelligence',
  ai: 'AI & automation',
  research: 'Survey & research',
  leads: 'Lead sources',
  sampledge: 'Sampledge suite',
  developer: 'Webhooks & developer',
  custom: 'Custom integrations',
};

export const INTEGRATION_STATUSES = ['built_in', 'connect', 'custom', 'coming_soon'] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const INTEGRATION_STATUS_LABELS: Record<IntegrationStatus, string> = {
  built_in: 'Built in',
  connect: 'Connect & test',
  custom: 'Custom API',
  coming_soon: 'Coming soon',
};

export const INTEGRATION_FIELD_KINDS = ['text', 'url', 'secret', 'select', 'email'] as const;
export type IntegrationFieldKind = (typeof INTEGRATION_FIELD_KINDS)[number];

export interface IntegrationField {
  key: string;
  label: string;
  kind: IntegrationFieldKind;
  required?: boolean;
  help?: string;
  placeholder?: string;
  options?: string[];
  /** For select fields: the value used when nothing is chosen. */
  defaultValue?: string;
  /**
   * For a webhook signing secret: SampForce makes one when it is left empty and shows it, with the webhook address,
   * on the connection page so the admin copies both into the other system (SampConnect calendar, ADR 0148).
   */
  generated?: boolean;
}

/** How SampForce signs in to the provider. Values are templates: `{field}` is replaced by that field's value. */
export type IntegrationAuth =
  | { type: 'none' }
  | { type: 'bearer'; token: string }
  | { type: 'header'; header: string; value: string }
  | { type: 'basic'; user: string; pass: string }
  | { type: 'query'; param: string; value: string }
  /** Custom API: chosen by the organisation in the auth_type field. */
  | { type: 'custom' }
  /** Sign-in with the provider's own page (OAuth 2): the Super Workspace signs in with the company account. */
  | { type: 'oauth2'; provider: OAuthIntegrationProvider };

export const OAUTH_INTEGRATION_PROVIDERS = ['microsoft', 'google'] as const;
export type OAuthIntegrationProvider = (typeof OAUTH_INTEGRATION_PROVIDERS)[number];

export interface IntegrationTest {
  method: 'GET' | 'POST';
  /** A template; the whole connection test is one request. */
  path: string;
  body?: string;
  contentType?: string;
  /** Extra headers (templates), for example an API version. */
  headers?: Record<string, string>;
  /** A dot path in the JSON answer that must be true (for providers that answer 200 to a bad key, like Slack). */
  okPath?: string;
  /** A dot path in the JSON answer naming the account, shown as "Connected as ...". */
  accountPath?: string;
  /** Says before the test that it sends something the provider shows (a webhook test message). */
  sendsMessage?: boolean;
}

export type IntegrationTier = 'all' | 'growth' | 'business';

export interface IntegrationEntry {
  key: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  status: IntegrationStatus;
  /** The provider's page where the keys are made. */
  docsUrl?: string;
  /** API base address (a template). The connection test and calls made through SampForce go below it. */
  baseUrl?: string;
  auth?: IntegrationAuth;
  fields?: IntegrationField[];
  test?: IntegrationTest;
  /** Plain steps shown beside the form. */
  setup?: string[];
  /** The plans that include it unless the Console chooses otherwise: every plan, or Growth / Business and up. */
  tier: IntegrationTier;
  /** built_in entries: where its setup lives, and the plan feature it belongs to. action 'connect' = its button says Connect. */
  builtIn?: { href: string; feature?: FeatureKey; note?: string; action?: 'connect' };
  /** 'company' = a company-specific provider (its own website, its own API); otherwise a standard integration. */
  scope?: 'company';
  /** Where to go once it is connected (shown on the connection page). */
  afterConnect?: { href: string; label: string };
  /** An address the provider posts to, below the API's public address; {id} is the connection's id. */
  webhook?: string;
  /** Created in the Console rather than shipped. */
  consoleMade?: boolean;
  /** Short note on what is not there yet (shown on connect cards and coming-soon cards). */
  limitation?: string;
}

// ───── helpers for the catalogue below ─────

const f = (key: string, label: string, kind: IntegrationFieldKind, extra: Partial<IntegrationField> = {}): IntegrationField => ({ key, label, kind, required: extra.required ?? true, ...extra });
const token = (label = 'API key', help?: string) => f('api_key', label, 'secret', help ? { help } : {});
const NO_SYNC = 'SampForce checks the keys and lets your workspaces call its API through SampForce. Automatic data sync is not built yet.';
const soon = (key: string, name: string, category: IntegrationCategory, description: string, tier: IntegrationTier = 'growth', limitation?: string): IntegrationEntry => ({ key, name, category, description, status: 'coming_soon', tier, ...(limitation ? { limitation } : {}) });
const builtIn = (key: string, name: string, category: IntegrationCategory, description: string, href: string, feature?: FeatureKey, note?: string): IntegrationEntry => ({
  key, name, category, description, status: 'built_in', tier: 'all', builtIn: { href, ...(feature ? { feature } : {}), ...(note ? { note } : {}) },
});
const connect = (e: Omit<IntegrationEntry, 'status' | 'tier'> & { tier?: IntegrationTier }): IntegrationEntry => ({ status: 'connect', tier: 'growth', limitation: NO_SYNC, ...e });

/** Optional own OAuth app (client id and secret); empty = SampForce's own app, set up once in the Console. */
const OWN_APP_FIELDS = (where: string, directory: boolean): IntegrationField[] => [
  f('client_id', 'Own app: client ID', 'text', { required: false, help: `Only if your company uses its own ${where} app. Leave empty to use SampForce’s.` }),
  f('client_secret', 'Own app: client secret', 'secret', { required: false }),
  ...(directory ? [f('directory', 'Own app: directory (tenant) ID', 'text', { required: false, help: 'Your Microsoft Entra directory ID, to allow only your own company’s accounts. Empty = any work account.' })] : []),
];

const GENERIC_SETUP = (where: string) => [`Sign in to your account and open ${where}.`, 'Create a key for SampForce and copy it.', 'Paste it below and press Test & save.'];

export const INTEGRATION_CATALOGUE: IntegrationEntry[] = [
  // ───── Communication ─────
  builtIn('smtp', 'Email (SMTP)', 'communication', 'Your company email accounts: send from your own addresses through your own mail server. Added, tested and shared in Communication Settings.', '/app/communication-settings'),
  // Microsoft 365 and Google Workspace are connected once by the Super Workspace with the company's own account
  // (OAuth sign-in), then each person links their own mailbox under My mailbox (Kunal, 2026-11-30).
  {
    key: 'microsoft_365', name: 'Microsoft 365', category: 'productivity', status: 'connect', tier: 'all',
    description: 'Connect your company’s Microsoft 365 account (Outlook mail, calendar and Teams meetings). Then everyone links their own mailbox.',
    auth: { type: 'oauth2', provider: 'microsoft' },
    fields: OWN_APP_FIELDS('Microsoft Entra', true),
    docsUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
    setup: [
      'Press Connect Microsoft 365 and sign in with your company’s Microsoft 365 admin account.',
      'Accept the permissions Microsoft shows. SampForce checks the account and shows it as Connected.',
      'Everyone in your organisation can then link their own Outlook mailbox and calendar under My mailbox.',
    ],
    afterConnect: { href: '/app/integrations?tab=mailbox', label: 'Link my mailbox' },
    limitation: 'Using your own Microsoft Entra app is optional: add its redirect address {redirect} in Entra first.',
  },
  {
    key: 'google_workspace', name: 'Google Workspace', category: 'productivity', status: 'connect', tier: 'all',
    description: 'Connect your company’s Google Workspace account (Gmail, Calendar and Meet). Then everyone links their own mailbox.',
    auth: { type: 'oauth2', provider: 'google' },
    fields: OWN_APP_FIELDS('Google Cloud', false),
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    setup: [
      'Press Connect Google Workspace and sign in with your company’s Google Workspace admin account.',
      'Accept the permissions Google shows. SampForce checks the account and shows it as Connected.',
      'Everyone in your organisation can then link their own Gmail and Calendar under My mailbox.',
    ],
    afterConnect: { href: '/app/integrations?tab=mailbox', label: 'Link my mailbox' },
    limitation: 'Using your own Google Cloud OAuth client is optional: add its redirect address {redirect} in Google Cloud first.',
  },
  builtIn('whatsapp', 'WhatsApp Business', 'communication', 'Message contacts on WhatsApp through your own WhatsApp Business (Cloud API) number.', '/app/integrations?tab=apps#app-whatsapp', 'whatsapp'),
  builtIn('twilio_sms', 'SMS (Twilio)', 'communication', 'Text contacts through your own Twilio number; replies and STOP opt-outs come back.', '/app/integrations?tab=apps#app-twilio', 'sms'),
  connect({
    key: 'vonage', name: 'Vonage SMS', category: 'communication', description: 'SMS gateway: check your Vonage account and send through its API.',
    baseUrl: 'https://rest.nexmo.com', auth: { type: 'query', param: 'api_key', value: '{api_key}' },
    fields: [f('api_key', 'API key', 'text'), f('api_secret', 'API secret', 'secret')],
    test: { method: 'GET', path: '/account/get-balance?api_secret={api_secret}' },
    docsUrl: 'https://dashboard.nexmo.com/settings', setup: GENERIC_SETUP('the Vonage dashboard > API settings'),
  }),
  connect({
    key: 'plivo', name: 'Plivo SMS', category: 'communication', description: 'SMS gateway with numbers in India and worldwide.',
    baseUrl: 'https://api.plivo.com/v1', auth: { type: 'basic', user: '{auth_id}', pass: '{auth_token}' },
    fields: [f('auth_id', 'Auth ID', 'text'), f('auth_token', 'Auth token', 'secret')],
    test: { method: 'GET', path: '/Account/{auth_id}/', accountPath: 'name' },
    docsUrl: 'https://console.plivo.com/dashboard/', setup: GENERIC_SETUP('the Plivo console overview'),
  }),
  connect({
    key: 'exotel', name: 'Exotel', category: 'communication', description: 'SMS and calls for India: check the account and use its API.',
    baseUrl: 'https://api.exotel.com/v1', auth: { type: 'basic', user: '{api_key}', pass: '{api_token}' },
    fields: [f('api_key', 'API key', 'text'), f('api_token', 'API token', 'secret'), f('account_sid', 'Account SID', 'text')],
    test: { method: 'GET', path: '/Accounts/{account_sid}.json' },
    docsUrl: 'https://my.exotel.com/apisettings/site#api-credentials', setup: GENERIC_SETUP('Exotel > Settings > API'),
  }),
  soon('msg91', 'MSG91', 'communication', 'SMS, OTP and WhatsApp gateway for India.'),
  soon('textlocal', 'Textlocal', 'communication', 'Bulk SMS gateway.'),
  connect({
    key: 'slack', name: 'Slack', category: 'communication', description: 'Post to Slack channels with a bot token.',
    baseUrl: 'https://slack.com/api', auth: { type: 'bearer', token: '{bot_token}' },
    fields: [f('bot_token', 'Bot token (xoxb-...)', 'secret')],
    test: { method: 'POST', path: '/auth.test', okPath: 'ok', accountPath: 'team' },
    docsUrl: 'https://api.slack.com/apps', setup: ['Create a Slack app at api.slack.com/apps and add the chat:write scope.', 'Install it to your workspace and copy the Bot User OAuth Token.', 'Paste it below and press Test & save.'],
    limitation: 'SampForce checks the token and your workspaces can post through it. The former built-in Slack app was removed; there are no automatic channel posts.',
  }),
  connect({
    key: 'microsoft_teams', name: 'Microsoft Teams', category: 'communication', description: 'Post to a Teams channel through a Workflows webhook address.',
    baseUrl: '{webhook_url}', auth: { type: 'none' },
    fields: [f('webhook_url', 'Workflows webhook address', 'url', { help: 'Teams channel > Workflows > "Post to a channel when a webhook request is received".' })],
    test: { method: 'POST', path: '', body: '{"text":"SampForce connection test"}', contentType: 'application/json', sendsMessage: true },
    setup: ['In the Teams channel open Workflows and pick "Post to a channel when a webhook request is received".', 'Copy the address it gives you.', 'Paste it below. The test posts one short message to the channel.'],
    limitation: 'Messages can be posted through SampForce. The former built-in Teams app was removed; there are no automatic posts.',
  }),
  connect({
    key: 'telegram', name: 'Telegram', category: 'communication', description: 'Send messages with your own Telegram bot.',
    baseUrl: 'https://api.telegram.org/bot{bot_token}', auth: { type: 'none' },
    fields: [f('bot_token', 'Bot token', 'secret', { help: 'From @BotFather: /newbot.' })],
    test: { method: 'GET', path: '/getMe', okPath: 'ok', accountPath: 'result.username' },
    docsUrl: 'https://core.telegram.org/bots#how-do-i-create-a-bot', setup: ['Open @BotFather in Telegram and send /newbot.', 'Copy the token it gives you.', 'Paste it below and press Test & save.'],
  }),
  connect({
    key: 'discord', name: 'Discord', category: 'communication', description: 'Post to a Discord channel through a channel webhook.',
    baseUrl: '{webhook_url}', auth: { type: 'none' }, tier: 'all',
    fields: [f('webhook_url', 'Channel webhook address', 'url', { help: 'Channel settings > Integrations > Webhooks > Copy webhook URL.' })],
    test: { method: 'GET', path: '', accountPath: 'name' },
    setup: ['In Discord open the channel settings > Integrations > Webhooks.', 'Create a webhook and copy its address.', 'Paste it below and press Test & save.'],
  }),
  connect({
    key: 'google_chat', name: 'Google Chat', category: 'communication', description: 'Post to a Google Chat space through an incoming webhook.',
    baseUrl: '{webhook_url}', auth: { type: 'none' },
    fields: [f('webhook_url', 'Space webhook address', 'url', { help: 'Space > Apps & integrations > Webhooks.' })],
    test: { method: 'POST', path: '', body: '{"text":"SampForce connection test"}', contentType: 'application/json', sendsMessage: true },
    setup: ['In the Google Chat space open Apps & integrations > Webhooks and add one.', 'Copy its address and paste it below.', 'The test posts one short message to the space.'],
  }),

  // ───── Phone & calls ─────
  {
    key: 'cloud_dialer', name: 'Dialer', category: 'telephony', status: 'built_in', tier: 'all',
    description: 'Your company’s own cloud dialer (Twilio, Exotel, Knowlarity, Aircall, RingCentral or any phone system with an API) for click-to-call, call logging and recordings.',
    builtIn: { href: '/app/calls?tab=settings&dialer=company', action: 'connect', note: 'A company dialer is shared with everyone in your organisation; people can still add their own.' },
  },
  soon('twilio_voice', 'Twilio voice calls', 'telephony', 'Calls and recordings through Twilio Voice.', 'growth', 'Needs call recording consent rules first.'),
  connect({
    key: 'aircall', name: 'Aircall', category: 'telephony', description: 'Cloud phone system: check the account and use its API.',
    baseUrl: 'https://api.aircall.io/v1', auth: { type: 'basic', user: '{api_id}', pass: '{api_token}' },
    fields: [f('api_id', 'API ID', 'text'), f('api_token', 'API token', 'secret')],
    test: { method: 'GET', path: '/ping' },
    docsUrl: 'https://dashboard.aircall.io/integrations/api-keys', setup: GENERIC_SETUP('Aircall dashboard > Integrations > API keys'),
  }),

  // ───── CRM & sales ─────
  connect({
    key: 'hubspot', name: 'HubSpot', category: 'crm', description: 'Your HubSpot portal through a private app token.',
    baseUrl: 'https://api.hubapi.com', auth: { type: 'bearer', token: '{access_token}' },
    fields: [f('access_token', 'Private app access token', 'secret', { help: 'Settings > Integrations > Private apps.' })],
    test: { method: 'GET', path: '/account-info/v3/details', accountPath: 'portalId' },
    docsUrl: 'https://app.hubspot.com/private-apps', setup: ['In HubSpot open Settings > Integrations > Private apps > Create a private app.', 'Give it the CRM scopes you need and create it.', 'Copy the access token, paste it below and press Test & save.'],
  }),
  connect({
    key: 'salesforce', name: 'Salesforce', category: 'crm', description: 'Your Salesforce org through its REST API.',
    baseUrl: '{instance_url}', auth: { type: 'bearer', token: '{access_token}' },
    fields: [f('instance_url', 'Instance address', 'url', { placeholder: 'https://yourcompany.my.salesforce.com' }), f('access_token', 'Access token', 'secret', { help: 'A session or connected-app token.' })],
    test: { method: 'GET', path: '/services/data/' },
    docsUrl: 'https://help.salesforce.com/s/articleView?id=sf.connected_app_create.htm', setup: ['Create a connected app in Salesforce Setup > App Manager.', 'Get an access token for it and copy your instance address.', 'Paste both below and press Test & save.'],
    limitation: 'Access tokens expire; sign-in with your own Salesforce app (OAuth) arrives in a later update. ' + NO_SYNC,
  }),
  connect({
    key: 'zoho_crm', name: 'Zoho CRM', category: 'crm', description: 'Your Zoho CRM organisation.',
    baseUrl: 'https://www.zohoapis.{data_centre}/crm/v6', auth: { type: 'header', header: 'Authorization', value: 'Zoho-oauthtoken {access_token}' },
    fields: [f('data_centre', 'Data centre', 'select', { options: ['com', 'in', 'eu', 'com.au', 'jp', 'ca'], defaultValue: 'com' }), f('access_token', 'Access token', 'secret')],
    test: { method: 'GET', path: '/users?type=CurrentUser' },
    docsUrl: 'https://api-console.zoho.com/', setup: ['In the Zoho API console create a Self Client.', 'Generate a token with the ZohoCRM.users.READ scope.', 'Pick your data centre, paste the token and press Test & save.'],
  }),
  connect({
    key: 'pipedrive', name: 'Pipedrive', category: 'crm', description: 'Your Pipedrive company account.',
    baseUrl: 'https://api.pipedrive.com/v1', auth: { type: 'query', param: 'api_token', value: '{api_key}' },
    fields: [token('API token', 'Personal preferences > API.')],
    test: { method: 'GET', path: '/users/me', accountPath: 'data.company_name' },
    docsUrl: 'https://app.pipedrive.com/settings/api', setup: GENERIC_SETUP('Pipedrive > Personal preferences > API'),
  }),
  connect({
    key: 'freshsales', name: 'Freshsales', category: 'crm', description: 'Freshworks CRM (Freshsales) account.',
    baseUrl: 'https://{domain}.myfreshworks.com/crm/sales/api', auth: { type: 'header', header: 'Authorization', value: 'Token token={api_key}' },
    fields: [f('domain', 'Account name', 'text', { help: 'The part before .myfreshworks.com.' }), token()],
    test: { method: 'GET', path: '/selector/owners' },
    setup: GENERIC_SETUP('Freshsales > Profile settings > API settings'),
  }),
  connect({
    key: 'close', name: 'Close', category: 'crm', description: 'Close CRM organisation.',
    baseUrl: 'https://api.close.com/api/v1', auth: { type: 'basic', user: '{api_key}', pass: '' },
    fields: [token()], test: { method: 'GET', path: '/me/', accountPath: 'email' },
    docsUrl: 'https://app.close.com/settings/developer/api-keys/', setup: GENERIC_SETUP('Close > Settings > Developer > API keys'),
  }),
  soon('dynamics_365', 'Microsoft Dynamics 365', 'crm', 'Dynamics 365 Sales.', 'business', 'Needs Microsoft sign-in with your own Entra app.'),
  soon('zoho_bigin', 'Bigin by Zoho', 'crm', 'Small-business pipeline CRM.'),
  soon('leadsquared', 'LeadSquared', 'crm', 'Sales execution CRM popular in India.'),

  // ───── Marketing & email ─────
  connect({
    key: 'mailchimp', name: 'Mailchimp', category: 'marketing', description: 'Audiences and campaigns in Mailchimp.',
    baseUrl: 'https://{server}.api.mailchimp.com/3.0', auth: { type: 'basic', user: 'sampforce', pass: '{api_key}' },
    fields: [token('API key', 'The part after the dash (for example us21) is your server prefix.'), f('server', 'Server prefix', 'text', { placeholder: 'us21' })],
    test: { method: 'GET', path: '/ping' },
    docsUrl: 'https://us1.admin.mailchimp.com/account/api/', setup: GENERIC_SETUP('Mailchimp > Profile > Extras > API keys'),
  }),
  connect({
    key: 'sendgrid', name: 'SendGrid', category: 'marketing', description: 'Twilio SendGrid email sending.',
    baseUrl: 'https://api.sendgrid.com/v3', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token()], test: { method: 'GET', path: '/user/profile' },
    docsUrl: 'https://app.sendgrid.com/settings/api_keys', setup: GENERIC_SETUP('SendGrid > Settings > API keys'),
  }),
  connect({
    key: 'mailgun', name: 'Mailgun', category: 'marketing', description: 'Mailgun email sending.',
    baseUrl: 'https://{region}/v3', auth: { type: 'basic', user: 'api', pass: '{api_key}' },
    fields: [token(), f('region', 'Region', 'select', { options: ['api.mailgun.net', 'api.eu.mailgun.net'], defaultValue: 'api.mailgun.net' })],
    test: { method: 'GET', path: '/domains' },
    docsUrl: 'https://app.mailgun.com/settings/api_security', setup: GENERIC_SETUP('Mailgun > API security'),
  }),
  connect({
    key: 'brevo', name: 'Brevo', category: 'marketing', description: 'Brevo (Sendinblue) email and SMS marketing.',
    baseUrl: 'https://api.brevo.com/v3', auth: { type: 'header', header: 'api-key', value: '{api_key}' },
    fields: [token()], test: { method: 'GET', path: '/account', accountPath: 'companyName' },
    docsUrl: 'https://app.brevo.com/settings/keys/api', setup: GENERIC_SETUP('Brevo > SMTP & API > API keys'),
  }),
  connect({
    key: 'postmark', name: 'Postmark', category: 'marketing', description: 'Postmark transactional email.',
    baseUrl: 'https://api.postmarkapp.com', auth: { type: 'header', header: 'X-Postmark-Server-Token', value: '{api_key}' },
    fields: [token('Server API token')], test: { method: 'GET', path: '/server', accountPath: 'Name' },
    setup: GENERIC_SETUP('Postmark > your server > API tokens'),
  }),
  connect({
    key: 'activecampaign', name: 'ActiveCampaign', category: 'marketing', description: 'ActiveCampaign marketing automation.',
    baseUrl: '{account_url}/api/3', auth: { type: 'header', header: 'Api-Token', value: '{api_key}' },
    fields: [f('account_url', 'Account address', 'url', { placeholder: 'https://youraccount.api-us1.com' }), token()],
    test: { method: 'GET', path: '/users/me' },
    setup: GENERIC_SETUP('ActiveCampaign > Settings > Developer'),
  }),
  connect({
    key: 'klaviyo', name: 'Klaviyo', category: 'marketing', description: 'Klaviyo email and SMS marketing.',
    baseUrl: 'https://a.klaviyo.com/api', auth: { type: 'header', header: 'Authorization', value: 'Klaviyo-API-Key {api_key}' },
    fields: [token('Private API key')], test: { method: 'GET', path: '/accounts/', headers: { revision: '2024-10-15' } },
    setup: GENERIC_SETUP('Klaviyo > Settings > API keys'),
  }),
  soon('amazon_ses', 'Amazon SES', 'marketing', 'Amazon Simple Email Service sending.', 'growth', 'Use its SMTP address under Email server (SMTP) meanwhile.'),
  soon('linkedin_lead_gen', 'LinkedIn Lead Gen Forms', 'marketing', 'Leads from LinkedIn ads forms.'),
  soon('meta_lead_ads', 'Meta Lead Ads', 'marketing', 'Leads from Facebook and Instagram lead forms.'),
  soon('google_ads', 'Google Ads', 'marketing', 'Campaign costs and conversions from Google Ads.'),

  // ───── Customer support ─────
  connect({
    key: 'zendesk', name: 'Zendesk', category: 'support', description: 'Zendesk Support tickets and users.',
    baseUrl: 'https://{subdomain}.zendesk.com/api/v2', auth: { type: 'basic', user: '{email}/token', pass: '{api_key}' },
    fields: [f('subdomain', 'Zendesk subdomain', 'text'), f('email', 'Agent email', 'email'), token('API token')],
    test: { method: 'GET', path: '/users/me.json', accountPath: 'user.name' },
    setup: GENERIC_SETUP('Zendesk Admin Center > Apps and integrations > Zendesk API'),
  }),
  connect({
    key: 'freshdesk', name: 'Freshdesk', category: 'support', description: 'Freshdesk tickets and contacts.',
    baseUrl: 'https://{domain}.freshdesk.com/api/v2', auth: { type: 'basic', user: '{api_key}', pass: 'X' },
    fields: [f('domain', 'Freshdesk account name', 'text'), token()], test: { method: 'GET', path: '/agents/me' },
    setup: GENERIC_SETUP('Freshdesk > Profile settings > Your API key'),
  }),
  connect({
    key: 'intercom', name: 'Intercom', category: 'support', description: 'Intercom conversations and contacts.',
    baseUrl: 'https://api.intercom.io', auth: { type: 'bearer', token: '{access_token}' },
    fields: [f('access_token', 'Access token', 'secret')], test: { method: 'GET', path: '/me', accountPath: 'app.name' },
    setup: GENERIC_SETUP('Intercom Developer Hub > your app > Authentication'),
  }),

  // ───── HR & workforce ─────
  connect({
    key: 'bamboohr', name: 'BambooHR', category: 'hr', description: 'Employee directory and HR records in BambooHR.', tier: 'business',
    baseUrl: 'https://api.bamboohr.com/api/gateway.php/{subdomain}/v1', auth: { type: 'basic', user: '{api_key}', pass: 'x' },
    fields: [f('subdomain', 'Company subdomain', 'text'), token()], test: { method: 'GET', path: '/meta/users', headers: { Accept: 'application/json' } },
    setup: GENERIC_SETUP('BambooHR > your name > API keys'),
  }),
  connect({
    key: 'greenhouse', name: 'Greenhouse', category: 'hr', description: 'Recruitment: candidates and jobs in Greenhouse (Harvest API).', tier: 'business',
    baseUrl: 'https://harvest.greenhouse.io/v1', auth: { type: 'basic', user: '{api_key}', pass: '' },
    fields: [token('Harvest API key')], test: { method: 'GET', path: '/users?per_page=1' },
    setup: GENERIC_SETUP('Greenhouse > Configure > Dev Center > API credential management'),
  }),
  connect({
    key: 'lever', name: 'Lever', category: 'hr', description: 'Recruitment pipeline in Lever.', tier: 'business',
    baseUrl: 'https://api.lever.co/v1', auth: { type: 'basic', user: '{api_key}', pass: '' },
    fields: [token()], test: { method: 'GET', path: '/users?limit=1' },
    setup: GENERIC_SETUP('Lever > Settings > Integrations and API'),
  }),
  connect({
    key: 'workable', name: 'Workable', category: 'hr', description: 'Recruitment: jobs and candidates in Workable.', tier: 'business',
    baseUrl: 'https://{subdomain}.workable.com/spi/v3', auth: { type: 'bearer', token: '{api_key}' },
    fields: [f('subdomain', 'Account subdomain', 'text'), token('Access token')], test: { method: 'GET', path: '/accounts' },
    setup: GENERIC_SETUP('Workable > Settings > Integrations > Apps'),
  }),
  soon('keka', 'Keka HR', 'hr', 'HRMS and payroll popular in India.', 'business'),
  soon('darwinbox', 'Darwinbox', 'hr', 'Enterprise HRMS.', 'business'),
  soon('zoho_people', 'Zoho People', 'hr', 'HR, attendance and leave.', 'business'),
  soon('greythr', 'greytHR', 'hr', 'Payroll and attendance for India.', 'business'),
  soon('workday', 'Workday', 'hr', 'Enterprise HR and finance.', 'business'),
  soon('personio', 'Personio', 'hr', 'HR software for SMEs.', 'business'),
  soon('deel', 'Deel', 'hr', 'Global payroll and contractors.', 'business'),
  soon('attendance_devices', 'Attendance and biometric systems', 'hr', 'Clock-in data from attendance machines.', 'business', 'Use a Custom API connection to your attendance software meanwhile.'),
  soon('employee_verification', 'Employee background verification', 'hr', 'IDfy, AuthBridge and similar verification services.', 'business'),
  soon('job_portals', 'Job portals (Naukri, LinkedIn Jobs, Indeed)', 'hr', 'Post jobs and bring applicants in.', 'business'),

  // ───── Finance & accounting ─────
  soon('tally', 'Tally', 'finance', 'TallyPrime ledgers and vouchers.', 'business', 'Tally runs on your own computer; connect its XML server with a Custom API connection meanwhile.'),
  soon('quickbooks', 'QuickBooks Online', 'finance', 'Invoices and customers in QuickBooks.', 'business', 'Needs sign-in with your own Intuit app (OAuth), arriving in a later update.'),
  soon('xero', 'Xero', 'finance', 'Invoices and contacts in Xero.', 'business', 'Needs sign-in with your own Xero app (OAuth), arriving in a later update.'),
  connect({
    key: 'zoho_books', name: 'Zoho Books', category: 'finance', description: 'Invoices and contacts in Zoho Books.', tier: 'business',
    baseUrl: 'https://www.zohoapis.{data_centre}/books/v3', auth: { type: 'header', header: 'Authorization', value: 'Zoho-oauthtoken {access_token}' },
    fields: [f('data_centre', 'Data centre', 'select', { options: ['com', 'in', 'eu', 'com.au', 'jp', 'ca'], defaultValue: 'com' }), f('access_token', 'Access token', 'secret')],
    test: { method: 'GET', path: '/organizations' },
    setup: ['In the Zoho API console create a Self Client.', 'Generate a token with the ZohoBooks.settings.READ scope.', 'Pick your data centre, paste the token and press Test & save.'],
  }),
  soon('freshbooks', 'FreshBooks', 'finance', 'Invoicing and accounting.', 'business'),
  soon('sage', 'Sage Accounting', 'finance', 'Sage Business Cloud accounting.', 'business'),
  soon('banking_api', 'Banking APIs', 'finance', 'Bank statements and payment status from your bank.', 'business', 'Each bank has its own API; use a Custom API connection meanwhile.'),

  // ───── Payments & e-commerce ─────
  builtIn('stripe_payments', 'Stripe (card payments)', 'payments', 'Customers pay accepted proposals by card into your own Stripe account.', '/app/integrations?tab=apps#app-payments', 'card_payments'),
  builtIn('razorpay_payments', 'Razorpay (card payments)', 'payments', 'Customers pay accepted proposals into your own Razorpay account.', '/app/integrations?tab=apps#app-payments', 'card_payments'),
  connect({
    key: 'paypal', name: 'PayPal', category: 'payments', description: 'PayPal REST API with your own app.',
    baseUrl: '{environment}', auth: { type: 'basic', user: '{client_id}', pass: '{client_secret}' },
    fields: [f('environment', 'Environment', 'select', { options: ['https://api-m.paypal.com', 'https://api-m.sandbox.paypal.com'], defaultValue: 'https://api-m.paypal.com' }), f('client_id', 'Client ID', 'text'), f('client_secret', 'Secret', 'secret')],
    test: { method: 'POST', path: '/v1/oauth2/token', body: 'grant_type=client_credentials', contentType: 'application/x-www-form-urlencoded', accountPath: 'app_id' },
    setup: GENERIC_SETUP('PayPal Developer > Apps & Credentials'),
  }),
  soon('payu', 'PayU', 'payments', 'PayU payment gateway.'),
  soon('cashfree', 'Cashfree Payments', 'payments', 'Payment gateway and payouts for India.'),
  soon('paytm', 'Paytm for Business', 'payments', 'Paytm payment gateway.'),
  connect({
    key: 'shopify', name: 'Shopify', category: 'payments', description: 'Your Shopify store: orders and customers.',
    baseUrl: 'https://{shop}.myshopify.com/admin/api/2024-10', auth: { type: 'header', header: 'X-Shopify-Access-Token', value: '{access_token}' },
    fields: [f('shop', 'Store name', 'text', { help: 'The part before .myshopify.com.' }), f('access_token', 'Admin API access token', 'secret')],
    test: { method: 'GET', path: '/shop.json', accountPath: 'shop.name' },
    setup: GENERIC_SETUP('Shopify admin > Settings > Apps > Develop apps'),
  }),
  connect({
    key: 'woocommerce', name: 'WooCommerce', category: 'payments', description: 'Your WooCommerce shop.',
    baseUrl: '{site_url}/wp-json/wc/v3', auth: { type: 'basic', user: '{consumer_key}', pass: '{consumer_secret}' },
    fields: [f('site_url', 'Shop address', 'url'), f('consumer_key', 'Consumer key', 'text'), f('consumer_secret', 'Consumer secret', 'secret')],
    test: { method: 'GET', path: '/system_status' },
    setup: GENERIC_SETUP('WooCommerce > Settings > Advanced > REST API'),
  }),

  // ───── Cloud storage ─────
  connect({
    key: 'dropbox', name: 'Dropbox', category: 'storage', description: 'Files in Dropbox.',
    baseUrl: 'https://api.dropboxapi.com/2', auth: { type: 'bearer', token: '{access_token}' },
    fields: [f('access_token', 'Access token', 'secret')],
    test: { method: 'POST', path: '/users/get_current_account', body: 'null', contentType: 'application/json', accountPath: 'email' },
    setup: GENERIC_SETUP('the Dropbox App Console > your app > Generate access token'),
  }),
  connect({
    key: 'box', name: 'Box', category: 'storage', description: 'Files in Box.',
    baseUrl: 'https://api.box.com/2.0', auth: { type: 'bearer', token: '{access_token}' },
    fields: [f('access_token', 'Developer token', 'secret')], test: { method: 'GET', path: '/users/me', accountPath: 'login' },
    setup: GENERIC_SETUP('the Box Developer Console > your app > Configuration'),
  }),
  soon('google_drive', 'Google Drive', 'storage', 'Files in Google Drive.', 'growth', 'Needs sign-in with your own Google app (OAuth), arriving in a later update.'),
  soon('onedrive', 'OneDrive', 'storage', 'Files in OneDrive.', 'growth', 'Needs Microsoft sign-in with your own Entra app, arriving in a later update.'),
  soon('sharepoint', 'SharePoint', 'storage', 'Document libraries in SharePoint.', 'business', 'Needs Microsoft sign-in with your own Entra app, arriving in a later update.'),
  soon('amazon_s3', 'Amazon S3', 'storage', 'Buckets in Amazon S3 or S3-compatible storage (Wasabi, MinIO).', 'business'),

  // ───── Documents & e-signature ─────
  builtIn('docusign', 'DocuSign', 'documents', 'Send contracts for e-signature; a completed envelope marks the contract signed.', '/app/integrations?tab=apps#app-docusign', 'docusign'),
  connect({
    key: 'pandadoc', name: 'PandaDoc', category: 'documents', description: 'Proposals and e-signature in PandaDoc.',
    baseUrl: 'https://api.pandadoc.com/public/v1', auth: { type: 'header', header: 'Authorization', value: 'API-Key {api_key}' },
    fields: [token()], test: { method: 'GET', path: '/members/current/', accountPath: 'email' },
    setup: GENERIC_SETUP('PandaDoc > Settings > Integrations > API'),
  }),
  soon('adobe_sign', 'Adobe Acrobat Sign', 'documents', 'E-signature with Adobe.'),
  soon('zoho_sign', 'Zoho Sign', 'documents', 'E-signature with Zoho.'),

  // ───── Productivity & projects ─────
  connect({
    key: 'jira', name: 'Jira', category: 'productivity', description: 'Issues and projects in Jira Cloud.',
    baseUrl: 'https://{site}.atlassian.net/rest/api/3', auth: { type: 'basic', user: '{email}', pass: '{api_key}' },
    fields: [f('site', 'Site name', 'text', { help: 'The part before .atlassian.net.' }), f('email', 'Atlassian account email', 'email'), token('API token')],
    test: { method: 'GET', path: '/myself', accountPath: 'displayName' },
    docsUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens', setup: GENERIC_SETUP('Atlassian account > Security > API tokens'),
  }),
  connect({
    key: 'confluence', name: 'Confluence', category: 'productivity', description: 'Pages and spaces in Confluence Cloud.',
    baseUrl: 'https://{site}.atlassian.net/wiki/rest/api', auth: { type: 'basic', user: '{email}', pass: '{api_key}' },
    fields: [f('site', 'Site name', 'text'), f('email', 'Atlassian account email', 'email'), token('API token')],
    test: { method: 'GET', path: '/user/current', accountPath: 'displayName' },
    setup: GENERIC_SETUP('Atlassian account > Security > API tokens'),
  }),
  connect({
    key: 'trello', name: 'Trello', category: 'productivity', description: 'Boards and cards in Trello.', tier: 'all',
    baseUrl: 'https://api.trello.com/1', auth: { type: 'query', param: 'key', value: '{app_key}' },
    fields: [f('app_key', 'API key', 'text'), f('api_token', 'Token', 'secret')],
    test: { method: 'GET', path: '/members/me?token={api_token}', accountPath: 'fullName' },
    docsUrl: 'https://trello.com/power-ups/admin', setup: GENERIC_SETUP('Trello Power-Up admin > API key'),
  }),
  connect({
    key: 'asana', name: 'Asana', category: 'productivity', description: 'Tasks and projects in Asana.', tier: 'all',
    baseUrl: 'https://app.asana.com/api/1.0', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token('Personal access token')], test: { method: 'GET', path: '/users/me', accountPath: 'data.name' },
    setup: GENERIC_SETUP('Asana > My settings > Apps > Developer apps'),
  }),
  connect({
    key: 'clickup', name: 'ClickUp', category: 'productivity', description: 'Tasks and spaces in ClickUp.', tier: 'all',
    baseUrl: 'https://api.clickup.com/api/v2', auth: { type: 'header', header: 'Authorization', value: '{api_key}' },
    fields: [token('Personal API token')], test: { method: 'GET', path: '/user', accountPath: 'user.username' },
    setup: GENERIC_SETUP('ClickUp > Settings > Apps'),
  }),
  connect({
    key: 'monday', name: 'Monday.com', category: 'productivity', description: 'Boards and items in monday.com.', tier: 'all',
    baseUrl: 'https://api.monday.com/v2', auth: { type: 'header', header: 'Authorization', value: '{api_key}' },
    fields: [token('API token')],
    test: { method: 'POST', path: '', body: '{"query":"{ me { name } }"}', contentType: 'application/json', accountPath: 'data.me.name' },
    setup: GENERIC_SETUP('monday.com > your avatar > Developers > My access tokens'),
  }),
  connect({
    key: 'notion', name: 'Notion', category: 'productivity', description: 'Pages and databases in Notion.', tier: 'all',
    baseUrl: 'https://api.notion.com/v1', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token('Internal integration secret')], test: { method: 'GET', path: '/users/me', headers: { 'Notion-Version': '2022-06-28' }, accountPath: 'name' },
    docsUrl: 'https://www.notion.so/my-integrations', setup: GENERIC_SETUP('notion.so/my-integrations'),
  }),
  connect({
    key: 'airtable', name: 'Airtable', category: 'productivity', description: 'Bases and tables in Airtable.',
    baseUrl: 'https://api.airtable.com/v0', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token('Personal access token')], test: { method: 'GET', path: '/meta/whoami', accountPath: 'email' },
    setup: GENERIC_SETUP('Airtable > Builder hub > Personal access tokens'),
  }),
  connect({
    key: 'smartsheet', name: 'Smartsheet', category: 'productivity', description: 'Sheets in Smartsheet.',
    baseUrl: 'https://api.smartsheet.com/2.0', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token('API access token')], test: { method: 'GET', path: '/users/me', accountPath: 'email' },
    setup: GENERIC_SETUP('Smartsheet > Apps & integrations > API access'),
  }),
  connect({
    key: 'linear', name: 'Linear', category: 'productivity', description: 'Issues in Linear.',
    baseUrl: 'https://api.linear.app/graphql', auth: { type: 'header', header: 'Authorization', value: '{api_key}' },
    fields: [token('Personal API key')],
    test: { method: 'POST', path: '', body: '{"query":"{ viewer { name } }"}', contentType: 'application/json', accountPath: 'data.viewer.name' },
    setup: GENERIC_SETUP('Linear > Settings > Security & access > API'),
  }),
  connect({
    key: 'github', name: 'GitHub', category: 'productivity', description: 'Repositories and issues on GitHub.',
    baseUrl: 'https://api.github.com', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token('Fine-grained personal access token')], test: { method: 'GET', path: '/user', headers: { Accept: 'application/vnd.github+json' }, accountPath: 'login' },
    setup: GENERIC_SETUP('GitHub > Settings > Developer settings > Personal access tokens'),
  }),
  soon('basecamp', 'Basecamp', 'productivity', 'Projects and to-dos in Basecamp.'),

  // ───── Calendar & meetings ─────
  connect({
    key: 'calendly', name: 'Calendly', category: 'calendar', description: 'Booked meetings from Calendly.', tier: 'all',
    baseUrl: 'https://api.calendly.com', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token('Personal access token')], test: { method: 'GET', path: '/users/me', accountPath: 'resource.name' },
    setup: GENERIC_SETUP('Calendly > Integrations > API & webhooks'),
  }),
  soon('zoom', 'Zoom', 'calendar', 'Zoom meetings and recordings.', 'growth', 'The former built-in Zoom app was removed; meeting links are still recognised on calendar events.'),
  soon('google_meet', 'Google Meet', 'calendar', 'Meet links and recordings.', 'growth', 'Meet links on calendar events are recognised already.'),

  // ───── Sign-in & security ─────
  builtIn('sso_oidc', 'Single sign-on (OIDC)', 'security', 'Sign in with Google, Microsoft Entra ID, Okta or any OpenID Connect provider.', '/app/settings/security', 'sso_scim'),
  builtIn('sso_saml', 'Single sign-on (SAML)', 'security', 'SAML 2.0 sign-in with your identity provider.', '/app/settings/security', 'sso_scim'),
  builtIn('scim', 'User provisioning (SCIM)', 'security', 'Add and remove people automatically from your identity provider.', '/app/settings/security', 'sso_scim'),
  builtIn('two_factor', 'Two-step sign-in', 'security', 'Authenticator-app codes for everyone, or required for your organisation.', '/app/settings/security'),
  soon('ldap', 'LDAP / Active Directory', 'security', 'Sign-in against your own LDAP or Active Directory server.', 'business', 'Use single sign-on through Entra ID or ADFS meanwhile.'),
  soon('duo', 'Duo Security', 'security', 'Duo push for two-step sign-in.', 'business'),

  // ───── Data & analytics ─────
  builtIn('data_export_api', 'Data export API', 'analytics', 'Read your SampForce data from Power BI, Tableau, Looker Studio or any BI tool with an API key.', '/app/integrations?tab=developer#api-keys', 'api_access'),
  soon('google_analytics', 'Google Analytics', 'analytics', 'Website traffic and conversions.', 'business'),
  soon('power_bi', 'Power BI', 'analytics', 'A ready Power BI connector.', 'business', 'Use the Data export API meanwhile.'),
  soon('tableau', 'Tableau', 'analytics', 'A ready Tableau connector.', 'business', 'Use the Data export API meanwhile.'),
  soon('looker_studio', 'Looker Studio', 'analytics', 'A ready Looker Studio connector.', 'business', 'Use the Data export API meanwhile.'),
  soon('bigquery', 'BigQuery', 'analytics', 'Copy your data into Google BigQuery.', 'business'),
  connect({
    key: 'mixpanel', name: 'Mixpanel', category: 'analytics', description: 'Product analytics in Mixpanel.', tier: 'business',
    baseUrl: 'https://mixpanel.com/api', auth: { type: 'basic', user: '{username}', pass: '{api_key}' },
    fields: [f('username', 'Service account username', 'text'), token('Service account secret'), f('project_id', 'Project ID', 'text')],
    test: { method: 'GET', path: '/app/me' },
    setup: GENERIC_SETUP('Mixpanel > Organization settings > Service accounts'),
  }),

  // ───── Sales intelligence ─────
  connect({
    key: 'apollo', name: 'Apollo.io', category: 'data', description: 'Your own Apollo.io account for prospect search and email reveal.',
    baseUrl: 'https://api.apollo.io/v1', auth: { type: 'header', header: 'X-Api-Key', value: '{api_key}' },
    fields: [token()], test: { method: 'GET', path: '/auth/health', okPath: 'is_logged_in' },
    setup: GENERIC_SETUP('Apollo > Settings > Integrations > API'),
    limitation: 'Prospect search still uses SampForce’s shared Apollo account; using your own key there arrives in a later update.',
  }),
  connect({
    key: 'hunter', name: 'Hunter.io', category: 'data', description: 'Your own Hunter.io account for email finding and verification.',
    baseUrl: 'https://api.hunter.io/v2', auth: { type: 'query', param: 'api_key', value: '{api_key}' },
    fields: [token()], test: { method: 'GET', path: '/account', accountPath: 'data.email' },
    setup: GENERIC_SETUP('Hunter > API'),
    limitation: 'The Email Finder still uses SampForce’s shared Hunter account; using your own key there arrives in a later update.',
  }),
  soon('lusha', 'Lusha', 'data', 'Contact data enrichment.'),
  soon('zoominfo', 'ZoomInfo', 'data', 'Company and contact intelligence.', 'business'),

  // ───── AI & automation ─────
  builtIn('openai', 'OpenAI', 'ai', 'Use your own OpenAI key for AI features; answers use no SampForce AI credits.', '/app/integrations?tab=apps#own-servers'),
  builtIn('anthropic', 'Anthropic (Claude)', 'ai', 'Use your own Anthropic key for AI features.', '/app/integrations?tab=apps#own-servers'),
  builtIn('gemini', 'Google Gemini', 'ai', 'Use your own Gemini key (free tier works).', '/app/integrations?tab=apps#own-servers'),
  builtIn('other_ai', 'Other AI providers', 'ai', 'Groq, Mistral, OpenRouter, or your own server such as Ollama.', '/app/integrations?tab=apps#own-servers'),
  builtIn('zapier', 'Zapier', 'ai', 'Connect SampForce to thousands of apps through Zapier with an API key.', '/app/integrations?tab=developer#api-keys', 'api_access'),
  connect({
    key: 'make', name: 'Make', category: 'ai', description: 'Scenarios in Make (Integromat).', tier: 'all',
    baseUrl: 'https://{zone}.make.com/api/v2', auth: { type: 'header', header: 'Authorization', value: 'Token {api_key}' },
    fields: [f('zone', 'Zone', 'select', { options: ['eu1', 'eu2', 'us1', 'us2'], defaultValue: 'eu1' }), token('API token')],
    test: { method: 'GET', path: '/users/me', accountPath: 'authUser.name' },
    setup: GENERIC_SETUP('Make > Profile > API'),
  }),
  connect({
    key: 'n8n', name: 'n8n', category: 'ai', description: 'Your own n8n workflow server.', tier: 'all',
    baseUrl: '{base_url}/api/v1', auth: { type: 'header', header: 'X-N8N-API-KEY', value: '{api_key}' },
    fields: [f('base_url', 'n8n address', 'url', { placeholder: 'https://n8n.yourcompany.com' }), token()],
    test: { method: 'GET', path: '/workflows?limit=1' },
    setup: GENERIC_SETUP('n8n > Settings > n8n API'),
  }),
  soon('power_automate', 'Power Automate', 'ai', 'Microsoft Power Automate flows.', 'growth', 'Use outgoing webhooks or the API meanwhile.'),
  soon('pabbly', 'Pabbly Connect', 'ai', 'Workflow automation.'),

  // ───── Survey & research ─────
  connect({
    key: 'qualtrics', name: 'Qualtrics', category: 'research', description: 'Surveys and responses in Qualtrics.',
    baseUrl: 'https://{datacenter}.qualtrics.com/API/v3', auth: { type: 'header', header: 'X-API-TOKEN', value: '{api_key}' },
    fields: [f('datacenter', 'Data centre ID', 'text', { placeholder: 'iad1', help: 'Account settings > Qualtrics IDs > User > Datacenter ID.' }), token('API token')],
    test: { method: 'GET', path: '/whoami', accountPath: 'result.userName' },
    setup: GENERIC_SETUP('Qualtrics > Account settings > Qualtrics IDs'),
  }),
  connect({
    key: 'surveymonkey', name: 'SurveyMonkey', category: 'research', description: 'Surveys and responses in SurveyMonkey.',
    baseUrl: 'https://api.surveymonkey.com/v3', auth: { type: 'bearer', token: '{access_token}' },
    fields: [f('access_token', 'Access token', 'secret')], test: { method: 'GET', path: '/users/me', accountPath: 'username' },
    setup: GENERIC_SETUP('SurveyMonkey Developer > My apps > Settings'),
  }),
  connect({
    key: 'typeform', name: 'Typeform', category: 'research', description: 'Forms and responses in Typeform.', tier: 'all',
    baseUrl: 'https://api.typeform.com', auth: { type: 'bearer', token: '{api_key}' },
    fields: [token('Personal access token')], test: { method: 'GET', path: '/me', accountPath: 'alias' },
    setup: GENERIC_SETUP('Typeform > Account > Personal tokens'),
  }),
  connect({
    key: 'alchemer', name: 'Alchemer', category: 'research', description: 'Surveys in Alchemer (SurveyGizmo).',
    baseUrl: 'https://api.alchemer.com/v5', auth: { type: 'query', param: 'api_token', value: '{api_key}' },
    fields: [token('API token'), f('api_secret', 'API token secret', 'secret')],
    test: { method: 'GET', path: '/survey?resultsperpage=1&api_token_secret={api_secret}', okPath: 'result_ok' },
    setup: GENERIC_SETUP('Alchemer > Account > Integrations > API access'),
  }),
  connect({
    key: 'jotform', name: 'Jotform', category: 'research', description: 'Forms and submissions in Jotform.', tier: 'all',
    baseUrl: 'https://api.jotform.com', auth: { type: 'header', header: 'APIKEY', value: '{api_key}' },
    fields: [token()], test: { method: 'GET', path: '/user', accountPath: 'content.username' },
    setup: GENERIC_SETUP('Jotform > Settings > API'),
  }),
  soon('decipher', 'Forsta (Decipher)', 'research', 'Survey programming and data collection.', 'business', 'Use a Custom API connection meanwhile.'),
  soon('confirmit', 'Confirmit Horizons', 'research', 'Survey programming and panels.', 'business'),
  soon('questionpro', 'QuestionPro', 'research', 'Surveys and research panels.'),
  soon('google_forms', 'Google Forms', 'research', 'Form responses from Google Forms.', 'growth', 'Needs sign-in with your own Google app (OAuth).'),
  soon('cint', 'Cint', 'research', 'Sample exchange: buy sample from many panels.', 'business', 'Use a Custom API connection to the Cint Exchange meanwhile.'),
  soon('purespectrum', 'PureSpectrum', 'research', 'Sample marketplace.', 'business'),
  soon('lucid', 'Lucid Marketplace', 'research', 'Sample marketplace (Cint).', 'business'),
  soon('dynata', 'Dynata', 'research', 'Panel and sample provider.', 'business'),
  soon('toluna', 'Toluna', 'research', 'Panel and sample provider.', 'business'),
  soon('panel_management', 'Your own panel platform', 'research', 'Panel members and quotas from your own panel software.', 'business', 'Use a Custom API connection meanwhile.'),

  // ───── Sampledge suite ─────
  builtIn('sampbidx', 'SampBidx', 'sampledge', 'Send RFQs, companies and deals to your SampBidx bidding tool and follow their status.', '/app/integrations/sampbidx', 'sampbidx'),
  connect({
    key: 'website_enquiries', name: 'Website enquiries', category: 'leads', tier: 'all', scope: 'company',
    description: 'Every enquiry, download form, chat enquiry, newsletter sign-up and review from your own company website, through its Sampforce API.',
    baseUrl: '{base_url}', auth: { type: 'bearer', token: '{api_key}' },
    fields: [
      f('base_url', 'Website API address', 'url', { placeholder: 'https://www.example.com/api/v1/sampforce', help: 'Your website super admin > System > Sampforce (sales).' }),
      f('api_key', 'API key (sfk_...)', 'secret'),
      f('webhook_secret', 'Webhook signing secret', 'secret', { required: false, help: 'Optional. Set the same secret on the website with the webhook address shown after you connect, so enquiries arrive at once.' }),
    ],
    test: { method: 'GET', path: '/ping', accountPath: 'key.name' },
    setup: [
      'On your website open super admin > System > Sampforce (sales) and create an API key.',
      'Paste the API address and the key below and press Test & save.',
      'Optional: copy the webhook address shown after connecting into the website, with a signing secret, so enquiries arrive within seconds. Without it SampForce checks every few minutes.',
    ],
    afterConnect: { href: '/app/website-enquiries', label: 'Open Website Enquiry' },
    webhook: '/api/v1/hooks/website-enquiries/{id}',
    limitation: 'Each company connects its own website. Enquiries go to your organisation only.',
  }),
  // SampConnect (Sampledge-Connect): its module API answers GET /v1/integration/me for a SampForce module key
  // (sk_sampforce_...), which is the connection test (ADR 0142).
  connect({
    key: 'sampconnect', name: 'SampConnect', category: 'sampledge', tier: 'all',
    description: 'Chat, calls and meetings for the Sampledge suite. Connect your SampConnect account with its SampForce key.',
    baseUrl: '{base_url}', auth: { type: 'bearer', token: '{api_key}' },
    fields: [
      f('base_url', 'SampConnect API address', 'url', { placeholder: 'https://connect.example.com/api', help: 'Your SampConnect address followed by /api.' }),
      f('api_key', 'SampForce module key (sk_sampforce_...)', 'secret', { help: 'From SampConnect > Settings > Integrations > SampForce.' }),
    ],
    test: { method: 'GET', path: '/v1/integration/me', accountPath: 'tenantName' },
    setup: [
      'In SampConnect open Settings > Integrations, choose SampForce and create a module key.',
      'Paste your SampConnect API address and the key below and press Test & save.',
      'SampForce checks the key with SampConnect and shows the SampConnect account it belongs to.',
    ],
    limitation: 'SampForce checks the key with SampConnect and keeps it sealed. Sending companies, deals and follow-ups to SampConnect automatically is not built yet.',
  }),
  // SampConnect's calendar for Client Workspace meetings (ADR 0134, Kunal 2026-12-09: no Google Calendar). A new
  // connection of its own: the SampConnect entry below stays as it is.
  connect({
    key: 'sampconnect_calendar', name: 'SampConnect calendar', category: 'sampledge', tier: 'all',
    description: 'Your SampConnect calendar for meetings: meetings and blocked time from SampForce appear in SampConnect, meetings made in SampConnect appear in SampForce, and busy times close booking slots.',
    baseUrl: '{base_url}', auth: { type: 'bearer', token: '{api_key}' },
    fields: [
      f('base_url', 'SampConnect calendar API address', 'url', { placeholder: 'https://connect.example.com/api', help: 'From SampConnect > Admin > Integrations > SampForce calendar.' }),
      f('api_key', 'API key (sc_live_... or sc_test_...)', 'secret', { help: 'Created in SampConnect > Admin > Integrations > SampForce calendar. SampConnect shows it once.' }),
      f('calendar', 'Company calendar', 'text', { required: false, help: 'Optional: the email of the person whose SampConnect calendar is the company calendar. Empty = the SampConnect organisation owner.' }),
      f('invitations', 'Who emails attendees', 'select', { options: ['SampForce', 'SampConnect'], defaultValue: 'SampForce', help: 'For meetings booked in SampForce. SampForce: SampForce emails the calendar invitation with the SampConnect join link. SampConnect: SampForce sends none, so set the same choice in SampConnect. Meetings made in SampConnect are always emailed by SampConnect.' }),
      f('webhook_secret', 'Webhook signing secret', 'secret', { required: false, generated: true, help: 'Leave empty: SampForce makes one and shows it after you connect, with the webhook address, to paste into SampConnect.' }),
    ],
    test: { method: 'GET', path: '/v1/calendar/health', accountPath: 'calendar.name' },
    setup: [
      'In SampConnect open Admin > Integrations > SampForce calendar and create an API key.',
      'Paste the API address and the key below and press Test & save. SampForce checks them with SampConnect.',
      'SampForce then shows its webhook address and signing secret. Paste both into SampConnect, press Save, then Test connection: SampConnect sends a signed ping and SampForce answers.',
    ],
    afterConnect: { href: '/app/meetings', label: 'Open Meetings' },
    webhook: '/api/v1/hooks/sampconnect-calendar/{id}',
    limitation: 'Contract: docs/integrations/sampconnect-calendar-api.md. One company calendar per organisation; meetings up to 12 hours, blocks up to 62 days.',
  }),

  // ───── Webhooks & developer ─────
  builtIn('outgoing_webhooks', 'Outgoing webhooks', 'developer', 'SampForce calls your address when records change, signed so you can check them.', '/app/integrations?tab=developer#webhooks'),
  builtIn('api_keys', 'REST API and API keys', 'developer', 'Your developers read and write SampForce data with scoped API keys.', '/app/integrations?tab=developer#api-keys', 'api_access'),
  builtIn('browser_extension', 'Browser extension', 'developer', 'Capture companies and people from websites and LinkedIn.', '/app/integrations?tab=developer#extension'),
  soon('incoming_webhooks', 'Incoming webhooks', 'developer', 'An address other systems post to, with a signing secret and an event monitor.', 'all', 'Arrives in the next update.'),
  soon('sdk', 'SampForce SDK', 'developer', 'JavaScript and Python libraries for the SampForce API.', 'business'),

  // ───── Custom ─────
  {
    key: 'custom_rest', name: 'Custom REST API', category: 'custom', status: 'custom', tier: 'all',
    description: 'Any API: your address, sign-in method, headers and a test path.',
    auth: { type: 'custom' },
    fields: [
      f('provider', 'Provider', 'text', { required: false, placeholder: 'Acme Inc.', help: 'Who makes the app or API, for your records.' }),
      f('base_url', 'API address', 'url', { placeholder: 'https://api.example.com/v1' }),
      f('auth_type', 'Sign-in method', 'select', { options: ['none', 'bearer', 'header', 'basic', 'query'], defaultValue: 'bearer' }),
      f('auth_name', 'Header or parameter name', 'text', { required: false, help: 'For "header" (for example X-Api-Key) or "query" (for example api_key).' }),
      f('username', 'User name', 'text', { required: false, help: 'For basic sign-in.' }),
      f('secret', 'Key, token or password', 'secret', { required: false }),
      f('headers', 'Extra headers', 'text', { required: false, help: 'One per line or separated by ;, as Name: value.' }),
      f('test_path', 'Test path', 'text', { required: false, placeholder: '/me', help: 'A safe GET below the address, used by Test. Leave empty to save without a test.' }),
      f('webhook_url', 'Webhook URL', 'url', { required: false, help: 'Optional: the provider’s address SampForce sends events to, or where the provider posts to you. Kept for your records.' }),
    ],
    setup: ['Enter the address of the API and how it signs in.', 'Add a test path that answers with 2xx when the key is right, such as /me or /ping.', 'Press Test & save. SampForce adds the key on the server; your workspaces never see it.'],
  },
  {
    key: 'custom_graphql', name: 'Custom GraphQL API', category: 'custom', status: 'custom', tier: 'growth',
    description: 'Any GraphQL endpoint with a token; tested with a small query.',
    auth: { type: 'custom' },
    fields: [
      f('provider', 'Provider', 'text', { required: false, placeholder: 'Acme Inc.', help: 'Who makes the app or API, for your records.' }),
      f('base_url', 'GraphQL endpoint', 'url', { placeholder: 'https://api.example.com/graphql' }),
      f('auth_type', 'Sign-in method', 'select', { options: ['bearer', 'header', 'none'], defaultValue: 'bearer' }),
      f('auth_name', 'Header name', 'text', { required: false }),
      f('secret', 'Token', 'secret', { required: false }),
      f('headers', 'Extra headers', 'text', { required: false }),
      f('test_query', 'Test query', 'text', { required: false, defaultValue: '{ __typename }', help: 'Sent by Test.' }),
      f('webhook_url', 'Webhook URL', 'url', { required: false, help: 'Optional: the provider’s address SampForce sends events to, or where the provider posts to you. Kept for your records.' }),
    ],
    setup: ['Enter the endpoint and its token.', 'Press Test & save: SampForce sends the test query.'],
  },
];

// ───── Console settings, availability and connections ─────

/** The Console's choices for one catalogue entry; a built-in entry has none until changed. */
export interface PlatformIntegrationSettings {
  enabled: boolean;
  /** null = the entry's default tier decides; otherwise exactly these plan codes include it. */
  plans: string[] | null;
  addOn: boolean;
  addOnNote: string | null;
  maxConnections: number | null;
  monthlyCalls: number | null;
  shareDown: boolean;
  /** Limits for one plan, over the ones above (Kunal, 2026-11-30: limits are set apart from the permission). */
  planLimits: Record<string, IntegrationLimits>;
}

export interface IntegrationLimits {
  maxConnections: number | null;
  monthlyCalls: number | null;
}

export const DEFAULT_INTEGRATION_SETTINGS: PlatformIntegrationSettings = { enabled: true, plans: null, addOn: false, addOnNote: null, maxConnections: null, monthlyCalls: null, shareDown: true, planLimits: {} };

/**
 * The Console's word for an entry's permission: Enabled (every plan), Available for selected plans, Given to chosen
 * companies only (the default for everything outside OFFERED_BY_DEFAULT, ADR 0142), Restricted, Disabled.
 */
export type ConsoleIntegrationPermission = 'enabled' | 'selected_plans' | 'chosen_companies' | 'restricted' | 'disabled';

export const CONSOLE_INTEGRATION_PERMISSION_LABELS: Record<ConsoleIntegrationPermission, string> = {
  enabled: 'Enabled',
  chosen_companies: 'Chosen companies only',
  selected_plans: 'Available for selected plans',
  restricted: 'Restricted',
  disabled: 'Disabled',
};

/** Which plans include an entry, given the Console's settings and every plan code. */
export function plansIncluding(entry: Pick<IntegrationEntry, 'key' | 'tier' | 'status'>, settings: PlatformIntegrationSettings, planCodes: readonly string[]): string[] {
  if (entry.status === 'coming_soon' || !settings.enabled) return [];
  return planCodes.filter((p) => planIncludes(entry, settings, p));
}

export function consolePermission(entry: Pick<IntegrationEntry, 'key' | 'tier' | 'status'>, settings: PlatformIntegrationSettings, planCodes: readonly string[]): ConsoleIntegrationPermission {
  if (entry.status === 'coming_soon' || !settings.enabled) return 'disabled';
  if (!settings.plans && !offeredByDefault(entry.key)) return 'chosen_companies';
  const n = plansIncluding(entry, settings, planCodes).length;
  if (n === 0) return 'restricted';
  return n >= planCodes.length ? 'enabled' : 'selected_plans';
}

export const CLIENT_INTEGRATION_MODES = ['default', 'allow', 'block'] as const;
export type ClientIntegrationMode = (typeof CLIENT_INTEGRATION_MODES)[number];

export interface ClientIntegrationAccess {
  mode: ClientIntegrationMode;
  addOn: boolean;
  maxConnections: number | null;
  monthlyCalls: number | null;
  note: string | null;
}

export type IntegrationAvailabilityState = 'available' | 'add_on' | 'not_in_plan' | 'not_offered' | 'blocked' | 'off' | 'coming_soon';

/**
 * The only integrations every client is offered without the Console choosing (ADR 0142, Kunal 2026-12-09): SampBidx,
 * SampConnect, the SampConnect calendar and Email (SMTP). Everything else in the catalogue, shipped or added in the
 * Console, reaches a client only when the Console gives it to that client (Enabled on the client's page) or ticks it
 * for a plan. The company dialer stays offered too: it is part of Calls and is set up there, not on this page.
 * Website enquiries joined the list on 2026-12-10 (ADR 0149): each company connects its own website's Sampforce API.
 */
export const OFFERED_BY_DEFAULT = ['sampbidx', 'sampconnect', 'sampconnect_calendar', 'smtp', 'website_enquiries'] as const;
/** Offered by default, but set up in its own module, so the Integrations page does not list it to add. */
export const OFFERED_ELSEWHERE = ['cloud_dialer'] as const;

export function offeredByDefault(key: string): boolean {
  return (OFFERED_BY_DEFAULT as readonly string[]).includes(key) || (OFFERED_ELSEWHERE as readonly string[]).includes(key);
}

export const INTEGRATION_AVAILABILITY_LABELS: Record<IntegrationAvailabilityState, string> = {
  available: 'Available',
  add_on: 'Not in your plan',
  not_in_plan: 'Not in your plan',
  not_offered: 'Not given to your organisation',
  blocked: 'Not available for your organisation',
  off: 'Switched off by SampForce',
  coming_soon: 'Coming soon',
};

/** What an organisation sees on an integration it may not use (Kunal's wording, 2026-11-30). */
export const UNAVAILABLE_INTEGRATION_MESSAGE = 'This integration is not included in your current plan. Contact your administrator.';

export interface IntegrationAvailability {
  state: IntegrationAvailabilityState;
  /**
   * Why it is available: the plan, an add-on, the Console's allow for this client, or 'kept': connected before the
   * Console started giving integrations one by one (ADR 0142), so it keeps working and stays visible.
   */
  via: 'plan' | 'add_on' | 'client' | 'kept' | null;
  maxConnections: number | null;
  monthlyCalls: number | null;
  shareDown: boolean;
}

/** Whether a plan includes an entry by default: shipped plans by tier, the Console's own plans always. */
export function tierIncludes(tier: IntegrationTier, planCode: string): boolean {
  const i = (PLAN_CODES as readonly string[]).indexOf(planCode);
  if (i < 0) return true;
  if (tier === 'all') return true;
  return i >= (PLAN_CODES as readonly string[]).indexOf(tier === 'growth' ? 'growth' : 'business');
}

/**
 * Whether a plan includes an entry: the plans the Console ticked, or, when it never chose, the entry's tier, but only
 * for the few entries offered to everyone (ADR 0142). Anything else is in no plan until the Console says so.
 */
export function planIncludes(entry: Pick<IntegrationEntry, 'key' | 'tier'>, settings: PlatformIntegrationSettings, planCode: string | null): boolean {
  if (!planCode) return false;
  if (settings.plans) return settings.plans.includes(planCode);
  return offeredByDefault(entry.key) && tierIncludes(entry.tier, planCode);
}

/**
 * The one rule for what an organisation may use. Order matters: coming soon and SampForce's switch first, then the
 * Console's block for this client, then its allow or add-on, then the plan. A built-in entry also needs its plan
 * feature (featureOk false = the plan leaves the feature out). An entry the Console never gave this organisation is
 * 'not_offered' (ADR 0142), unless the organisation already had it connected (`connected`): then it keeps working.
 */
export function integrationAvailability(
  entry: Pick<IntegrationEntry, 'key' | 'status' | 'tier'>,
  settings: PlatformIntegrationSettings,
  access: ClientIntegrationAccess | null,
  planCode: string | null,
  featureOk = true,
  connected = false,
): IntegrationAvailability {
  const plan = planCode ? settings.planLimits?.[planCode] : undefined;
  const limits = {
    maxConnections: access?.maxConnections ?? plan?.maxConnections ?? settings.maxConnections,
    monthlyCalls: access?.monthlyCalls ?? plan?.monthlyCalls ?? settings.monthlyCalls,
    shareDown: settings.shareDown,
  };
  const out = (state: IntegrationAvailabilityState, via: IntegrationAvailability['via'] = null): IntegrationAvailability => ({ state, via, ...limits });
  if (entry.status === 'coming_soon') return out('coming_soon');
  if (!settings.enabled) return out('off');
  if (access?.mode === 'block') return out('blocked');
  if (access?.mode === 'allow') return out('available', 'client');
  if (access?.addOn) return out('available', 'add_on');
  if (!featureOk) return out('not_in_plan');
  if (planIncludes(entry, settings, planCode) && !settings.addOn) return out('available', 'plan');
  if (settings.addOn) return out('add_on');
  if (settings.plans || offeredByDefault(entry.key)) return out('not_in_plan');
  return connected ? out('available', 'kept') : out('not_offered');
}

// ───── Building the provider request (shared by the API and its tests) ─────

export type IntegrationValues = Record<string, string>;

export class IntegrationTemplateError extends Error {}

const HOST_SAFE = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
const PATH_SAFE = /^[A-Za-z0-9._:~-]+$/;

/**
 * Fills `{field}` placeholders. A whole-address placeholder at the start (for example `{instance_url}`) must be an
 * http(s) address; one inside the host must be a plain host name; elsewhere values are escaped. This keeps a typed
 * value from moving a request to another server.
 */
export function fillUrl(template: string, values: IntegrationValues): string {
  const lead = /^\{(\w+)\}/.exec(template);
  let head = '';
  let rest = template;
  if (lead) {
    const v = (values[lead[1]!] ?? '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(v)) throw new IntegrationTemplateError(`Enter a full address starting with https:// for ${lead[1]}.`);
    head = v;
    rest = template.slice(lead[0].length);
  }
  const hostEnd = head ? -1 : rest.indexOf('/', rest.indexOf('://') + 3);
  const filled = rest.replace(/\{(\w+)\}/g, (_, name: string, offset: number) => {
    const v = (values[name] ?? '').trim();
    if (!v) throw new IntegrationTemplateError(`${name} is missing.`);
    const inHost = !head && (hostEnd < 0 || offset < hostEnd);
    if (inHost) {
      if (!HOST_SAFE.test(v)) throw new IntegrationTemplateError(`${name} may only use letters, digits, dots and dashes.`);
      return v.toLowerCase();
    }
    return PATH_SAFE.test(v) ? v : encodeURIComponent(v);
  });
  return head + filled;
}

/** Fills placeholders in a header value (no escaping; line breaks are refused). */
export function fillText(template: string, values: IntegrationValues): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = values[name] ?? '';
    if (/[\r\n]/.test(v)) throw new IntegrationTemplateError(`${name} may not contain line breaks.`);
    return v;
  });
}

export interface IntegrationRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

const b64 = (s: string) => (typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(s))) : Buffer.from(s, 'utf8').toString('base64'));

/** "Name: value" headers, one per line or separated by semicolons. */
export function parseHeaderLines(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (raw ?? '').split(/[\n;]/)) {
    const t = line.trim();
    if (!t) continue;
    const i = t.indexOf(':');
    if (i <= 0) throw new IntegrationTemplateError(`"${t}" is not a header. Write it as Name: value.`);
    const name = t.slice(0, i).trim();
    if (!/^[A-Za-z0-9-]+$/.test(name)) throw new IntegrationTemplateError(`"${name}" is not a valid header name.`);
    out[name] = t.slice(i + 1).trim();
  }
  return out;
}

function applyAuth(auth: IntegrationAuth, values: IntegrationValues, req: IntegrationRequest): void {
  let a = auth;
  if (a.type === 'custom') {
    const kind = values.auth_type || 'none';
    const secret = '{secret}';
    a =
      kind === 'bearer' ? { type: 'bearer', token: secret }
      : kind === 'header' ? { type: 'header', header: values.auth_name || 'X-Api-Key', value: secret }
      : kind === 'basic' ? { type: 'basic', user: '{username}', pass: secret }
      : kind === 'query' ? { type: 'query', param: values.auth_name || 'api_key', value: secret }
      : { type: 'none' };
    if (a.type === 'header' && !/^[A-Za-z0-9-]+$/.test(a.header)) throw new IntegrationTemplateError('The header name may only use letters, digits and dashes.');
  }
  if (a.type === 'bearer') req.headers.Authorization = `Bearer ${fillText(a.token, values)}`;
  else if (a.type === 'header') req.headers[a.header] = fillText(a.value, values);
  else if (a.type === 'basic') req.headers.Authorization = `Basic ${b64(`${fillText(a.user, values)}:${fillText(a.pass, values)}`)}`;
  else if (a.type === 'query') {
    const u = new URL(req.url);
    u.searchParams.set(a.param, fillText(a.value, values));
    req.url = u.toString();
  }
}

/** Joins the base address and a path ('' = the base itself). */
function join(base: string, path: string): string {
  if (!path) return base;
  return base.replace(/\/+$/, '') + (path.startsWith('/') || path.startsWith('?') ? path : `/${path}`);
}

/** The request a connection test sends, or null when the entry has nothing to test. */
export function buildTestRequest(entry: IntegrationEntry, values: IntegrationValues): IntegrationRequest | null {
  if (!entry.auth || !entry.baseUrl) {
    if (entry.status !== 'custom') return null;
  }
  if (entry.status === 'custom') {
    const base = fillUrl('{base_url}', values);
    const headers = parseHeaderLines(values.headers);
    let req: IntegrationRequest;
    if (entry.key === 'custom_graphql') {
      req = { method: 'POST', url: base, headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query: values.test_query || '{ __typename }' }) };
    } else {
      const path = (values.test_path ?? '').trim();
      if (!path) return null;
      if (/^[a-z]+:/i.test(path) || path.startsWith('//')) throw new IntegrationTemplateError('The test path goes below the API address; enter only the path, such as /me.');
      req = { method: 'GET', url: join(base, path), headers: { ...headers, Accept: 'application/json' } };
    }
    applyAuth(entry.auth ?? { type: 'custom' }, values, req);
    return req;
  }
  const t = entry.test;
  if (!t) return null;
  const req: IntegrationRequest = {
    method: t.method,
    url: join(fillUrl(entry.baseUrl!, values), t.path ? (t.path.includes('{') ? fillPath(t.path, values) : t.path) : ''),
    headers: { Accept: 'application/json', ...Object.fromEntries(Object.entries(t.headers ?? {}).map(([k, v]) => [k, fillText(v, values)])) },
  };
  if (t.body !== undefined) {
    req.body = t.body;
    req.headers['Content-Type'] = t.contentType ?? 'application/json';
  }
  applyAuth(entry.auth!, values, req);
  return req;
}

/** Placeholders in a path or query string: values escaped. */
function fillPath(path: string, values: IntegrationValues): string {
  return path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = (values[name] ?? '').trim();
    if (!v) throw new IntegrationTemplateError(`${name} is missing.`);
    return PATH_SAFE.test(v) ? v : encodeURIComponent(v);
  });
}

/** Reads a dot path (a.b.c) from a JSON answer. */
export function readPath(json: unknown, path: string): unknown {
  let cur: unknown = json;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

// ───── Wire types and input schemas ─────

/**
 * Connection states, with the words used everywhere (Kunal, 2026-11-30): Connection required, Connecting, Connected,
 * Connection failed, Disconnected, Reauthorization required. "prepared" is an old Console-prepared row waiting for keys.
 */
export const ORG_INTEGRATION_STATES = ['prepared', 'connecting', 'untested', 'connected', 'error', 'reauth', 'disconnected'] as const;
export type OrgIntegrationState = (typeof ORG_INTEGRATION_STATES)[number];

export const ORG_INTEGRATION_STATE_LABELS: Record<OrgIntegrationState, string> = {
  prepared: 'Connection required',
  connecting: 'Connecting',
  untested: 'Connected, not tested',
  connected: 'Connected',
  error: 'Connection failed',
  reauth: 'Reauthorization required',
  disconnected: 'Disconnected',
};

/** The database status for each state. */
export const ORG_INTEGRATION_STATUS_TO_STATE = {
  PREPARED: 'prepared',
  CONNECTING: 'connecting',
  UNTESTED: 'untested',
  CONNECTED: 'connected',
  ERROR: 'error',
  REAUTH: 'reauth',
  DISCONNECTED: 'disconnected',
} as const satisfies Record<string, OrgIntegrationState>;

/** States that count as an organisation's live connection (limits, "connected" counts). */
export const LIVE_ORG_INTEGRATION_STATUSES = ['UNTESTED', 'CONNECTED', 'ERROR', 'REAUTH'] as const;

export interface IntegrationCatalogueRow extends IntegrationEntry {
  availability: IntegrationAvailability;
  /** Connections this organisation has of it (not disconnected). */
  connections: number;
  addOnNote: string | null;
}

export interface OrgIntegrationRow {
  id: string;
  key: string;
  name: string;
  category: IntegrationCategory;
  label: string;
  state: OrgIntegrationState;
  /** Non-secret values (addresses, account names). */
  config: Record<string, string>;
  /** Secret field -> its last four characters ("••••1234"), never the value. */
  secretHints: Record<string, string>;
  account: string | null;
  lastTestedAt: string | null;
  lastError: string | null;
  lastUsedAt: string | null;
  preparedBy: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  callsThisMonth: number;
  monthlyCalls: number | null;
  /** The address the provider posts to (website enquiries), when the entry has one. */
  webhookUrl: string | null;
  /** Connected with the provider's sign-in page (Microsoft 365, Google Workspace). */
  oauth: boolean;
}

/** A built-in feature connected outside the catalogue's own connections (company dialers), shown in Connected. */
export interface BuiltInConnectionRow {
  key: string;
  name: string;
  category: IntegrationCategory;
  label: string;
  state: OrgIntegrationState;
  account: string | null;
  lastTestedAt: string | null;
  href: string;
}

/**
 * "Your connections" (ADR 0110): every connection the organisation has, wherever it was set up. Catalogue connections,
 * the built-in apps and own servers (email server, AI keys, WhatsApp, SMS, card payments, DocuSign, SampBidx), company
 * dialers, everyone's linked mailboxes, API keys and outgoing webhooks, in one list. Secrets never leave the server:
 * a secret detail is only "Saved" or its last four characters.
 */
export const CONNECTION_SOURCES = ['catalogue', 'app', 'own_server', 'dialer', 'mailbox', 'api_key', 'webhook'] as const;
export type ConnectionSource = (typeof CONNECTION_SOURCES)[number];

/** The panel that opens on the Integrations page to manage a connection (no jump to another page or tab). */
export const CONNECTION_PANELS = ['org', 'smtp', 'ai', 'whatsapp', 'twilio', 'payments', 'docusign', 'sampbidx', 'api_keys', 'webhooks', 'mailbox', 'extension'] as const;
export type ConnectionPanel = (typeof CONNECTION_PANELS)[number];

export interface ConnectionDetailItem {
  label: string;
  value: string;
  /** A saved secret: value is only "Saved" or "••••1234". */
  secret?: boolean;
}

export interface ConnectionSummary {
  /** Unique across sources, e.g. "org:<id>", "app:SMTP", "dialer:<id>". */
  id: string;
  source: ConnectionSource;
  /** Catalogue key where there is one (smtp, whatsapp, website_enquiries, cloud_dialer...). */
  key: string;
  name: string;
  category: IntegrationCategory;
  /** The organisation's own name for it, or the account it reaches. */
  label: string;
  state: OrgIntegrationState;
  account: string | null;
  /** What was entered, secrets masked. */
  details: ConnectionDetailItem[];
  /** Something still to do, in words (e.g. waiting for the provider's first webhook). */
  note: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  connectedAt: string | null;
  connectedBy: string | null;
  /** A personal connection (mailbox): whose it is. */
  owner: string | null;
  /** Opens a panel on the Integrations page. */
  panel: { kind: ConnectionPanel; id?: string } | null;
  /** Or, for a connection managed in its own module (company dialer, email inbox), that page. */
  href: string | null;
  /** POST here to test it now, where a test exists. */
  testPath: string | null;
}

export interface ConnectionsOverview {
  connections: ConnectionSummary[];
  totals: { all: number; working: number; attention: number; untested: number };
}

/** States that need someone to act. */
export const ATTENTION_STATES: readonly OrgIntegrationState[] = ['error', 'reauth', 'prepared'];

export interface OrgIntegrationEventRow {
  id: string;
  kind: string;
  ok: boolean;
  summary: string;
  actor: string | null;
  createdAt: string;
}

export interface OrgIntegrationUsageRow {
  month: string;
  calls: number;
  failures: number;
}

export interface OrgIntegrationDetail extends OrgIntegrationRow {
  /** A signing secret SampForce made (a field with `generated`), shown only to the Super Workspace to copy into the other system. */
  sharedSecret: { label: string; value: string } | null;
  events: OrgIntegrationEventRow[];
  usage: OrgIntegrationUsageRow[];
}

export interface IntegrationTestResult {
  ok: boolean;
  status: number | null;
  message: string;
  account: string | null;
  /** What was called, without keys: "GET https://api.hubapi.com/account-info/v3/details". */
  request: string | null;
}

const valueMap = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.string().max(4000)).refine((r) => Object.keys(r).length <= 30, 'Too many fields.');

export const orgIntegrationCheckSchema = z.object({
  key: z.string().min(1).max(60),
  /** An existing connection whose saved secrets fill in the ones left empty. */
  id: z.string().uuid().optional(),
  values: valueMap,
}).strict();
export type OrgIntegrationCheckInput = z.infer<typeof orgIntegrationCheckSchema>;

export const orgIntegrationCreateSchema = z.object({
  key: z.string().min(1).max(60),
  label: z.string().trim().min(1).max(80),
  values: valueMap,
}).strict();
export type OrgIntegrationCreateInput = z.infer<typeof orgIntegrationCreateSchema>;

/** Starts a sign-in connection (Microsoft 365, Google Workspace): optional own-app values; id = reconnect that one. */
export const orgIntegrationOAuthStartSchema = z.object({
  key: z.string().min(1).max(60),
  label: z.string().trim().min(1).max(80),
  id: z.string().uuid().optional(),
  values: valueMap.optional(),
}).strict();
export type OrgIntegrationOAuthStartInput = z.infer<typeof orgIntegrationOAuthStartSchema>;

export const orgIntegrationUpdateSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  /** Secret fields left out or empty keep their saved value. */
  values: valueMap.optional(),
}).strict();
export type OrgIntegrationUpdateInput = z.infer<typeof orgIntegrationUpdateSchema>;

const maxConnections = z.number().int().min(0).max(1000).nullable();
const monthlyCalls = z.number().int().min(0).max(100_000_000).nullable();

/** The Console's permission for one entry: on or off, and which plans include it (null = the entry's tier). Nothing else. */
export const integrationPermissionSchema = z.object({
  enabled: z.boolean(),
  plans: z.array(z.string().min(1).max(60)).max(60).nullable(),
}).strict();
export type IntegrationPermissionInput = z.infer<typeof integrationPermissionSchema>;

/** One plan in the plan matrix: switch an entry on or off for that plan. */
export const integrationPlanToggleSchema = z.object({ included: z.boolean() }).strict();

/** Limits, kept apart from the permission: for every plan, and per plan. Empty = no limit. */
export const integrationLimitsSchema = z.object({
  maxConnections,
  monthlyCalls,
  planLimits: z.record(z.string().min(1).max(60), z.object({ maxConnections, monthlyCalls }).strict()).refine((r) => Object.keys(r).length <= 60, 'Too many plans.'),
}).strict();
export type IntegrationLimitsInput = z.infer<typeof integrationLimitsSchema>;

/** One company's override: follow the plan, Enabled or Disabled, with optional own limits. */
export const clientIntegrationAccessSchema = z.object({
  mode: z.enum(CLIENT_INTEGRATION_MODES),
  addOn: z.boolean().default(false),
  /** Optional company limits; the permission itself is the mode only (ADR 0105). */
  maxConnections: maxConnections.default(null),
  monthlyCalls: monthlyCalls.default(null),
  note: z.string().trim().max(300).nullable().default(null),
}).strict();

const fieldSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Field keys use lower-case letters, digits and underscores.'),
  label: z.string().trim().min(1).max(80),
  kind: z.enum(INTEGRATION_FIELD_KINDS),
  required: z.boolean().optional(),
  help: z.string().trim().max(240).optional(),
  placeholder: z.string().trim().max(120).optional(),
  options: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  defaultValue: z.string().max(200).optional(),
}).strict();

const authSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }).strict(),
  z.object({ type: z.literal('bearer'), token: z.string().min(1).max(200) }).strict(),
  z.object({ type: z.literal('header'), header: z.string().regex(/^[A-Za-z0-9-]{1,60}$/, 'The header name may only use letters, digits and dashes.'), value: z.string().min(1).max(200) }).strict(),
  z.object({ type: z.literal('basic'), user: z.string().max(200), pass: z.string().max(200) }).strict(),
  z.object({ type: z.literal('query'), param: z.string().regex(/^[A-Za-z0-9_.-]{1,60}$/), value: z.string().min(1).max(200) }).strict(),
]);

/** A connection type the Console adds to the catalogue (Kunal, 2026-11-28: "Console prepares, Super activates"). */
export const consoleIntegrationTypeSchema = z.object({
  name: z.string().trim().min(2).max(80),
  category: z.enum(INTEGRATION_CATEGORIES),
  description: z.string().trim().min(3).max(300),
  baseUrl: z.string().trim().min(8).max(300),
  auth: authSchema,
  fields: z.array(fieldSchema).min(1).max(15),
  test: z.object({ method: z.enum(['GET', 'POST']), path: z.string().max(300), body: z.string().max(2000).optional(), contentType: z.string().max(100).optional(), okPath: z.string().max(100).optional(), accountPath: z.string().max(100).optional() }).strict().nullable(),
  setup: z.array(z.string().trim().min(1).max(240)).max(8),
  docsUrl: z.string().url().max(300).nullable(),
  tier: z.enum(['all', 'growth', 'business']),
}).strict();
export type ConsoleIntegrationTypeInput = z.infer<typeof consoleIntegrationTypeSchema>;


export interface ConsoleIntegrationRow extends IntegrationEntry {
  settings: PlatformIntegrationSettings;
  permission: ConsoleIntegrationPermission;
  /** The plan codes that include it now. */
  plansIncluded: string[];
  /** Clients with at least one live connection of it, and the connections in total. Never the keys. */
  clients: number;
  connections: number;
  /** Companies with their own Enabled / Disabled choice for it. */
  overrides: { allowed: number; blocked: number };
  updatedAt: string | null;
  /** One of the few offered to every client without a choice (ADR 0142). */
  offeredByDefault: boolean;
}

/** One client and one integration, for the Console's "Give to companies" list (ADR 0142). */
export interface ConsoleIntegrationClientRow {
  tenantId: string;
  client: string;
  planCode: string | null;
  mode: ClientIntegrationMode;
  state: IntegrationAvailabilityState;
  /** Live connections the client has of it. */
  connections: number;
}

/** One client's connection as the Console sees it: metadata and state only, never keys or settings. */
export interface ConsoleConnectionRow {
  id: string;
  tenantId: string;
  client: string;
  planCode: string | null;
  key: string;
  integration: string;
  label: string;
  state: OrgIntegrationState;
  account: string | null;
  connectedBy: string | null;
  connectedAt: string;
  lastTestedAt: string | null;
  updatedAt: string;
  /** Allowed by the plan, by the company override, or no longer allowed. */
  permission: IntegrationAvailabilityState;
}

/** The integration audit log: the Console's permission changes and every company's connection events. */
export interface ConsoleIntegrationActivityRow {
  id: string;
  at: string;
  source: 'console' | 'workspace';
  tenantId: string | null;
  client: string | null;
  key: string | null;
  integration: string | null;
  action: string;
  summary: string;
  actor: string | null;
  ok: boolean;
}

export interface ConsoleClientIntegrationRow {
  key: string;
  name: string;
  category: IntegrationCategory;
  status: IntegrationStatus;
  availability: IntegrationAvailability;
  access: ClientIntegrationAccess | null;
  offeredByDefault: boolean;
  /** Status only: the Console never sees a client's keys or settings. */
  connections: { id: string; label: string; state: OrgIntegrationState; account: string | null; connectedBy: string | null; lastTestedAt: string | null; createdAt: string; updatedAt: string }[];
}

/** The fields of an entry that hold secrets. */
export const secretFields = (entry: Pick<IntegrationEntry, 'fields'>): string[] => (entry.fields ?? []).filter((x) => x.kind === 'secret').map((x) => x.key);

export const INTEGRATION_BY_KEY: Record<string, IntegrationEntry> = Object.fromEntries(INTEGRATION_CATALOGUE.map((e) => [e.key, e]));
