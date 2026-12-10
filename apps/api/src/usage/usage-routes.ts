import type { UsageMeterKey } from '@dealflow/types';

/**
 * The routes each counted action goes through (ADR 0140). Matching by route keeps the counting out of the features'
 * own code (company auto-fill stays exactly as built: only the button presses are counted, never the automatic fill
 * of a new company). Paths are without the /api/v1 prefix.
 */
export interface UsageRoute {
  meter: UsageMeterKey;
  method: 'POST' | 'PUT' | 'PATCH';
  path: RegExp;
  /** Units the request asks for (checked up front); 1 when not given. */
  units?: (body: Record<string, unknown>) => number;
  /** Units the action really used, read from its answer, when the request cannot say (a bulk check of "all"). */
  actual?: (result: unknown) => number | null;
}

const listLength = (v: unknown) => (Array.isArray(v) ? v.length : 0);

export const USAGE_ROUTES: UsageRoute[] = [
  { meter: 'company_autofill', method: 'POST', path: /^\/companies\/[^/]+\/enrich$/ },
  { meter: 'company_autofill', method: 'POST', path: /^\/companies\/autofill-preview$/ },
  { meter: 'people_finder', method: 'POST', path: /^\/companies\/[^/]+\/find-people$/ },
  { meter: 'discovery_searches', method: 'POST', path: /^\/company-discovery\/profiles\/[^/]+\/search$/ },
  { meter: 'discovery_companies', method: 'POST', path: /^\/company-discovery\/profiles\/[^/]+\/convert$/, units: (b) => listLength(b.ids) },
  { meter: 'email_verifications', method: 'POST', path: /^\/email-verifier\/check$/ },
  {
    meter: 'email_verifications',
    method: 'POST',
    path: /^\/email-verifier\/verify$/,
    units: (b) => (Array.isArray(b.emails) ? b.emails.length : 1),
    actual: (r) => (r && typeof r === 'object' && typeof (r as { queued?: unknown }).queued === 'number' ? (r as { queued: number }).queued : null),
  },
  { meter: 'campaign_launches', method: 'POST', path: /^\/email-campaigns\/[^/]+\/launch$/ },
];

export function usageRouteFor(method: string, path: string): UsageRoute | null {
  return USAGE_ROUTES.find((r) => r.method === method.toUpperCase() && r.path.test(path)) ?? null;
}
