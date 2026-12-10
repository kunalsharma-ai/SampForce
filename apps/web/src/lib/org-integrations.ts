import { type ConnectionPanel, type IntegrationAvailabilityState, type IntegrationCatalogueRow, type IntegrationCategory, type IntegrationStatus, OFFERED_ELSEWHERE, type OrgIntegrationState } from '@dealflow/types';

/** API & Integrations (ADR 0104): shared look of catalogue cards and connection states. */

type Tone = 'neutral' | 'primary' | 'accent' | 'success' | 'warning' | 'critical';

/** One colour per category for the card's letter tile (theme tokens, so it follows the palette and dark mode). */
export const CATEGORY_TILE: Record<IntegrationCategory, string> = {
  communication: 'bg-primary/15 text-primary',
  telephony: 'bg-accent/15 text-accent',
  crm: 'bg-success/15 text-success',
  marketing: 'bg-warning/15 text-warning',
  support: 'bg-primary/15 text-primary',
  hr: 'bg-accent/15 text-accent',
  finance: 'bg-success/15 text-success',
  payments: 'bg-warning/15 text-warning',
  storage: 'bg-primary/15 text-primary',
  documents: 'bg-accent/15 text-accent',
  productivity: 'bg-success/15 text-success',
  calendar: 'bg-warning/15 text-warning',
  security: 'bg-critical/15 text-critical',
  analytics: 'bg-primary/15 text-primary',
  data: 'bg-accent/15 text-accent',
  ai: 'bg-success/15 text-success',
  research: 'bg-warning/15 text-warning',
  sampledge: 'bg-primary/20 text-primary',
  developer: 'bg-muted text-foreground',
  custom: 'bg-muted text-foreground',
  leads: 'bg-success/15 text-success',
};

export function initials(name: string): string {
  const words = name.replace(/\(.*?\)/g, '').split(/[\s.-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? words[0]?.[1] ?? '')).toUpperCase();
}

export const STATUS_TONE: Record<IntegrationStatus, Tone> = { built_in: 'primary', connect: 'success', custom: 'accent', coming_soon: 'neutral' };

export const AVAILABILITY_TONE: Record<IntegrationAvailabilityState, Tone> = { available: 'success', add_on: 'warning', not_in_plan: 'neutral', not_offered: 'neutral', blocked: 'critical', off: 'neutral', coming_soon: 'neutral' };

export const STATE_TONE: Record<OrgIntegrationState, Tone> = { connected: 'success', error: 'critical', prepared: 'warning', connecting: 'primary', untested: 'warning', reauth: 'warning', disconnected: 'neutral' };

/** Shown first when adding a connection: the ones offered to every client (ADR 0142). */
export const FEATURED_INTEGRATIONS = ['sampbidx', 'sampconnect', 'sampconnect_calendar', 'smtp'] as const;

/**
 * Built-in connections set up in a panel on the Integrations page (ADR 0110), by catalogue key. Opening one keeps the
 * person on the page instead of jumping to another tab.
 */
export const BUILT_IN_PANELS: Record<string, ConnectionPanel> = {
  // smtp has no panel here: email accounts are added and tested in Communication Settings (ADR 0116).
  whatsapp: 'whatsapp',
  twilio_sms: 'twilio',
  stripe_payments: 'payments',
  razorpay_payments: 'payments',
  docusign: 'docusign',
  openai: 'ai',
  anthropic: 'ai',
  gemini: 'ai',
  other_ai: 'ai',
  sampbidx: 'sampbidx',
  zapier: 'api_keys',
  api_keys: 'api_keys',
  data_export_api: 'api_keys',
  outgoing_webhooks: 'webhooks',
  browser_extension: 'extension',
};

/** Where a card's Connect button goes: the sign-in / keys page, the built-in's panel, or its own section elsewhere. */
export function connectHref(e: { key: string; status: string; builtIn?: { href: string } }): string {
  if (e.status !== 'built_in' || !e.builtIn) return `/app/integrations/connect/${e.key}`;
  const panel = BUILT_IN_PANELS[e.key];
  return panel ? `/app/integrations?open=${panel}` : e.builtIn.href;
}

/**
 * What the Super Workspace may add on the Integrations page (ADR 0142): only what SampForce gave the organisation
 * (offered to everyone, Enabled for it in the Console, or in its plan by the Console's choice). Entries it may keep
 * only because they were connected before are managed from Your connections, not offered again; the company dialer is
 * set up in Calls.
 */
export function addable(e: Pick<IntegrationCatalogueRow, 'key' | 'status' | 'availability'>): boolean {
  return e.availability.state === 'available' && e.availability.via !== 'kept' && e.status !== 'coming_soon' && e.status !== 'custom' && !(OFFERED_ELSEWHERE as readonly string[]).includes(e.key);
}

/** Whether the organisation may describe its own API: only when SampForce gave it the custom integration. */
export function customAllowed(rows: Pick<IntegrationCatalogueRow, 'key' | 'availability'>[] | undefined): boolean {
  return !!rows?.some((e) => e.key === 'custom_rest' && e.availability.state === 'available' && e.availability.via !== 'kept');
}
