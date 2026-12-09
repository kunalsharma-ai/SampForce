import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createPrismaClient, Prisma, PrismaClient } from '@dealflow/database';
import { PASSWORD_CONFIRMATION_HEADER, type PlanCode } from '@dealflow/types';
import { createApp } from '../src/bootstrap';

export const ORIGIN = 'http://localhost:3000';

/** When this test file started: helpers load once per file, since vitest isolates each file's modules. */
const FILE_STARTED_AT = new Date();

export async function startApp(): Promise<INestApplication> {
  // Test files share one database and run one after another, and the worker reads every workspace's queues. Work
  // that earlier files left queued is set aside first, so this file's worker only does this file's work:
  // - company auto-fill runs for made-up websites: app.close() would wait out each look-up (up to about 30 seconds);
  // - domain events never relayed: worker.drain() would relay hundreds of them, 100 a tick, for up to 10 ticks.
  const db = ownerClient();
  const leftover = { lt: FILE_STARTED_AT };
  await db.companyEnrichment.updateMany({ where: { status: 'PENDING', createdAt: leftover }, data: { status: 'FAILED', error: 'Closed by the test set-up: queued by an earlier test file.' } });
  await db.domainEvent.updateMany({ where: { processedAt: null, createdAt: leftover }, data: { processedAt: new Date(), lastError: 'Set aside by the test set-up: queued by an earlier test file.' } });
  await db.$disconnect();
  const app = await createApp();
  await app.init();
  return app;
}

/** Owner connection without the workspace guard, for arranging and inspecting test state. */
export function ownerClient(): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
}

/** The guarded client, exactly what the API uses (workspace rules in packages/database/src/scope.ts). */
export function appClient(): PrismaClient {
  return createPrismaClient(process.env.DATABASE_URL!) as unknown as PrismaClient;
}

export interface TestUser {
  agent: ReturnType<typeof request.agent>;
  email: string;
  password: string;
  tenantId: string;
}

/**
 * Signs up a new workspace. Sign-up starts on Free; most suites test a feature rather than plan packaging, so the
 * workspace is then moved to `plan` (Enterprise Plus by default, which includes every feature, ADR 0057). Suites
 * that test Free's limits pass `{ plan: 'free' }`.
 */
export async function registerUser(app: INestApplication, org = 'Org', opts: { plan?: PlanCode } = {}): Promise<TestUser> {
  const email = `u-${randomUUID().slice(0, 8)}@example.com`;
  const password = 'correcthorse1';
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/api/v1/auth/register')
    .set('origin', ORIGIN)
    .send({ name: `User ${org}`, email, password, organizationName: org })
    .expect(201);
  const tenantId = res.body.tenantId as string;
  const plan = opts.plan ?? 'enterprise_plus';
  if (plan !== 'free') await setPlan(tenantId, plan);
  return { agent, email, password, tenantId };
}

/** Moves a workspace to a plan (active, 10 seats), as a paid subscription or an operator would. */
export async function setPlan(tenantId: string, planCode: PlanCode, seats = 10): Promise<void> {
  await asTenant(tenantId, (tx) => tx.subscription.update({ where: { tenantId }, data: { planCode, seats, status: 'ACTIVE' } }));
}

/**
 * The Console gives integrations to a company (ADR 0142): only SampBidx, SampConnect, its calendar and Email (SMTP)
 * are offered without it. Same row the Console's "Give to companies" writes.
 */
export async function giveIntegrations(tenantId: string, ...keys: string[]): Promise<void> {
  await asTenant(tenantId, async (tx) => {
    for (const key of keys) await tx.tenantIntegrationAccess.upsert({ where: { tenantId_key: { tenantId, key } }, create: { tenantId, key, mode: 'allow', updatedBy: 'test' }, update: { mode: 'allow' } });
  });
}

