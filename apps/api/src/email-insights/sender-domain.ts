import { promises as dns } from 'node:dns';
import type { DnsCheck, SenderDomainHealth } from '@dealflow/types';

/*
 * Sender domain checks for Email Insights' Deliverability view (2026-12-09): MX, SPF, DKIM and DMARC read from public
 * DNS. Free and rule-based. DKIM keys live under a selector the sender chose, which DNS cannot list, so the common
 * selectors of the big providers are tried; "not found" therefore means "not found under a known selector".
 */

/** Selectors used by Microsoft 365, Google Workspace, Zoho, Amazon SES, SendGrid, Mailgun, cPanel and others. */
export const DKIM_SELECTORS = ['selector1', 'selector2', 'google', 'default', 'k1', 'k2', 's1', 's2', 'dkim', 'mail', 'zoho', 'zmail', 'smtp', 'mxvault', 'sig1', 'everlytickey1', 'krs', 'mandrill', 'pm', 'em', 'hs1', 'hs2'];

type TxtResolver = (name: string) => Promise<string[][]>;
type MxResolver = (name: string) => Promise<{ exchange: string; priority: number }[]>;
type CnameResolver = (name: string) => Promise<string[]>;

export interface DnsResolvers {
  txt: TxtResolver;
  mx: MxResolver;
  cname: CnameResolver;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(Object.assign(new Error('DNS timeout'), { code: 'ETIMEOUT' })), ms))]);

export const systemResolvers: DnsResolvers = {
  txt: (n) => withTimeout(dns.resolveTxt(n), 4000),
  mx: (n) => withTimeout(dns.resolveMx(n), 4000),
  cname: (n) => withTimeout(dns.resolveCname(n), 4000),
};

const missing = (err: unknown) => ['ENOTFOUND', 'ENODATA', 'ENOTIMP', 'NXDOMAIN'].includes((err as { code?: string }).code ?? '');
const joinTxt = (rows: string[][]) => rows.map((parts) => parts.join(''));

async function txtOf(r: DnsResolvers, name: string): Promise<string[] | null> {
  try {
    return joinTxt(await r.txt(name));
  } catch (err) {
    if (missing(err)) return [];
    return null;
  }
}

export function checkSpf(records: string[] | null): DnsCheck {
  if (records === null) return { state: 'unknown', record: null, note: 'DNS could not be read just now. Try again later.' };
  const spf = records.filter((t) => /^v=spf1\b/i.test(t.trim()));
  if (!spf.length) return { state: 'fail', record: null, note: 'No SPF record. Receiving servers cannot tell which servers may send for this domain, so mail is more likely to land in junk.' };
  if (spf.length > 1) return { state: 'fail', record: spf.join(' | ').slice(0, 500), note: 'More than one SPF record. Receivers treat that as an error: merge them into one.' };
  const rec = spf[0]!.trim();
  if (/\s\+all\b/i.test(rec)) return { state: 'fail', record: rec, note: 'SPF ends in +all, which lets any server send as you. Use ~all or -all.' };
  if (/\s\?all\b/i.test(rec) || !/[~-]all\b/i.test(rec)) return { state: 'warn', record: rec, note: 'SPF does not end in ~all or -all, so it protects little.' };
  const lookups = (rec.match(/\b(include|a|mx|ptr|exists|redirect)[:=\s]/gi) ?? []).length;
  if (lookups > 10) return { state: 'warn', record: rec, note: 'SPF needs more than 10 DNS look-ups; receivers may ignore it.' };
  return { state: 'pass', record: rec, note: 'SPF is published.' };
}

export function checkDmarc(records: string[] | null): DnsCheck {
  if (records === null) return { state: 'unknown', record: null, note: 'DNS could not be read just now. Try again later.' };
  const rec = records.find((t) => /^v=DMARC1\b/i.test(t.trim()))?.trim() ?? null;
  if (!rec) return { state: 'fail', record: null, note: 'No DMARC record. Gmail and Yahoo expect one from bulk senders; add at least p=none with a rua report address.' };
  const policy = /\bp=(none|quarantine|reject)\b/i.exec(rec)?.[1]?.toLowerCase();
  if (!policy) return { state: 'warn', record: rec, note: 'DMARC has no valid policy (p=).' };
  if (policy === 'none') return { state: 'warn', record: rec, note: 'DMARC is in monitoring mode (p=none). Move to quarantine once reports look clean.' };
  return { state: 'pass', record: rec, note: 'DMARC is published with an enforcing policy.' };
}

