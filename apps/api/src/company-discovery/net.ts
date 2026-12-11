import { publicFetch, UnsafeTargetError } from '../common/net-guard';

/*
 * Outbound requests of Company Discovery (ADR 0119). Every source is a public, free service at a fixed address, except
 * web search, whose address an organisation may set. Requests are size and time limited and never follow redirects
 * blindly. Tests send every request to a local stand-in with DISCOVERY_FIXTURE_URL (refused in production).
 */

export const DISCOVERY_USER_AGENT = 'SampForce/1.0 (company discovery; https://www.wikidata.org/wiki/Wikidata:Data_access)';
const MAX_BYTES = 4_000_000;
const TIMEOUT_MS = 15_000;

export class SourceError extends Error {
  override name = 'SourceError';
  /** The HTTP status the service answered with, when it answered; absent for timeouts and unreachable hosts. */
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface DiscoveryNet {
  /** GET a JSON document. `trusted` URLs (the server's own SearXNG) may be on the private network. */
  json(url: string, opts?: { trusted?: boolean; timeoutMs?: number }): Promise<unknown>;
}

export function discoveryNet(opts: { fixtureUrl?: string | undefined; allowPrivate: boolean }): DiscoveryNet {
  return {
    async json(raw, o = {}) {
      const target = new URL(raw);
      const init = { headers: { 'User-Agent': DISCOVERY_USER_AGENT, Accept: 'application/json' }, redirect: 'manual' as const, signal: AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS) };
      let res: Response;
      try {
        res = opts.fixtureUrl
          ? await fetch(`${opts.fixtureUrl}/site/${target.host}${target.pathname}${target.search}`, init)
          : await publicFetch(target, init, opts.allowPrivate || !!o.trusted);
      } catch (err) {
        if (err instanceof UnsafeTargetError) throw new SourceError(err.message);
        const e = err as { name?: string; cause?: { code?: string } };
        // Name the host and the reason, so a server without internet access (or behind a firewall) is plain to see.
        const host = target.host;
        if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new SourceError(`${host} did not answer in time. Check that this server can reach the internet.`);
        const code = e.cause?.code;
        if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') throw new SourceError(`${host} could not be found (DNS). Check this server's DNS and internet access.`);
        throw new SourceError(`${host} could not be reached${code ? ` (${code})` : ''}. Check that this server can reach the internet.`);
      }
      if (res.status === 429) throw new SourceError(`${target.host} asked to slow down (too many requests). Try again later.`, 429);
      if (res.status === 401 || res.status === 403) throw new SourceError(`${target.host} refused the request (status ${res.status}). Check the key or address.`, res.status);
      if (res.status >= 500) throw new SourceError(`${target.host} is busy or down just now (status ${res.status}). Try again later.`, res.status);
      if (res.status >= 300) throw new SourceError(`${target.host} answered with status ${res.status}.`, res.status);
      const len = Number(res.headers.get('content-length') ?? 0);
      if (len > MAX_BYTES) throw new SourceError('The answer was too large.');
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new SourceError('The answer was too large.');
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new SourceError('The service did not answer with data SampForce can read.');
      }
    },
  };
}
