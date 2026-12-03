import type { EventCertainty, UncertainReason } from '@dealflow/types';

/**
 * Decides whether a request for the open image or a tracked link looks like a person (ADR 0115). Nothing about the
 * request is stored except the outcome: no IP address and no user agent (ADR 0014).
 */
export interface HitClassification {
  certainty: Extract<EventCertainty, 'likely' | 'uncertain'>;
  reason: UncertainReason | null;
  /** A mail app's image proxy fetched it for the reader (Gmail, Yahoo): a real open, though later ones are cached. */
  proxy: 'gmail' | 'yahoo' | null;
}

const SCANNER_UA =
  /(bot\b|bot\/|crawler|spider|scanner|preview|python|curl|wget|java\/|go-http|okhttp|axios|node-fetch|libwww|headless|phantom|barracuda|mimecast|proofpoint|symantec|messagelabs|forcepoint|trend ?micro|sophos|fireeye|zscaler|ironport|cisco|safelinks|defender|appriver|vade|hornet|checkpoint|fortinet|cloudmark|spamtitan|linkchecker|slackbot|facebookexternalhit|whatsapp|skypeuripreview|teams)/i;

/** How soon after sending a hit is put down to a server checking the email rather than a person. */
export const TOO_SOON_MS = { open: 5_000, click: 10_000 } as const;
/** Two clicks on different links closer than this: a link checker walking the email. */
export const BURST_MS = 2_000;

export function classifyHit(input: {
  kind: 'open' | 'click';
  userAgent: string | null | undefined;
  method?: string;
  purpose?: string | null;
  sentAt: Date | null;
  now?: Date;
  /** For clicks: when another link of the same email was last clicked. */
  lastClickAt?: Date | null;
  lastClickUrl?: string | null;
  url?: string | null;
}): HitClassification {
  const ua = (input.userAgent ?? '').trim();
  const now = input.now ?? new Date();
  const uncertain = (reason: UncertainReason): HitClassification => ({ certainty: 'uncertain', reason, proxy: null });

  if (input.method && input.method.toUpperCase() === 'HEAD') return uncertain('scanner');
  if (input.purpose && /prefetch|preview/i.test(input.purpose)) return uncertain('prefetch');
  if (/GoogleImageProxy|ggpht\.com/i.test(ua)) return checkTiming({ certainty: 'likely', reason: null, proxy: 'gmail' });
  if (/YahooMailProxy/i.test(ua)) return checkTiming({ certainty: 'likely', reason: null, proxy: 'yahoo' });
  if (!ua) return uncertain('no_agent');
  if (SCANNER_UA.test(ua)) return uncertain('scanner');
  // Apple's privacy proxy fetches images for every message it receives with a bare "Mozilla/5.0".
  if (input.kind === 'open' && /^Mozilla\/5\.0$/i.test(ua)) return uncertain('apple_privacy');
  return checkTiming({ certainty: 'likely', reason: null, proxy: null });

  function checkTiming(c: HitClassification): HitClassification {
    if (input.sentAt && now.getTime() - input.sentAt.getTime() < TOO_SOON_MS[input.kind]) return uncertain('too_soon');
    if (input.kind === 'click' && input.lastClickAt && input.lastClickUrl && input.lastClickUrl !== input.url && now.getTime() - input.lastClickAt.getTime() < BURST_MS) {
      return uncertain('burst');
    }
    return c;
  }
}