/** Thin wrapper that adds the Origin header (CSRF guard) to every unsafe request. */
export function api(user: TestUser) {
  const a = user.agent;
  return {
    get: (url: string) => a.get(`/api/v1${url}`),
    post: (url: string, body?: object) => a.post(`/api/v1${url}`).set('origin', ORIGIN).send(body ?? {}),
    patch: (url: string, body: object) => a.patch(`/api/v1${url}`).set('origin', ORIGIN).send(body),
    put: (url: string, body: object) => a.put(`/api/v1${url}`).set('origin', ORIGIN).send(body),
    /** Deletes the way the app does: with a fresh password confirmation when the user's password is known. */
    del: (url: string, body?: object) => confirmed(user, () => { const r = a.delete(`/api/v1${url}`).set('origin', ORIGIN); return body ? r.send(body) : r; }),
    /** A POST that deletes (a bulk delete), with a fresh password confirmation like a delete. */
    postConfirmed: (url: string, body?: object) => confirmed(user, () => a.post(`/api/v1${url}`).set('origin', ORIGIN).send(body ?? {})),
    /** A delete sent without a password confirmation, to test the refusal. */
    delUnconfirmed: (url: string) => a.delete(`/api/v1${url}`).set('origin', ORIGIN),
  };
}

/** A one-time password-confirmation pass for this user's session (POST /auth/confirm-password). */
export async function confirmationFor(user: Pick<TestUser, 'agent' | 'password'>): Promise<string> {
  const res = await user.agent.post('/api/v1/auth/confirm-password').set('origin', ORIGIN).send({ password: user.password });
  if (res.status !== 200) throw new Error(`password confirmation failed: ${res.status} ${JSON.stringify(res.body)}`);
  return (res.body as { token: string }).token;
}

type Step = [method: string, args: unknown[]];

/** A request built when awaited (see `confirmed`), with the supertest calls the suites chain on a delete. */
export interface ConfirmedRequest extends PromiseLike<request.Response> {
  expect(status: number | ((res: request.Response) => unknown), body?: unknown): ConfirmedRequest;
  set(field: string, value: string): ConfirmedRequest;
  send(data?: unknown): ConfirmedRequest;
  query(q: Record<string, unknown> | string): ConfirmedRequest;
}

/**
 * Builds the request only when it is awaited, after fetching a password-confirmation pass, so tests keep writing
 * `api(user).del(url).expect(204)`. Chained calls (expect, set, send, query) are replayed on the real request.
 */
function confirmed(user: TestUser, build: () => request.Test) {
  const steps: Step[] = [];
  // Wrapped in an object: a supertest request is itself thenable, and awaiting it would send it.
  const run = async (): Promise<{ req: request.Test }> => {
    // The pass first: a supertest request is bound to the server when it is built.
    const pass = user.password ? await confirmationFor(user) : null;
    let req = build();
    if (pass) req = req.set(PASSWORD_CONFIRMATION_HEADER, pass);
    for (const [m, args] of steps) req = (req as unknown as Record<string, (...a: unknown[]) => request.Test>)[m]!(...args);
    return { req };
  };
  const chain: ConfirmedRequest = {
    expect: (...args: unknown[]) => (steps.push(['expect', args]), chain),
    set: (...args: unknown[]) => (steps.push(['set', args]), chain),
    send: (...args: unknown[]) => (steps.push(['send', args]), chain),
    query: (...args: unknown[]) => (steps.push(['query', args]), chain),
    then: <R1 = request.Response, R2 = never>(ok?: (r: request.Response) => R1 | PromiseLike<R1>, bad?: (e: unknown) => R2 | PromiseLike<R2>): Promise<R1 | R2> =>
      run().then(({ req }) => req.then(ok, bad)),
  };
  return chain;
}

/** Invites a new person into the owner's workspace with `roleKey` and signs them in there. */
export async function inviteMember(app: INestApplication, owner: TestUser, roleKey: string): Promise<TestUser & { userId: string }> {
  const email = `m-${randomUUID().slice(0, 8)}@example.com`;
  const password = 'a-long-password-1';
  const token = await legacyInvitation(owner, email, roleKey);
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/invitations/accept').set('origin', ORIGIN).send({ token, name: `Member ${roleKey}`, password }).expect(200);
  const me = (await agent.get('/api/v1/auth/me').expect(200)).body as { user: { id: string } };
  return { agent, email, password, tenantId: owner.tenantId, userId: me.user.id };
}

/**
 * An empty Manager Workspace to invite people into (ADR 0112: nobody is invited into the Super Workspace any more).
 * `actions` narrows what it may do, for suites that check a refused action.
 */
