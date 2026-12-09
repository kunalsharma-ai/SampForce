import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Stand-in for SampBidx's inbound API v1, exactly as docs/integrations/sampbidx-api.md describes it: GET /v1/ping,
 * POST /v1/rfqs and POST /v1/rfq-emails (multipart), under /api (so the base URL is `${url}/api`). It is not
 * SampBidx: it shows SampForce keeps to the document, and SampBidx's own team must build the same endpoints.
 *
 * It also takes chat messages (POST /v1/messages, ADR 0078) and lists them at GET /__messages, and clients
 * (PUT /v1/clients/{externalId}, ADR 0080): one client per external id, contacts matched by external id or email,
 * name, email, country and time zone required; listed at GET /__clients. A company named "REFUSE" gets 422.
 * Deals (PUT /v1/deals/{externalId}, ADR 0099): one deal per external id, the client must exist already (by
 * client.id or client.externalId), name, currency and amount required; listed at GET /__deals. A deal
 * named "REFUSE" gets 422.
 *
 * SBX.key is accepted; any other key gets 401. An RFQ whose project name contains "REFUSE" gets 422. POST /__fail
 * with {"count": n} makes the next n sends answer 503; with {"count": n, "match": "text"} only sends whose body contains
 * that text fail, so browser specs running side by side don't take each other's failure. GET /__received lists what
 * arrived (for browser tests).
 */
export const SBX = { key: 'sbx_test_key_0123456789', account: 'Frequent Research Bids' };

export interface SbxPart {
  name: string;
  filename: string | null;
  contentType: string;
  size: number;
  text: string | null;
}

export interface SbxReceived {
  id: string;
  path: string;
  idempotencyKey: string | null;
  transferId: string | null;
  json: Record<string, unknown>;
  parts: SbxPart[];
}

export interface SbxMessage {
  id: string;
  idempotencyKey: string | null;
  json: Record<string, unknown>;
  parts: SbxPart[];
}

export interface SbxClient {
  id: string;
  externalId: string;
  puts: number;
  json: Record<string, unknown>;
  contacts: { id: string; externalId: string; email: string; name: string }[];
}

export interface SbxDeal {
  id: string;
  externalId: string;
  puts: number;
  clientId: string;
  idempotencyKeys: string[];
  json: Record<string, unknown>;
}

export interface SampbidxFixture {
  url: string;
  /** Deals by SampForce deal id; a second PUT updates the same one. */
  deals: Map<string, SbxDeal>;
  received: SbxReceived[];
  /** Clients by SampForce company id; a second PUT updates the same one. */
  clients: Map<string, SbxClient>;
  /** Chat messages SampBidx accepted, once each. */
  messages: SbxMessage[];
  calls: string[];
  failNext(n: number): void;
  /** Paths (like "/v1/clients") that answer 403 even with the right key, as a SampBidx that has not allowed or built them. */
  forbidden: Set<string>;
  close(): Promise<void>;
}

/** Signs a status callback the way SampBidx must: sha256=HMAC(secret, `${timestamp}.${body}`). */
export function sbxSign(secret: string, body: string, timestamp = String(Math.floor(Date.now() / 1000))): { timestamp: string; signature: string } {
  return { timestamp, signature: `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}` };
}

function parseMultipart(body: Buffer, contentType: string): SbxPart[] & { raw?: never } {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!m) return [];
  const boundary = Buffer.from(`--${m[1] ?? m[2]}`);
  const parts: SbxPart[] = [];
  let pos = body.indexOf(boundary);
  while (pos >= 0) {
    const start = pos + boundary.length;
    if (body.subarray(start, start + 2).toString() === '--') break;
    const next = body.indexOf(boundary, start);
    if (next < 0) break;
    const chunk = body.subarray(start + 2, next - 2);
    const sep = chunk.indexOf('\r\n\r\n');
    const head = chunk.subarray(0, sep).toString('utf8');
    const data = chunk.subarray(sep + 4);
    const name = /name="([^"]*)"/.exec(head)?.[1] ?? '';
    const star = /filename\*=UTF-8''([^;\r\n]+)/i.exec(head)?.[1];
    const plain = /filename="([^"]*)"/.exec(head)?.[1];
    const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1] ?? 'text/plain';
    parts.push({ name, filename: star ? decodeURIComponent(star) : (plain ?? null), contentType: type, size: data.length, text: type.startsWith('application/json') || type === 'message/rfc822' ? data.toString('utf8') : null });
    pos = next;
  }
  return parts;
}

