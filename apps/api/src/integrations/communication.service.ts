import { storeEmail } from './threading';
import { ConflictException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EmailMessage, IntegrationConnection, Meeting, TenantTx } from '@dealflow/database';
import { type EmailRow, type MailboxProviderKey, type MeetingRow, meetingPlatform, type SendEmailInput } from '@dealflow/types';
import { FollowUpCadenceService } from '../crm/follow-up-cadence.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { ActivitiesService } from '../crm/activities.service';
import { assertRefs, notFound } from '../crm/crm-helpers';
import { IntegrationsService, matchPeople } from './integrations.service';
import { ProviderError, ReauthRequiredError, SAMPFORCE_REF_HEADER } from './providers';
import { EmailTracker, type TrackRequest } from '../email-insights/email-tracker.service';
import { buildTrackedBody } from '../email-insights/tracked-body';

/** How Email Insights tracks a send (ADR 0115); `false` for emails that are not to a recipient (test sends). */
export type TrackOptions = Pick<TrackRequest, 'source' | 'templateId' | 'campaignId' | 'campaignName' | 'emailCampaignId' | 'sequence' | 'tracking'> | false;

export interface EmailQuery {
  contactId?: string;
  leadId?: string;
  limit: number;
}

@Injectable()
export class CommunicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly activities: ActivitiesService,
    private readonly audit: AuditService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly cadence: FollowUpCadenceService,
    private readonly tracker: EmailTracker,
  ) {}

  listEmails(auth: AuthContext, q: EmailQuery): Promise<EmailRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.emailMessage.findMany({
        where: { tenantId: auth.tenantId, ...(q.contactId ? { contactId: q.contactId } : {}), ...(q.leadId ? { leadId: q.leadId } : {}) },
        include: { connection: { select: { provider: true } } },
        orderBy: { sentAt: 'desc' },
        take: q.limit,
      });
      return rows.map(toEmailRow);
    });
  }

  getEmail(auth: AuthContext, id: string): Promise<EmailRow & { bodyText: string | null }> {
    return this.prisma.run(auth, async (tx) => {
      const row = await tx.emailMessage.findFirst({ where: { id, tenantId: auth.tenantId }, include: { connection: { select: { provider: true } } } });
      if (!row) throw notFound('Email');
      return { ...toEmailRow(row), bodyText: row.bodyText };
    });
  }

  listMeetings(auth: AuthContext, range: { from: Date; to: Date; contactId?: string }): Promise<MeetingRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.meeting.findMany({
        where: {
          tenantId: auth.tenantId,
          startsAt: { gte: range.from, lt: range.to },
          ...(range.contactId ? { contactIds: { has: range.contactId } } : {}),
        },
        include: { connection: { select: { provider: true } }, record: { select: { id: true } } },
        orderBy: { startsAt: 'asc' },
        take: 500,
      });
      return rows.map(toMeetingRow);
    });
  }

  /** The sender's connected Google or Microsoft 365 mailbox (most recently updated if several), or null. */
  mailboxFor(tx: TenantTx, tenantId: string, userId: string): Promise<IntegrationConnection | null> {
    // IMAP mailboxes were removed (ADR 0124); their old rows only keep logged emails linked.
    return tx.integrationConnection.findFirst({ where: { tenantId, userId, status: 'CONNECTED', provider: { in: ['GOOGLE', 'MICROSOFT'] } }, orderBy: { updatedAt: 'desc' } });
  }

  /** Emails SampForce sent from a mailbox in the last 24 hours, direct and sequence sends together. */
  sentInLastDay(tx: TenantTx, connectionId: string): Promise<number> {
    return tx.emailMessage.count({ where: { connectionId, direction: 'OUTBOUND', createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
  }

  /**
   * Sends one email from the caller's connected mailbox and logs it on the matching record. A daily
   * per-mailbox cap applies to everything SampForce sends, including sequences.
   */
  async send(auth: AuthContext, input: SendEmailInput, meta: RequestMeta, source: 'DIRECT' | 'AUTOMATION' = 'DIRECT'): Promise<EmailRow> {
    const conn = await this.prisma.run(auth, async (tx) => {
      await assertRefs(tx, auth.tenantId, { contactId: input.contactId, leadId: input.leadId });
      const c = await this.mailboxFor(tx, auth.tenantId, auth.userId);
      if (!c) throw new ConflictException({ code: 'NOT_CONNECTED', message: 'Connect your Google or Microsoft mailbox before sending email.' });
      if ((await this.sentInLastDay(tx, c.id)) >= this.env.EMAIL_DAILY_SEND_LIMIT) {
        throw new HttpException(
          { code: 'SEND_LIMIT_REACHED', message: `You have reached the limit of ${this.env.EMAIL_DAILY_SEND_LIMIT} emails per day from SampForce.` },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return c;
    });
    // A reply inside an inbox conversation stays in it when the conversation is in the sender's own mailbox.
    const thread = input.conversationId
      ? await this.prisma.run(auth, (tx) => tx.emailThread.findFirst({ where: { id: input.conversationId, tenantId: auth.tenantId }, select: { connectionId: true, threadKey: true, contactId: true, leadId: true } }))
      : null;
    if (input.conversationId && !thread) throw notFound('Conversation');
    const sameMailbox = thread?.connectionId === conn.id;
    const row = await this.deliver(
      auth,
      conn,
      { to: input.to, subject: input.subject, body: input.body },
      {
        contactId: input.contactId ?? (sameMailbox ? thread?.contactId : undefined),
        leadId: input.leadId ?? (sameMailbox && !thread?.contactId ? thread?.leadId : undefined),
        threadKey: sameMailbox ? thread!.threadKey : undefined,
      },
      meta,
      undefined,
      { source, templateId: input.templateId, campaignId: input.campaignId },
    );
    return toEmailRow(row);
  }

  /**
   * Sends through one connection and records the message, the audit entry and an activity. Callers check
   * limits first. Provider failures surface as ConflictException with REAUTH_REQUIRED or PROVIDER_ERROR.
   */
  async deliver(
    auth: AuthContext,
    conn: IntegrationConnection,
    mail: { to: string; subject: string; body: string; html?: string; headers?: Record<string, string> },
    links: { contactId?: string | null; leadId?: string | null; threadKey?: string },
    meta: RequestMeta,
    audit: { action: string; metadata?: Record<string, unknown> } = { action: 'email.sent' },
    track: TrackOptions = { source: 'DIRECT' },
  ): Promise<WithProvider<EmailMessage>> {
    // Email Insights (ADR 0115): one tracked email per recipient, created before sending so a failure is recorded too.
    const tracked = track
      ? await this.tracker.prepare(auth.tenantId, {
          ...track, senderId: auth.userId, connectionId: conn.id, senderAddress: conn.accountEmail, recipients: [{ address: mail.to }], subject: mail.subject,
          contactId: links.contactId, leadId: links.leadId,
        })
      : null;
    // The do-not-email list (hard bounce, spam complaint, unsubscribe, added by hand): recorded, never sent.
    if (tracked?.suppressed.includes(mail.to.trim().toLowerCase())) {
      throw new ConflictException({ code: 'SUPPRESSED', message: 'This address is on the do-not-email list.' });
    }
    if (tracked && !mail.html && tracked.source !== 'SEQUENCE') {
      const built = buildTrackedBody(mail.body, { trackOpens: tracked.trackOpens, trackClicks: tracked.trackClicks, openUrl: this.tracker.openUrl(tracked.token), clickUrl: (u) => this.tracker.clickUrl(tracked.token, u) });
      if (built.html) mail = { ...mail, html: built.html };
    }
    // Outlook's send gives no message id: the reference header lets the Sent Items sync recognise this email later
    // instead of storing it a second time (2026-12-09).
    const ref = randomUUID();
    mail = { ...mail, headers: { ...mail.headers, [SAMPFORCE_REF_HEADER]: ref } };
    let result: { providerMessageId: string | null; threadId: string | null; response?: string | null };
    try {
      const providerThread = links.threadKey && !links.threadKey.startsWith('msg:') ? links.threadKey : undefined;
      if (conn.provider === 'IMAP') throw new ReauthRequiredError('The account is disconnected');
      const token = await this.prisma.run(auth, (tx) => this.integrations.accessToken(tx, conn));
      result = await this.integrations.adapters[conn.provider].sendMail(token, { from: conn.accountEmail, ...mail, ...(providerThread ? { threadId: providerThread } : {}) });
    } catch (err) {
      // A sequence retries a failed step itself and records the final failure on the run.
      if (tracked?.source === 'SEQUENCE') await this.tracker.discard(tracked);
      else await this.tracker.failed(tracked, err instanceof Error ? err.message : String(err));
      if (err instanceof ReauthRequiredError) throw new ConflictException({ code: 'REAUTH_REQUIRED', message: 'Your mailbox sign-in expired. Reconnect it in Integrations.' });
      if (err instanceof ProviderError) throw new ConflictException({ code: 'PROVIDER_ERROR', message: err.message });
      throw err;
    }

    const row = await this.prisma.run(auth, async (tx) => {
      let contactId = links.contactId ?? undefined;
      let leadId = links.leadId ?? undefined;
      if (!contactId && !leadId) {
        const hit = (await matchPeople(tx, auth.tenantId, [mail.to])).get(mail.to);
        contactId = hit?.contactId;
        leadId = hit?.contactId ? undefined : hit?.leadId;
      }
      const email = (await storeEmail(
        tx,
        {
          tenantId: auth.tenantId,
          connectionId: conn.id,
          providerMessageId: result.providerMessageId ?? `dealflow:${ref}`,
          // Replies from an inbox conversation are stored in it even when the provider (Graph) cannot thread them.
          threadId: links.threadKey ?? result.threadId,
          direction: 'OUTBOUND',
          fromAddress: conn.accountEmail,
          toAddresses: [mail.to],
          ccAddresses: [],
          subject: mail.subject,
          snippet: mail.body.slice(0, 200),
          bodyText: mail.body,
          sentAt: new Date(),
          contactId: contactId ?? null,
          leadId: leadId ?? null,
        },
        { connection: { select: { provider: true } } },
      ))!;
      // The first email to an employee starts their follow-up cadence (ADR 0083).
      await this.cadence.emailStored(tx, auth, email, 'SENT');
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: audit.action, entityType: 'email', entityId: email.id,
        metadata: { provider: conn.provider, contactId, leadId, ...audit.metadata }, meta,
      });
      // Automation Studio trigger "Email is sent to them", for one-off and sequence emails alike.
      if (contactId || leadId) {
        await this.audit.publish(tx, {
          tenantId: auth.tenantId,
          type: 'email.sent',
          entityType: contactId ? 'contact' : 'lead',
          entityId: (contactId ?? leadId)!,
          actorUserId: auth.userId,
          payload: { emailId: email.id, to: mail.to, subject: mail.subject.slice(0, 200), source: audit.action === 'sequence.email_sent' ? 'sequence' : 'direct', confirmed: true, ...audit.metadata },
        });
      }
      return email;
    });
    await this.tracker.sent(tracked, {
      evidence: 'api_accepted',
      providerMessageId: result.providerMessageId,
      threadKey: links.threadKey ?? result.threadId,
      emailMessageId: row.id,
      response: result.response ?? null,
    });

    if (row.contactId || row.leadId) {
      await this.activities.create(
        auth,
        { type: 'EMAIL', subject: mail.subject.slice(0, 200), body: mail.body.slice(0, 10_000), contactId: row.contactId ?? undefined, leadId: row.leadId ?? undefined },
        meta,
      );
    }
    return row;
  }
}

export type WithProvider<T> = T & { connection: { provider: MailboxProviderKey } };

export function toEmailRow(r: WithProvider<EmailMessage>): EmailRow {
  return {
    id: r.id,
    direction: r.direction,
    from: r.fromAddress,
    to: r.toAddresses,
    subject: r.subject,
    snippet: r.snippet,
    sentAt: r.sentAt.toISOString(),
    contactId: r.contactId,
    leadId: r.leadId,
    aiIntent: r.aiIntent,
    conversationId: r.conversationId,
    provider: r.connection.provider,
  };
}

export function toMeetingRow(r: WithProvider<Meeting> & { record?: { id: string } | null }): MeetingRow {
  return {
    id: r.id,
    title: r.title,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    location: r.location,
    attendees: r.attendees,
    canceled: r.canceled,
    contactIds: r.contactIds,
    provider: r.connection.provider,
    joinUrl: r.joinUrl,
    platform: meetingPlatform(r.joinUrl),
    recordId: r.record?.id ?? null,
  };
}