export async function teamWorkspace(owner: TestUser, opts: { name?: string; actions?: Record<string, string[]> } = {}): Promise<string> {
  const body = { level: 'MANAGER', name: opts.name ?? `Team ${randomUUID().slice(0, 6)}`, ...(opts.actions ? { actions: opts.actions } : {}) };
  return ((await api(owner).post('/workspaces', body).expect(201)).body as { id: string }).id;
}

/**
 * An invitation into the Super Workspace, written straight to the database as companies had them before ADR 0112 made
 * the Super Workspace one person's. The API no longer creates these (it refuses with SUPER_WORKSPACE_ONE_PERSON), but
 * existing ones still join, and most suites need a second person at Super level with a given role. Returns the token.
 */
export async function legacyInvitation(owner: TestUser, email: string, roleKey: string): Promise<string> {
  const { randomBytes, createHash } = await import('node:crypto');
  const me = (await owner.agent.get('/api/v1/auth/me').expect(200)).body as { user: { id: string } };
  const token = randomBytes(32).toString('base64url');
  await asTenant(owner.tenantId, async (tx) => {
    const role = await tx.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: owner.tenantId, key: roleKey } } });
    await tx.invitation.create({
      data: { tenantId: owner.tenantId, email: email.toLowerCase(), roleId: role.id, tokenHash: createHash('sha256').update(token).digest('hex'), invitedById: me.user.id, workspaceNodeId: null, expiresAt: new Date(Date.now() + 7 * 86_400_000) },
    });
  });
  return token;
}

/** Runs `fn` through the guarded client inside one workspace's context (for arranging test state). */
export async function asTenant<T>(tenantId: string, fn: (tx: import('@dealflow/database').TenantTx) => Promise<T>): Promise<T> {
  const { withDbContext } = await import('@dealflow/database');
  const db = appClient();
  try {
    return await withDbContext(db, { tenantId }, fn);
  } finally {
    await db.$disconnect();
  }
}

/** Counts documents in a collection (by its MongoDB name) through the guarded transaction client. */
export function countCollection(tx: import('@dealflow/database').TenantTx, collection: string, where: Record<string, unknown> = {}): Promise<number> {
  const model = Prisma.dmmf.datamodel.models.find((m) => (m.dbName ?? m.name) === collection);
  if (!model) throw new Error(`No model for collection ${collection}`);
  const delegate = (tx as unknown as Record<string, { count(args: object): Promise<number> }>)[model.name.charAt(0).toLowerCase() + model.name.slice(1)]!;
  return delegate.count({ where });
}

/**
 * Creates a Manager or Executive Workspace (ADR 0071) under `creator`'s workspace with a new person, and signs that
 * person in. People without a workspace work at Super level, so tests of a lower level go through here.
 */
export async function workspacePerson(app: INestApplication, creator: TestUser, level: 'MANAGER' | 'EXECUTIVE', name: string): Promise<TestUser & { userId: string; workspaceId: string }> {
  const ws = (await api(creator).post('/workspaces', { level, name, person: { inviteEmail: `${level.toLowerCase()}.${randomUUID().slice(0, 8)}@client.test` } }).expect(201)).body as { id: string; inviteUrl: string };
  const token = ws.inviteUrl.split('/invite/')[1]!;
  const agent = request.agent(app.getHttpServer());
  const password = 'a-long-password-1';
  await agent.post('/api/v1/auth/invitations/accept').set('origin', ORIGIN).send({ token, name, password }).expect(200);
  const me = (await agent.get('/api/v1/auth/me').expect(200)).body as { user: { id: string; email: string }; tenant: { id: string } };
  return { agent, email: me.user.email, password, tenantId: me.tenant.id, userId: me.user.id, workspaceId: ws.id };
}

/**
 * Turns off "Manager and Executive Workspaces can delete" (ADR 0098, on by default), so Delete is granted workspace by
 * workspace in the Permission Center as in workspace redesign W2. For suites that test that per-workspace grant.
 */
export async function perWorkspaceDelete(owner: TestUser): Promise<void> {
  const settings = (await api(owner).get('/team-approvals/overview').expect(200)).body.settings;
  await api(owner).put('/team-approvals/settings', { ...settings, lowerLevelsDelete: false }).expect(200);
}