export async function startSampbidxFixture(port = 0): Promise<SampbidxFixture> {
  const received: SbxReceived[] = [];
  const messages: SbxMessage[] = [];
  const messageByKey = new Map<string, SbxMessage>();
  const calls: string[] = [];
  const byKey = new Map<string, SbxReceived>();
  const clients = new Map<string, SbxClient>();
  const deals = new Map<string, SbxDeal>();
  let failures = 0;
  let failMatch: string | null = null;
  const forbidden = new Set<string>();
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://fixture');
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (u.pathname === '/health') return void res.writeHead(200).end('ok');
      if (u.pathname === '/__received') return void json(200, received);
      if (u.pathname === '/__messages') return void json(200, messages);
      if (u.pathname === '/__clients') return void json(200, [...clients.values()]);
      if (u.pathname === '/__deals') return void json(200, [...deals.values()]);
      if (u.pathname === '/__fail' && req.method === 'POST') {
        const ask = JSON.parse(raw.toString() || '{}') as { count?: number; match?: string };
        failures = Number(ask.count ?? 1);
        failMatch = ask.match ?? null;
        return void json(200, { failing: failures });
      }
      const takeFailure = () => {
        if (failures <= 0 || (failMatch !== null && !raw.toString('utf8').includes(failMatch))) return false;
        failures--;
        return true;
      };
      calls.push(`${req.method} ${u.pathname}`);
      // SampBidx's API lives under /api; anything else is not it.
      if (!u.pathname.startsWith('/api/v1/')) return void json(404, { error: { message: 'Not found' } });
      const path = u.pathname.slice('/api'.length);
      if (req.headers.authorization !== `Bearer ${SBX.key}`) return void json(401, { error: { message: 'Invalid API key' } });
      if ([...forbidden].some((f) => path.startsWith(f))) return void json(403, { error: { message: 'Not allowed for this key' } });
      if (req.method === 'GET' && path === '/v1/ping') return void json(200, { ok: true, account: { name: SBX.account }, apiVersion: 'v1' });
      if (req.method === 'POST' && path === '/v1/messages') {
        if (takeFailure()) {
          return void json(503, { error: { message: 'Temporarily unavailable' } });
        }
        const idem = (req.headers['idempotency-key'] as string | undefined) ?? null;
        if (idem && messageByKey.has(idem)) return void json(200, { id: messageByKey.get(idem)!.id, duplicate: true });
        const parts = parseMultipart(raw, String(req.headers['content-type'] ?? ''));
        const main = parts.find((p) => p.name === 'message');
        if (!main?.text) return void json(400, { error: { message: 'Missing the "message" part' } });
        const rec: SbxMessage = { id: `MSG-${randomBytes(3).toString('hex').toUpperCase()}`, idempotencyKey: idem, json: JSON.parse(main.text) as Record<string, unknown>, parts };
        messages.push(rec);
        if (idem) messageByKey.set(idem, rec);
        return void json(201, { id: rec.id });
      }
      const clientPath = /^\/v1\/clients\/([^/]+)$/.exec(path);
      if (req.method === 'PUT' && clientPath) {
        if (takeFailure()) {
          return void json(503, { error: { message: 'Temporarily unavailable' } });
        }
        const externalId = decodeURIComponent(clientPath[1]!);
        let body: { company?: { name?: string }; contacts?: { externalId?: string; name?: string; email?: string; country?: string; timeZone?: string }[] };
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch {
          return void json(400, { error: { message: 'Body is not JSON' } });
        }
        if (!body.company?.name) return void json(422, { error: { message: 'Company name is required' } });
        if (body.company.name.includes('REFUSE')) return void json(422, { error: { message: 'Industry must be one of the SampBidx industries' } });
        for (const c of body.contacts ?? []) {
          for (const f of ['name', 'email', 'country', 'timeZone'] as const) if (!c[f]) return void json(422, { error: { message: `Contact ${f} is required` } });
        }
        const prior = clients.get(externalId);
        const client: SbxClient = prior ?? { id: `CL-${randomBytes(3).toString('hex').toUpperCase()}`, externalId, puts: 0, json: {}, contacts: [] };
        client.puts++;
        client.json = body as Record<string, unknown>;
        for (const c of body.contacts ?? []) {
          const same = client.contacts.find((x) => x.externalId === c.externalId || x.email.toLowerCase() === c.email!.toLowerCase());
          if (same) Object.assign(same, { externalId: c.externalId!, email: c.email!, name: c.name! });
          else client.contacts.push({ id: `CT-${randomBytes(3).toString('hex').toUpperCase()}`, externalId: c.externalId!, email: c.email!, name: c.name! });
        }
        clients.set(externalId, client);
        return void json(prior ? 200 : 201, { id: client.id, url: `https://sampbidx.example/clients/${client.id}`, contacts: client.contacts.map((c) => ({ externalId: c.externalId, id: c.id })) });
      }
      const dealPath = /^\/v1\/deals\/([^/]+)$/.exec(path);
      if (req.method === 'PUT' && dealPath) {
        if (takeFailure()) {
          return void json(503, { error: { message: 'Temporarily unavailable' } });
        }
        const externalId = decodeURIComponent(dealPath[1]!);
        let body: { client?: { id?: string; externalId?: string } | null; deal?: { number?: string; name?: string; amount?: number; currency?: string } };
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch {
          return void json(400, { error: { message: 'Body is not JSON' } });
        }
        const client = [...clients.values()].find((c) => c.id === body.client?.id || c.externalId === body.client?.externalId);
        if (!client) return void json(422, { error: { message: 'Unknown client: send the client first' } });
        for (const f of ['name', 'currency'] as const) if (!body.deal?.[f]) return void json(422, { error: { message: `Deal ${f} is required` } });
        if (!(typeof body.deal!.amount === 'number' && body.deal!.amount > 0)) return void json(422, { error: { message: 'Deal amount is required' } });
        if (body.deal!.name!.includes('REFUSE')) return void json(422, { error: { message: 'Deal stage is not one SampBidx knows' } });
        const idem = (req.headers['idempotency-key'] as string | undefined) ?? '';
        const prior = deals.get(externalId);
        const deal: SbxDeal = prior ?? { id: `DL-${randomBytes(3).toString('hex').toUpperCase()}`, externalId, puts: 0, clientId: client.id, idempotencyKeys: [], json: {} };
        deal.puts++;
        deal.clientId = client.id;
        deal.json = body as Record<string, unknown>;
        if (idem) deal.idempotencyKeys.push(idem);
        deals.set(externalId, deal);
        return void json(prior ? 200 : 201, { id: deal.id, url: `https://sampbidx.example/deals/${deal.id}`, status: 'received' });
      }
      if (req.method === 'POST' && (path === '/v1/rfqs' || path === '/v1/rfq-emails')) {
        if (takeFailure()) {
          return void json(503, { error: { message: 'Temporarily unavailable' } });
        }
        const idem = (req.headers['idempotency-key'] as string | undefined) ?? null;
        if (idem && byKey.has(idem)) {
          const prior = byKey.get(idem)!;
          return void json(200, { id: prior.id, url: `https://sampbidx.example/bids/${prior.id}`, status: 'received', duplicate: true });
        }
        const parts = parseMultipart(raw, String(req.headers['content-type'] ?? ''));
        const main = parts.find((p) => p.name === (path === '/v1/rfqs' ? 'rfq' : 'email'));
        if (!main?.text) return void json(400, { error: { message: `Missing the "${path === '/v1/rfqs' ? 'rfq' : 'email'}" part` } });
        const body = JSON.parse(main.text) as Record<string, unknown>;
        const project = String((body.rfq as { projectName?: string } | undefined)?.projectName ?? '');
        if (project.includes('REFUSE')) return void json(422, { error: { message: 'Target audience is required for this market' } });
        const rec: SbxReceived = { id: `SBX-${randomBytes(3).toString('hex').toUpperCase()}`, path, idempotencyKey: idem, transferId: (req.headers['x-sampforce-transfer-id'] as string | undefined) ?? null, json: body, parts };
        received.push(rec);
        if (idem) byKey.set(idem, rec);
        return void json(201, { id: rec.id, url: `https://sampbidx.example/bids/${rec.id}`, status: 'received' });
      }
      json(404, { error: { message: 'Not found' } });
    });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    clients,
    deals,
    messages,
    calls,
    failNext: (n) => void ((failures = n), (failMatch = null)),
    forbidden,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

// Run on its own (Playwright): `tsx test/fixtures/sampbidx-fixture.ts`, port from SAMPBIDX_FIXTURE_PORT.
if (process.argv[1]?.endsWith('sampbidx-fixture.ts')) {
  void startSampbidxFixture(Number(process.env.SAMPBIDX_FIXTURE_PORT ?? 4970)).then((f) => console.warn(`SampBidx fixture on ${f.url}`));
}
