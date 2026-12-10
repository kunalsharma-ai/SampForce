/**
 * Test data for the browser end-to-end suite (apps/web/e2e/helpers.ts), written as the app would write it: through
 * the guarded client, inside the workspace's own context. Refuses to run in production.
 *
 *   DATABASE_URL=... node -r @swc-node/register scripts/e2e-fixture.ts '<json>'
 *
 * where <json> is one of
 *   { "action": "setPlan", "tenantId": "...", "planCode": "pro" }
 *   { "action": "inboundEmail", "tenantId": "...", "userId": "...", "from": "...", "subject": "...", "body": "...", "contactId"?: "..." }
 *   { "action": "meeting", "tenantId": "...", "userId": "...", "title": "...", "hoursFromNow": 2, "contactId": "...", "attendee": "...", "joinUrl"?: "..." }
 *   { "action": "featureOverride", "tenantId": "...", "feature": "sampbidx_chat", "enabled": true }
 *   { "action": "featureOverrides", "tenantId": "...", "features": { "leads_section": true, "accounts_section": true } }
 *   { "action": "giveIntegrations", "tenantId": "...", "keys": ["website_enquiries"] }
 *   { "action": "workspaceRules", "tenantId": "...", "override": { "managerHiddenSections": ["quotes"] } | null }
 *   { "action": "usageLimits", "tenantId": "...", "override": { "company_autofill": { "day": 1 } } | null, "used"?: { "company_autofill": 1 } }
 *     the Console's usage limits for the client (ADR 0140), and optionally what was used today already.
 *   { "action": "usagePlans", "tenantId": "...", "plans": [{ "code": "custom_e2e_x", "name": "...", "usage": {...} }], "current": "custom_e2e_x" }
 *     Console-made plans with usage limits (every feature of Enterprise Plus), and moves the client onto one of them.
 *   { "action": "trackedEmails", "tenantId": "...", "userId": "...", "subject": "...", "emails": [{ "to": "...", "opened"?: true, "clicked"?: "https://...", "replied"?: true, "bounce"?: { "code": "5.1.1", "reason": "..." } }] }
 *     one-off emails as Email Insights (ADR 0115) records them once Gmail accepted them, with what happened next. The
 *     real tracking path (pixel, link, reply and bounce from the synced mailbox) is tested in the API suite.
 *   { "action": "outlookSent", "tenantId": "...", "userId": "...", "contactId": "...", "to": "...", "subject": "...", "minutesAgo": 5 }
 *     an email the person sent by hand from Outlook, as the Sent Items sync stores it and marks the contact's first
 *     email "Sent via Outlook". The real Graph path is tested in the API suite (outlook-sent-sync.e2e.test.ts).
 *   { "action": "legacyInvite", "tenantId": "...", "invitedById": "...", "email": "...", "roleKey": "member" }
 *     prints {"token":"..."}: an invitation into the Super Workspace as companies had before ADR 0112 made it one
 *     person's. The app no longer creates these, but existing ones still join; suites that need a second person at
 *     Super level (a viewer, an admin) arrange one this way.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createPrismaClient, type TenantTx, withDbContext } from '@dealflow/database';
import { emailInsightStatus, type TrackedDeliveryState, usagePeriodKey } from '@dealflow/types';
import { storeEmail } from '../src/integrations/threading';

type Fixture =
  | { action: 'setPlan'; tenantId: string; planCode: string }
  | { action: 'inboundEmail'; tenantId: string; userId: string; from: string; subject: string; body: string; contactId?: string }
  | { action: 'meeting'; tenantId: string; userId: string; title: string; hoursFromNow: number; contactId: string; attendee: string; joinUrl?: string }
  | { action: 'mobileApproved'; tenantId: string }
  | { action: 'featureOverride'; tenantId: string; feature: string; enabled: boolean }
  | { action: 'featureOverrides'; tenantId: string; features: Record<string, boolean> }
  | { action: 'giveIntegrations'; tenantId: string; keys: string[] }
  | { action: 'backdateWorkSession'; tenantId: string; userId: string; hours: number; breakMinutes: number }
  | { action: 'workspaceRules'; tenantId: string; override: Record<string, unknown> | null }
  | { action: 'outlookSent'; tenantId: string; userId: string; contactId: string; to: string; subject: string; minutesAgo: number }
  | { action: 'usageLimits'; tenantId: string; override: Record<string, unknown> | null; used?: Record<string, number> }
  | { action: 'usagePlans'; tenantId: string; plans: { code: string; name: string; usage: Record<string, unknown> }[]; current: string }
  | { action: 'legacyInvite'; tenantId: string; invitedById: string; email: string; roleKey: string }
  | { action: 'trackedEmails'; tenantId: string; userId: string; subject: string; emails: { to: string; opened?: boolean; clicked?: string; replied?: boolean; bounce?: { code: string; reason: string } }[] };

const MAILBOX = 'me@seller.test';

/** The test mailbox connection (Google), created on first use. */
async function mailbox(tx: TenantTx, tenantId: string, userId: string): Promise<string> {
  const c = await tx.integrationConnection.upsert({
    where: { tenantId_userId_provider: { tenantId, userId, provider: 'GOOGLE' } },
    create: { tenantId, userId, provider: 'GOOGLE', accountEmail: MAILBOX, scopes: [], credentialsEncrypted: 'v1.x.y.z' },
    update: {},
    select: { id: true },
  });
  return c.id;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to write test fixtures in production.');
  const f = JSON.parse(process.argv[2] ?? '{}') as Fixture;
  const prisma = createPrismaClient();
  try {
    if (f.action === 'setPlan') {
      await withDbContext(prisma, { tenantId: f.tenantId }, (tx) =>
        tx.subscription.updateMany({ where: { tenantId: f.tenantId }, data: { planCode: f.planCode.replace(/[^a-z0-9_]/g, ''), seats: 10, status: 'ACTIVE' } }),
      );
    } else if (f.action === 'inboundEmail') {
      await withDbContext(prisma, { tenantId: f.tenantId, userId: f.userId }, async (tx) => {
        const connectionId = await mailbox(tx, f.tenantId, f.userId);
        await storeEmail(tx, {
          tenantId: f.tenantId, connectionId, providerMessageId: randomUUID(), direction: 'INBOUND', fromAddress: f.from, toAddresses: [MAILBOX], ccAddresses: [],
          subject: f.subject, snippet: f.body.slice(0, 80), bodyText: f.body, sentAt: new Date(), contactId: f.contactId ?? null,
        });
      });
    } else if (f.action === 'outlookSent') {
      await withDbContext(prisma, { tenantId: f.tenantId, userId: f.userId }, async (tx) => {
        const c = await tx.integrationConnection.upsert({
          where: { tenantId_userId_provider: { tenantId: f.tenantId, userId: f.userId, provider: 'MICROSOFT' } },
          create: { tenantId: f.tenantId, userId: f.userId, provider: 'MICROSOFT', accountEmail: MAILBOX, scopes: [], credentialsEncrypted: 'v1.x.y.z' },
          update: {},
          select: { id: true },
        });
        const at = new Date(Date.now() - f.minutesAgo * 60_000);
        await storeEmail(tx, {
          tenantId: f.tenantId, connectionId: c.id, providerMessageId: randomUUID(), direction: 'OUTBOUND', fromAddress: MAILBOX, toAddresses: [f.to], ccAddresses: [],
          subject: f.subject, snippet: null, bodyText: null, sentAt: at, contactId: f.contactId,
        });
        await tx.contact.update({ where: { id: f.contactId }, data: { initialEmailAt: at, initialEmailSource: 'OUTLOOK', cadenceMovesAt: new Date(at.getTime() + 7 * 86_400_000) } });
      });
    } else if (f.action === 'meeting') {
      await withDbContext(prisma, { tenantId: f.tenantId, userId: f.userId }, async (tx) => {
        const connectionId = await mailbox(tx, f.tenantId, f.userId);
        const startsAt = new Date(Date.now() + f.hoursFromNow * 3_600_000);
        await tx.meeting.create({
          data: {
            tenantId: f.tenantId, connectionId, providerEventId: randomUUID(), title: f.title, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000),
            attendees: [f.attendee, MAILBOX], contactIds: [f.contactId], joinUrl: f.joinUrl ?? null,
          },
        });
      });
    } else if (f.action === 'mobileApproved') {
      // As if the Console approved mobile access and the Super Workspace switched it on (tested through the screens
      // in mobile-access.spec.ts), so app tests start from a working organisation.
      await withDbContext(prisma, { tenantId: f.tenantId }, (tx) =>
        tx.mobileAccess.upsert({
          where: { tenantId: f.tenantId },
          create: { tenantId: f.tenantId, status: 'APPROVED', decisionStatus: 'APPROVED', decidedAt: new Date(), activatedAt: new Date(), activatedById: null },
          update: { status: 'APPROVED', decisionStatus: 'APPROVED', decidedAt: new Date(), activatedAt: new Date() },
        }),
      );
    } else if (f.action === 'featureOverride') {
      // As if the Console Admin granted (or withheld) one feature for this organisation on its client page.
      await withDbContext(prisma, { tenantId: f.tenantId }, (tx) =>
        tx.tenantFeatureOverride.upsert({
          where: { tenantId_feature: { tenantId: f.tenantId, feature: f.feature } },
          create: { tenantId: f.tenantId, feature: f.feature, enabled: f.enabled, reason: 'e2e', updatedBy: 'e2e' },
          update: { enabled: f.enabled },
        }),
      );
    } else if (f.action === 'backdateWorkSession') {
      // As if the person checked in `hours` ago and took one planned break, so a working day can be finished in a test.
      await withDbContext(prisma, { tenantId: f.tenantId, userId: f.userId }, async (tx) => {
        const s = await tx.workSession.findFirstOrThrow({ where: { tenantId: f.tenantId, userId: f.userId, checkedOutAt: null } });
        const start = new Date(Date.now() - f.hours * 3_600_000);
        const breakStart = new Date(start.getTime() + 3_600_000);
        await tx.workSession.update({
          where: { id: s.id },
          data: { checkedInAt: start, breaks: f.breakMinutes ? [{ start: breakStart.toISOString(), end: new Date(breakStart.getTime() + f.breakMinutes * 60_000).toISOString() }] : [] },
        });
      });
    } else if (f.action === 'giveIntegrations') {
      // The Console's "Give to companies" (ADR 0142): only a few integrations are offered without it.
      await withDbContext(prisma, { tenantId: f.tenantId }, async (tx) => {
        for (const key of f.keys) {
          await tx.tenantIntegrationAccess.upsert({ where: { tenantId_key: { tenantId: f.tenantId, key } }, create: { tenantId: f.tenantId, key, mode: 'allow', updatedBy: 'e2e' }, update: { mode: 'allow' } });
        }
      });
    } else if (f.action === 'featureOverrides') {
      // Several features at once, in one transaction (signUp switches on the Leads and Accounts pages this way).
      await withDbContext(prisma, { tenantId: f.tenantId }, async (tx) => {
        for (const [feature, enabled] of Object.entries(f.features)) {
          await tx.tenantFeatureOverride.upsert({
            where: { tenantId_feature: { tenantId: f.tenantId, feature } },
            create: { tenantId: f.tenantId, feature, enabled, reason: 'e2e', updatedBy: 'e2e' },
            update: { enabled },
          });
        }
      });
    } else if (f.action === 'workspaceRules') {
      // The Console's client override of the workspace rules (W3, R8), as the Console would save it.
      await withDbContext(prisma, { tenantId: f.tenantId }, (tx) =>
        tx.subscription.updateMany({ where: { tenantId: f.tenantId }, data: { workspaceRules: (f.override ?? null) as never } }),
      );
    } else if (f.action === 'usageLimits') {
      // The Console's usage limits for the client (ADR 0140) and, for the test, today's use so far.
      await withDbContext(prisma, { tenantId: f.tenantId }, async (tx) => {
        await tx.subscription.updateMany({ where: { tenantId: f.tenantId }, data: { usageLimits: (f.override ?? null) as never } });
        const tenant = await tx.tenant.findFirstOrThrow({ where: { id: f.tenantId }, select: { defaultTimezone: true } });
        for (const [meter, count] of Object.entries(f.used ?? {})) {
          const period = usagePeriodKey('day', new Date(), tenant.defaultTimezone || 'UTC');
          await tx.usageCounter.upsert({ where: { tenantId_scope_meter_period: { tenantId: f.tenantId, scope: 'org', meter, period } }, create: { tenantId: f.tenantId, scope: 'org', meter, period, count }, update: { count } });
        }
      });
    } else if (f.action === 'usagePlans') {
      const { PLAN_ENTITLEMENTS, FEATURE_CATALOG_VERSION } = await import('@dealflow/types');
      for (const p of f.plans) {
        const entitlements = { ...PLAN_ENTITLEMENTS.enterprise_plus, usage: p.usage, catalogVersion: FEATURE_CATALOG_VERSION } as never;
        const terms = { description: null, priceCents: null, currency: 'USD', billingFrequency: 'MONTH', supportLevel: 'STANDARD', durationMonths: 12, autoRenew: true, upgradeTo: [], available: true } as never;
        await prisma.plan.upsert({ where: { code: p.code }, create: { code: p.code, name: p.name, custom: true, isPublic: false, entitlements, terms }, update: { name: p.name, entitlements, terms } });
      }
      await withDbContext(prisma, { tenantId: f.tenantId }, (tx) => tx.subscription.updateMany({ where: { tenantId: f.tenantId }, data: { planCode: f.current, status: 'ACTIVE' } }));
    } else if (f.action === 'legacyInvite') {
      const token = randomBytes(32).toString('base64url');
      await withDbContext(prisma, { tenantId: f.tenantId }, async (tx) => {
        const role = await tx.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: f.tenantId, key: f.roleKey } } });
        await tx.invitation.create({
          data: { tenantId: f.tenantId, email: f.email.toLowerCase(), roleId: role.id, tokenHash: createHash('sha256').update(token).digest('hex'), invitedById: f.invitedById, workspaceNodeId: null, expiresAt: new Date(Date.now() + 7 * 86_400_000) },
        });
      });
      process.stdout.write(JSON.stringify({ token }));
    } else if (f.action === 'trackedEmails') {
      await withDbContext(prisma, { tenantId: f.tenantId, userId: f.userId }, async (tx) => {
        const connectionId = await mailbox(tx, f.tenantId, f.userId);
        const sentAt = new Date(Date.now() - 3_600_000);
        const later = (minutes: number) => new Date(sentAt.getTime() + minutes * 60_000);
        for (const e of f.emails) {
          const to = e.to.toLowerCase();
          const domain = to.split('@')[1]!;
          const contact = await tx.contact.findFirst({ where: { tenantId: f.tenantId, email: to }, select: { id: true, firstName: true, lastName: true, jobTitle: true, companyId: true, company: { select: { name: true } } } });
          const engaged = !!(e.opened || e.clicked || e.replied);
          const delivery: TrackedDeliveryState = e.bounce ? 'HARD_BOUNCED' : engaged ? 'DELIVERED' : 'SENT';
          const state = { delivery, trackOpens: true, openCount: e.opened ? 1 : 0, clickCount: e.clicked ? 1 : 0, repliedAt: e.replied ? later(30) : null, unsubscribedAt: null, complainedAt: null };
          const events: { type: string; at: Date; certainty: string; source: string; reason?: string; detail?: string; url?: string }[] = [
            { type: 'sent', at: sentAt, certainty: 'verified', source: 'system' },
            { type: 'accepted', at: sentAt, certainty: 'verified', source: 'api' },
          ];
          if (e.opened) events.push({ type: 'opened', at: later(5), certainty: 'likely', source: 'pixel', reason: 'browser' });
          if (e.clicked) events.push({ type: 'clicked', at: later(6), certainty: 'likely', source: 'link', reason: 'browser', url: e.clicked });
          if (e.replied) events.push({ type: 'replied', at: later(30), certainty: 'verified', source: 'mailbox', detail: `Re: ${f.subject}` });
          if (e.bounce) events.push({ type: 'hard_bounce', at: later(1), certainty: 'verified', source: 'mailbox', reason: e.bounce.code, detail: `${e.bounce.code} ${e.bounce.reason}` });
          const row = await tx.trackedEmail.create({
            data: {
              tenantId: f.tenantId, senderId: f.userId, connectionId, senderAddress: MAILBOX, source: 'DIRECT', groupId: randomUUID(), toAddress: to, toDomain: domain,
              toName: contact ? `${contact.firstName} ${contact.lastName ?? ''}`.trim() : null, designation: contact?.jobTitle ?? null, contactId: contact?.id ?? null,
              companyId: contact?.companyId ?? null, companyKey: contact?.companyId ?? `domain:${domain}`, companyName: contact?.company?.name ?? domain, subject: f.subject,
              providerMessageId: randomUUID(), threadKey: randomUUID(), trackOpens: true, trackClicks: true, status: emailInsightStatus(state), delivery,
              deliveryEvidence: e.bounce ? null : engaged ? 'recipient_activity' : 'api_accepted', queuedAt: sentAt, sentAt, deliveredAt: engaged ? later(5) : null,
              bouncedAt: e.bounce ? later(1) : null, bounceCode: e.bounce?.code ?? null, bounceReason: e.bounce?.reason ?? null,
              openCount: state.openCount, firstOpenedAt: e.opened ? later(5) : null, lastOpenedAt: e.opened ? later(5) : null,
              clickCount: state.clickCount, firstClickedAt: e.clicked ? later(6) : null, lastClickedAt: e.clicked ? later(6) : null,
              repliedAt: state.repliedAt, replyCount: e.replied ? 1 : 0,
              events: { create: events.map((ev) => ({ tenantId: f.tenantId, type: ev.type, at: ev.at, certainty: ev.certainty, source: ev.source, reason: ev.reason ?? null, detail: ev.detail ?? null, url: ev.url ?? null })) },
            },
          });
          // As the tracker does: a hard bounce puts the address on the do-not-email list.
          if (e.bounce && !(await tx.emailSuppression.findFirst({ where: { tenantId: f.tenantId, email: to } }))) {
            await tx.emailSuppression.create({ data: { tenantId: f.tenantId, email: to, reason: 'BOUNCED', emailId: row.id, note: `${e.bounce.code} ${e.bounce.reason}`.slice(0, 300) } });
          }
        }
      });
    } else {
      throw new Error(`Unknown fixture ${(f as { action?: string }).action}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
