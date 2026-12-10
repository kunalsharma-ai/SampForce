import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Stand-in for SampConnect's calendar API, written from SampConnect's own handover guide (2026-12-10, summarised in
 * docs/integrations/sampconnect-calendar-api.md): events, blocks, busy times, error bodies {"error":{"code","message"}},
 * 12-hour events and 62-day blocks. It is not SampConnect's code and has not been run against SampConnect itself.
 */
export const SAMPCONNECT_KEY = 'scc_test_key_0123456789abcdef';
export const SAMPCONNECT_SECRET = 'sampconnect-calendar-secret-0123456789';

export interface FixtureEvent {
  sampforceId: string;
  id: string;
  body: Record<string, unknown>;
}

export interface FixtureBlock {
  blockId: string;
  id: string;
  body: { start: string; end: string; title?: string; allDay?: boolean; person?: string };
}

export interface SampConnectCalendarFixture {
  url: string;
  /** Busy times SampConnect reports (besides SampForce's own events and blocks). */
  busy: { id: string; start: string; end: string; title?: string; person?: string }[];
  events: Map<string, FixtureEvent>;
  blocks: Map<string, FixtureBlock>;
  deleted: string[];
  calls: string[];
  /** The next n calls answer 503. */
  fail(n: number): void;
  /** The next n calls answer this status (409, 429 ...) with SampConnect's error body. */
  failWith(status: number, n: number, retryAfter?: number): void;
  close(): Promise<void>;
}

const CODES: Record<number, string> = { 400: 'VALIDATION_FAILED', 401: 'UNAUTHENTICATED', 404: 'NOT_FOUND', 409: 'CONFLICT', 429: 'RATE_LIMITED', 503: 'UNAVAILABLE' };

export async function startSampConnectCalendar(listenOn = 0): Promise<SampConnectCalendarFixture> {
  const busy: SampConnectCalendarFixture['busy'] = [];
  const events = new Map<string, FixtureEvent>();
  const blocks = new Map<string, FixtureBlock>();
  const deleted: string[] = [];
  const calls: string[] = [];
  let failing = 0;
  let forced: { status: number; n: number; retryAfter?: number } | null = null;
  let seq = 0;
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://fixture');
      calls.push(`${req.method} ${url.pathname}${url.search}`);
      const json = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(body === undefined ? '' : JSON.stringify(body));
      };
      const error = (status: number, message: string, headers: Record<string, string> = {}) => json(status, { error: { code: CODES[status] ?? 'ERROR', message } }, headers);
      if (url.pathname === '/health') return json(200, { ok: true });
      if (req.headers.authorization !== `Bearer ${SAMPCONNECT_KEY}`) return error(401, 'The API key is missing, wrong or revoked.');
      if (failing > 0) {
        failing--;
        return error(503, 'Try again');
      }
      if (forced && forced.n > 0) {
        forced.n--;
        const f = forced;
        if (!forced.n) forced = null;
        return error(f.status, f.status === 409 ? 'The same event is being changed by another call.' : 'Over 600 calls a minute.', f.retryAfter ? { 'retry-after': String(f.retryAfter) } : {});
      }
      const body = (): Record<string, unknown> => JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
      if (req.method === 'GET' && url.pathname === '/v1/calendar/health') return json(200, { calendar: { id: 'owner@example.com', name: 'Company meetings', timeZone: 'Asia/Kolkata' } });
      if (req.method === 'GET' && url.pathname === '/v1/calendar/busy') {
        const from = Date.parse(url.searchParams.get('from') ?? '');
        const to = Date.parse(url.searchParams.get('to') ?? '');
        if (!from || !to || to - from > 400 * 86_400_000) return error(400, 'from and to must be at most 400 days apart.');
        const own = [...events.values()].map((e) => ({ id: e.id, start: String(e.body.start), end: String(e.body.end), title: String(e.body.title ?? ''), sampforceId: e.sampforceId }));
        const held = [...blocks.values()].map((b) => ({ id: b.id, start: b.body.start, end: b.body.end, title: b.body.title, sampforceBlockId: b.blockId, ...(b.body.allDay ? { allDay: true } : {}) }));
        return json(200, { busy: [...busy, ...own, ...held] });
      }
      const m = /^\/v1\/calendar\/events\/([^/]+)$/.exec(url.pathname);
      if (m) {
        const id = decodeURIComponent(m[1]!);
        if (req.method === 'PUT') {
          const b = body();
          const start = Date.parse(String(b.start));
          const end = Date.parse(String(b.end));
          if (!b.title || !start || !end || end <= start) return error(400, 'title, start and end are required; end must be after start.');
          if (end - start > 12 * 3_600_000) return error(400, 'end: an event can last at most 12 hours.');
          const bad = (Array.isArray(b.attendees) ? (b.attendees as { role?: string }[]) : []).find((a) => a.role && !['organizer', 'team', 'client'].includes(a.role));
          if (bad) return error(400, `attendees.role must be organizer, team or client (got ${bad.role}).`);
          if (b.media !== undefined && b.media !== 'video' && b.media !== 'audio') return error(400, 'media must be video or audio.');
          // An event made in SampConnect is named by its own id in the body.
          const made = typeof b.eventId === 'string' ? busy.findIndex((x) => x.id === b.eventId) : -1;
          if (made >= 0) busy.splice(made, 1);
          const existing = events.get(id);
          const evt = { sampforceId: id, id: existing?.id ?? (typeof b.eventId === 'string' ? b.eventId : `evt_${++seq}`), body: b };
          events.set(id, evt);
          return json(200, { id: evt.id, joinUrl: `https://connect.example.com/join/${evt.id}` });
        }
        if (req.method === 'DELETE') {
          deleted.push(id);
          const had = events.delete(id);
          if (!had) return error(404, 'Event not known.');
          res.writeHead(204);
          return res.end();
        }
      }
      const k = /^\/v1\/calendar\/blocks\/([^/]+)$/.exec(url.pathname);
      if (k) {
        const blockId = decodeURIComponent(k[1]!);
        if (req.method === 'PUT') {
          const b = body() as FixtureBlock['body'];
          const start = Date.parse(b.start);
          const end = Date.parse(b.end);
          if (!start || !end || end <= start) return error(400, 'start and end are required; end must be after start.');
          if (end - start > 62 * 86_400_000) return error(400, 'end: a block can last at most 62 days.');
          const existing = blocks.get(blockId);
          const block = { blockId, id: existing?.id ?? `blk_sc_${++seq}`, body: b };
          blocks.set(blockId, block);
          return json(200, { id: block.id });
        }
        if (req.method === 'DELETE') {
          deleted.push(blockId);
          if (!blocks.delete(blockId)) return error(404, 'Block not known.');
          res.writeHead(204);
          return res.end();
        }
      }
      return error(404, 'Not found');
    });
  });
  await new Promise<void>((r) => server.listen(listenOn, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    busy,
    events,
    blocks,
    deleted,
    calls,
    fail: (n) => {
      failing = n;
    },
    failWith: (status, n, retryAfter) => {
      forced = { status, n, retryAfter };
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
