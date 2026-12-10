import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Stand-in for SampConnect's calendar API, written from docs/integrations/sampconnect-calendar-api.md (ADR 0134). It
 * is not SampConnect's code and has not been run against SampConnect itself.
 */
export const SAMPCONNECT_KEY = 'scc_test_key_0123456789abcdef';
export const SAMPCONNECT_SECRET = 'sampconnect-calendar-secret-0123456789';

export interface FixtureEvent {
  sampforceId: string;
  id: string;
  body: Record<string, unknown>;
}

export interface SampConnectCalendarFixture {
  url: string;
  /** Busy times SampConnect reports (besides SampForce's own events). */
  busy: { id: string; start: string; end: string; title?: string }[];
  events: Map<string, FixtureEvent>;
  deleted: string[];
  calls: string[];
  /** The next n calls answer 503. */
  fail(n: number): void;
  close(): Promise<void>;
}

export async function startSampConnectCalendar(listenOn = 0): Promise<SampConnectCalendarFixture> {
  const busy: SampConnectCalendarFixture['busy'] = [];
  const events = new Map<string, FixtureEvent>();
  const deleted: string[] = [];
  const calls: string[] = [];
  let failing = 0;
  let seq = 0;
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://fixture');
      calls.push(`${req.method} ${url.pathname}${url.search}`);
      const json = (status: number, body?: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(body === undefined ? '' : JSON.stringify(body));
      };
      if (url.pathname === '/health') return json(200, { ok: true });
      if (req.headers.authorization !== `Bearer ${SAMPCONNECT_KEY}`) return json(401, { error: 'Invalid API key' });
      if (failing > 0) {
        failing--;
        return json(503, { error: 'Try again' });
      }
      if (req.method === 'GET' && url.pathname === '/v1/calendar/health') return json(200, { calendar: { id: 'cal_1', name: 'Company meetings', timeZone: 'Asia/Kolkata' } });
      if (req.method === 'GET' && url.pathname === '/v1/calendar/busy') {
        const own = [...events.values()].map((e) => ({ id: e.id, start: String(e.body.start), end: String(e.body.end), sampforceId: e.sampforceId }));
        return json(200, { busy: [...busy, ...own] });
      }
      const m = /^\/v1\/calendar\/events\/([^/]+)$/.exec(url.pathname);
      if (m) {
        const id = decodeURIComponent(m[1]!);
        if (req.method === 'PUT') {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
          // Contract v2: an event made in SampConnect is named by its own id in the body.
          const made = typeof body.eventId === 'string' ? busy.findIndex((b) => b.id === body.eventId) : -1;
          if (made >= 0) busy.splice(made, 1);
          const existing = events.get(id);
          const evt = { sampforceId: id, id: existing?.id ?? (typeof body.eventId === 'string' ? body.eventId : `evt_${++seq}`), body };
          events.set(id, evt);
          return json(existing ? 200 : 201, { id: evt.id, joinUrl: 'https://connect.example.com/room/abc' });
        }
        if (req.method === 'DELETE') {
          deleted.push(id);
          const had = events.delete(id);
          return json(had ? 200 : 404, had ? { ok: true } : { error: 'Not found' });
        }
      }
      return json(404, { error: 'Not found' });
    });
  });
  await new Promise<void>((r) => server.listen(listenOn, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    busy,
    events,
    deleted,
    calls,
    fail: (n) => {
      failing = n;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