export async function checkDkim(r: DnsResolvers, domain: string, selectors = DKIM_SELECTORS): Promise<DnsCheck & { selectors: string[] }> {
  const found: string[] = [];
  let record: string | null = null;
  let unreadable = 0;
  await Promise.all(
    selectors.map(async (sel) => {
      const name = `${sel}._domainkey.${domain}`;
      const txt = await txtOf(r, name);
      if (txt === null) unreadable++;
      if (txt?.some((t) => /\bp=[A-Za-z0-9+/=]{20,}/.test(t) || /^v=DKIM1\b/i.test(t))) {
        found.push(sel);
        record ??= txt.find((t) => /p=/.test(t))?.slice(0, 120) ?? null;
        return;
      }
      // Microsoft 365 and many providers publish DKIM as a CNAME to their own key.
      try {
        const cname = await r.cname(name);
        if (cname.length) {
          found.push(sel);
          record ??= `CNAME ${cname[0]}`;
        }
      } catch {
        /* no CNAME */
      }
    }),
  );
  found.sort();
  if (found.length) return { state: 'pass', record, note: 'A DKIM key is published.', selectors: found };
  if (unreadable === selectors.length) return { state: 'unknown', record: null, note: 'DNS could not be read just now. Try again later.', selectors: [] };
  return { state: 'warn', record: null, note: 'No DKIM key found under the usual selectors. Switch DKIM signing on with your email provider (it may use a selector SampForce cannot guess).', selectors: [] };
}

export async function checkMx(r: DnsResolvers, domain: string): Promise<DnsCheck> {
  try {
    const mx = (await r.mx(domain)).sort((a, b) => a.priority - b.priority);
    if (!mx.length) return { state: 'fail', record: null, note: 'No MX record: replies and bounce reports to this domain cannot arrive.' };
    return { state: 'pass', record: mx.slice(0, 3).map((m) => m.exchange).join(', '), note: 'The domain receives mail, so replies and bounce reports can arrive.' };
  } catch (err) {
    if (missing(err)) return { state: 'fail', record: null, note: 'No MX record: replies and bounce reports to this domain cannot arrive.' };
    return { state: 'unknown', record: null, note: 'DNS could not be read just now. Try again later.' };
  }
}

/** Every check for one domain. Volumes and rates are filled in by the caller. */
export async function checkDomain(r: DnsResolvers, domain: string): Promise<Pick<SenderDomainHealth, 'domain' | 'mx' | 'spf' | 'dkim' | 'dmarc' | 'checkedAt'>> {
  const [root, dmarc, mx, dkim] = await Promise.all([txtOf(r, domain), txtOf(r, `_dmarc.${domain}`), checkMx(r, domain), checkDkim(r, domain)]);
  return { domain, mx, spf: checkSpf(root), dkim, dmarc: checkDmarc(dmarc), checkedAt: new Date().toISOString() };
}

/** Results are kept for 30 minutes per domain, so the page stays quick and DNS is not asked again on every visit. */
export class DomainCheckCache {
  private readonly cache = new Map<string, { at: number; value: Awaited<ReturnType<typeof checkDomain>> }>();
  constructor(
    private readonly resolvers: DnsResolvers = systemResolvers,
    private readonly ttlMs = 30 * 60_000,
  ) {}

  async get(domain: string, fresh = false): Promise<Awaited<ReturnType<typeof checkDomain>>> {
    const hit = this.cache.get(domain);
    if (!fresh && hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    const value = await checkDomain(this.resolvers, domain);
    this.cache.set(domain, { at: Date.now(), value });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
    return value;
  }
}
