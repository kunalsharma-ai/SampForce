import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MeetingEmail, TenantTx } from '@dealflow/database';
import {
  type CommProvider,
  type MomEmailAccountOption,
  type MomEmailDefaults,
  momEmailMessage,
  type MomEmailRow,
  type momEmailSchema,
  type MomEmailStatus,
  momEmailSubject,
  type MyEmailAccount,
  z,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { CommSettingsService } from '../communication-settings/comm-settings.service';
import { CommStore } from '../communication-settings/comm-store';
import { explainSendError, smtpTransport } from '../communication-settings/smtp-connection';
import { EmailTracker } from '../email-insights/email-tracker.service';
import { meetingEvent } from './meeting-shared';
import { MeetingMomService } from './meeting-mom.service';
import { momEmailHtml, momText } from './mom-render';

type MomEmailInput = z.output<typeof momEmailSchema>;

/** A send that has said nothing for this long (the server stopped mid-send) may be tried again. */
const STUCK_MS = 10 * 60_000;

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Email not found.' });

/**
 * Sends the client version of a MOM to the client (ADR 0146, part 4) through an account from Communication Settings
 * (ADR 0116), over that account's SMTP server, as the person who holds the "send" permission on it. The email is only
 * marked SENT once the SMTP server accepted it; the password never leaves the server. Every send is tracked in Email
 * Insights (ADR 0115) with source MEETING and recorded in the meeting's history.
 */
@Injectable()
export class MeetingEmailService {
  private readonly log = new Logger(MeetingEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moms: MeetingMomService,
    private readonly comm: CommSettingsService,
    private readonly store: CommStore,
    private readonly tracker: EmailTracker,
    private readonly audit: AuditService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  // ───────────── Reading ─────────────

  /** Accounts the caller may send from: active, with a working SMTP server and the "send" permission. */
  private async senders(auth: AuthContext): Promise<MyEmailAccount[]> {
    return (await this.comm.mine(auth)).filter((a) => a.status === 'ACTIVE' && a.canSend && a.permissions.includes('send'));
  }

  async defaults(auth: AuthContext, meetingId: string): Promise<MomEmailDefaults> {
    const { canEdit } = await this.moms.meetingOf(auth, meetingId);
    const doc = await this.moms.document(auth, meetingId, 'client');
    const accounts: MomEmailAccountOption[] = (await this.senders(auth)).map((a) => ({ id: a.id, name: a.name, address: a.address, displayName: a.displayName, isDefault: a.isDefault, health: a.health }));
    const m = doc.meeting;
    const clients = m.participants.filter((p) => p.role !== 'internal' && p.email);
    const team = m.participants.filter((p) => p.role === 'internal' && p.email);
    const me = await this.prisma.run(auth, (tx) => tx.user.findFirst({ where: { id: auth.userId }, select: { name: true, email: true } }));
    const date = new Date(m.startAt).toLocaleDateString('en-GB', { timeZone: m.timeZone, day: 'numeric', month: 'long', year: 'numeric' });
    const blocked = !canEdit
      ? 'Only the organiser, the team of the meeting or a manager can send the MOM.'
      : doc.status !== 'FINAL'
        ? 'Make the MOM final before sending it to the client.'
        : !accounts.length
          ? 'You have no email account with the "send" permission. Ask your Super Workspace to give you one in Communication Settings.'
          : null;
    return {
      accounts,
      to: [...new Set(clients.map((p) => p.email!))],
      cc: [...new Set(team.map((p) => p.email!).filter((e) => e !== me?.email?.toLowerCase()))],
      subject: momEmailSubject(m.company?.name ?? m.client?.companyName ?? doc.organisation, m.startAt, m.timeZone),
      message: momEmailMessage({
        names: clients.map((p) => p.name.trim().split(/\s+/)[0]!).filter(Boolean),
        title: m.title,
        date,
        sender: me?.name ?? doc.organisation,
        organisation: doc.organisation,
        attachPdf: true,
      }),
      momStatus: doc.status,
      blocked,
    };
  }

  async list(auth: AuthContext, meetingId: string): Promise<MomEmailRow[]> {
    const { canEdit } = await this.moms.meetingOf(auth, meetingId);
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.meetingEmail.findMany({ where: { tenantId: auth.tenantId, meetingId }, orderBy: { createdAt: 'desc' }, take: 100 });
      return this.rows(tx, auth, rows, canEdit);
    });
  }

  private async rows(tx: TenantTx, auth: AuthContext, rows: MeetingEmail[], canEdit: boolean): Promise<MomEmailRow[]> {
    const userIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => !!x))];
    const accountIds = [...new Set(rows.map((r) => r.accountId).filter((x): x is string => !!x))];
    const [people, accounts] = await Promise.all([
      userIds.length ? tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      accountIds.length ? tx.emailAccount.findMany({ where: { tenantId: auth.tenantId, id: { in: accountIds } }, select: { id: true, name: true, address: true } }) : [],
    ]);
    return rows.map((r) => toRow(r, people.find((p) => p.id === r.createdById) ?? null, accounts.find((a) => a.id === r.accountId) ?? null, canEdit));
  }

  private async one(auth: AuthContext, meetingId: string, emailId: string, canEdit: boolean): Promise<MomEmailRow> {
    return this.prisma.run(auth, async (tx) => {
      const r = await tx.meetingEmail.findFirst({ where: { tenantId: auth.tenantId, meetingId, id: emailId } });
      if (!r) throw notFound();
      return (await this.rows(tx, auth, [r], canEdit))[0]!;
    });
  }

  // ───────────── Drafts ─────────────

  /** Saves a new email as a draft and, when `send` is set, sends it. */
  async create(auth: AuthContext, meetingId: string, input: MomEmailInput, meta: RequestMeta): Promise<MomEmailRow> {
    const { m, canEdit } = await this.moms.meetingOf(auth, meetingId);
    mustEdit(canEdit);
    await this.mustHoldAccount(auth, input.accountId);
    if (input.send && (await this.moms.get(auth, meetingId)).status !== 'FINAL')
      throw new ConflictException({ code: 'MOM_NOT_FINAL', message: 'Make the MOM final before sending it to the client.' });
    const row = await this.prisma.run(auth, async (tx) => {
      const r = await tx.meetingEmail.create({ data: { tenantId: auth.tenantId, meetingId, companyId: m.companyId ?? null, status: 'DRAFT', createdById: auth.userId, ...fields(input) } });
      if (!input.send) await meetingEvent(tx, auth.tenantId, meetingId, { kind: 'mom_email_draft', source: 'meetings', actorUserId: auth.userId, summary: 'MOM email saved as a draft' });
      return r;
    });
    if (input.send) return this.send(auth, meetingId, row.id, meta);
    return this.one(auth, meetingId, row.id, canEdit);
  }

  /** Changes a draft (or a failed email before trying again) and, when `send` is set, sends it. */
  async update(auth: AuthContext, meetingId: string, emailId: string, input: MomEmailInput, meta: RequestMeta): Promise<MomEmailRow> {
    const { canEdit } = await this.moms.meetingOf(auth, meetingId);
    mustEdit(canEdit);
    await this.mustHoldAccount(auth, input.accountId);
    await this.prisma.run(auth, async (tx) => {
      const done = await tx.meetingEmail.updateMany({ where: { tenantId: auth.tenantId, meetingId, id: emailId, status: { in: ['DRAFT', 'FAILED'] } }, data: { ...fields(input), status: 'DRAFT', error: null } });
      if (!done.count) {
        if (!(await tx.meetingEmail.findFirst({ where: { tenantId: auth.tenantId, meetingId, id: emailId }, select: { id: true } }))) throw notFound();
        throw new ConflictException({ code: 'EMAIL_SENT', message: 'This email was already sent and cannot be changed.' });
      }
    });
    if (input.send) return this.send(auth, meetingId, emailId, meta);
    return this.one(auth, meetingId, emailId, canEdit);
  }

  async remove(auth: AuthContext, meetingId: string, emailId: string): Promise<void> {
    const { canEdit } = await this.moms.meetingOf(auth, meetingId);
    mustEdit(canEdit);
    await this.prisma.run(auth, async (tx) => {
      const done = await tx.meetingEmail.deleteMany({ where: { tenantId: auth.tenantId, meetingId, id: emailId, status: { in: ['DRAFT', 'FAILED'] } } });
      if (!done.count) {
        if (!(await tx.meetingEmail.findFirst({ where: { tenantId: auth.tenantId, meetingId, id: emailId }, select: { id: true } }))) throw notFound();
        throw new ConflictException({ code: 'EMAIL_SENT', message: 'A sent email stays in the history and cannot be deleted.' });
      }
    });
  }

  private async mustHoldAccount(auth: AuthContext, accountId: string): Promise<MyEmailAccount> {
    const all = await this.comm.mine(auth);
    const a = all.find((x) => x.id === accountId);
    if (!a || !a.permissions.includes('send'))
      throw new ForbiddenException({ code: 'NO_SEND_PERMISSION', message: 'You do not have the "send" permission on this email account. Ask your Super Workspace in Communication Settings.' });
    return a;
  }

  // ───────────── Sending ─────────────

  /**
   * Sends a draft (or tries a failed email again). The row is claimed first (DRAFT or FAILED becomes SENDING in one
   * step), so pressing Send twice sends once. SENT only when the SMTP server accepted at least one recipient.
   */
  async send(auth: AuthContext, meetingId: string, emailId: string, meta: RequestMeta): Promise<MomEmailRow> {
    const { m, canEdit } = await this.moms.meetingOf(auth, meetingId);
    mustEdit(canEdit);
    const doc = await this.moms.document(auth, meetingId, 'client');
    if (doc.status !== 'FINAL') throw new ConflictException({ code: 'MOM_NOT_FINAL', message: 'Make the MOM final before sending it to the client.' });
    const mom = await this.moms.get(auth, meetingId);

    const draft = await this.prisma.run(auth, (tx) => tx.meetingEmail.findFirst({ where: { tenantId: auth.tenantId, meetingId, id: emailId } }));
    if (!draft) throw notFound();
    if (!draft.accountId) throw new ConflictException({ code: 'NO_ACCOUNT', message: 'Choose the email account to send from.' });
    const account = await this.mustHoldAccount(auth, draft.accountId);
    if (account.status !== 'ACTIVE' || !account.canSend) throw new ConflictException({ code: 'ACCOUNT_OFF', message: 'This email account is switched off or has no working outgoing server. Check it in Communication Settings.' });

    const { acct, conn } = await this.prisma.run(auth, async (tx) => {
      const acct = await tx.emailAccount.findFirst({ where: { tenantId: auth.tenantId, id: draft.accountId! } });
      const conn = acct?.smtpId ? await tx.emailConnection.findFirst({ where: { tenantId: auth.tenantId, id: acct.smtpId, kind: 'SMTP' } }) : null;
      return { acct, conn };
    });
    if (!acct || !conn || !['password', 'none'].includes(conn.authMethod) || !conn.host)
      throw new ConflictException({ code: 'ACCOUNT_OFF', message: 'This email account has no outgoing (SMTP) server set up. Check it in Communication Settings.' });

    const stuckBefore = new Date(Date.now() - STUCK_MS);
    const claimed = await this.prisma.run(auth, (tx) =>
      tx.meetingEmail.updateMany({
        where: { tenantId: auth.tenantId, id: emailId, OR: [{ status: { in: ['DRAFT', 'FAILED'] } }, { status: 'SENDING', updatedAt: { lt: stuckBefore } }] },
        data: { status: 'SENDING', error: null, fromAddress: acct.address, momVersion: mom.version },
      }),
    );
    if (!claimed.count) throw new ConflictException({ code: 'EMAIL_SENT', message: draft.status === 'SENT' ? 'This email was already sent.' : 'This email is being sent right now.' });

    const recipients = [
      ...draft.toAddresses.map((address) => ({ address, type: 'to' as const })),
      ...draft.ccAddresses.map((address) => ({ address, type: 'cc' as const })),
      ...draft.bccAddresses.map((address) => ({ address, type: 'bcc' as const })),
    ];
    const tracked = await this.tracker.prepare(auth.tenantId, { senderId: auth.userId, connectionId: null, senderAddress: acct.address, source: 'MEETING', recipients, subject: draft.subject });
    const html = momEmailHtml(doc, draft.message, tracked?.trackOpens ? this.tracker.openUrl(tracked.token) : null);
    const text = momText(doc, draft.message);
    const pdf = draft.attachPdf ? await this.moms.pdf(auth, meetingId, 'client') : null;

    const own = this.store.ownServer(conn);
    const server = { host: own.settings.host, port: own.settings.port, security: own.settings.security };
    let transport: Awaited<ReturnType<typeof smtpTransport>> | null = null;
    let outcome: { ok: true; accepted: string[]; rejected: string[]; response: string | null; messageId: string | null } | { ok: false; error: string; err: unknown };
    try {
      transport = await smtpTransport(this.env, server, own.settings.username ? { user: own.settings.username, pass: own.password ?? '' } : null);
      const info = (await transport.sendMail({
        from: { name: acct.displayName ?? own.settings.fromName ?? acct.name, address: acct.address },
        to: draft.toAddresses,
        cc: draft.ccAddresses.length ? draft.ccAddresses : undefined,
        bcc: draft.bccAddresses.length ? draft.bccAddresses : undefined,
        subject: draft.subject,
        text,
        html,
        attachments: pdf ? [{ filename: pdf.name, content: pdf.data, contentType: 'application/pdf' }] : undefined,
      })) as { accepted?: (string | { address: string })[]; rejected?: (string | { address: string })[]; response?: string; messageId?: string };
      const addr = (x: string | { address: string }) => (typeof x === 'string' ? x : x.address).toLowerCase();
      const accepted = (info.accepted ?? []).map(addr);
      const rejected = (info.rejected ?? []).map(addr);
      outcome = accepted.length
        ? { ok: true, accepted, rejected, response: info.response ?? null, messageId: info.messageId ?? null }
        : { ok: false, error: `The outgoing mail server accepted none of the recipients${info.response ? `: ${info.response.slice(0, 200)}` : '.'}`, err: null };
    } catch (err) {
      outcome = { ok: false, error: explainSendError(err, server, acct.provider as CommProvider), err };
    } finally {
      transport?.close();
    }

    const who = draft.toAddresses.join(', ');
    if (outcome.ok) {
      const ok = outcome;
      await this.prisma.run(auth, async (tx) => {
        await tx.meetingEmail.update({
          where: { id: emailId },
          data: { status: 'SENT', accepted: ok.accepted, rejected: ok.rejected, serverResponse: ok.response?.slice(0, 500) ?? null, messageId: ok.messageId, sentAt: new Date(), error: null },
        });
        await meetingEvent(tx, auth.tenantId, meetingId, {
          kind: 'mom_sent',
          source: 'meetings',
          actorUserId: auth.userId,
          summary: `MOM emailed to ${who}${ok.rejected.length ? ` (refused: ${ok.rejected.join(', ')})` : ''}`,
          detail: { emailId, accepted: ok.accepted, rejected: ok.rejected, from: acct.address, momVersion: mom.version },
        });
        await this.audit.record(tx, {
          tenantId: auth.tenantId, actorUserId: auth.userId, action: 'meeting.mom_sent', entityType: 'client_meeting', entityId: m.id,
          metadata: { emailId, accountId: acct.id, to: draft.toAddresses, cc: draft.ccAddresses, bcc: draft.bccAddresses.length, rejected: ok.rejected }, meta,
        });
      });
      await this.tracker.sent(tracked, { evidence: 'smtp_accepted', providerMessageId: ok.messageId, response: ok.response, rejected: ok.rejected });
      await this.store.record(auth.tenantId, conn.id, { ok: true, what: 'send', actorUserId: auth.userId, accountId: acct.id });
    } else {
      const bad = outcome;
      this.log.warn({ meetingId, emailId, error: bad.error }, 'mom email failed');
      await this.prisma.run(auth, async (tx) => {
        await tx.meetingEmail.update({ where: { id: emailId }, data: { status: 'FAILED', error: bad.error.slice(0, 1000) } });
        await meetingEvent(tx, auth.tenantId, meetingId, { kind: 'mom_send_failed', source: 'meetings', actorUserId: auth.userId, summary: `MOM email to ${who} failed: ${bad.error}`.slice(0, 500), detail: { emailId } });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'meeting.mom_send_failed', entityType: 'client_meeting', entityId: m.id, metadata: { emailId, accountId: acct.id, error: bad.error.slice(0, 300) }, meta });
      });
      await this.tracker.failed(tracked, bad.error);
      await this.store.record(auth.tenantId, conn.id, { ok: false, message: bad.error, err: bad.err, what: 'send', actorUserId: auth.userId, accountId: acct.id });
    }
    return this.one(auth, meetingId, emailId, canEdit);
  }
}

function mustEdit(canEdit: boolean) {
  if (!canEdit) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only the organiser, the team of the meeting or a manager can send the MOM.' });
}

function fields(input: MomEmailInput) {
  return { accountId: input.accountId, toAddresses: input.to, ccAddresses: input.cc, bccAddresses: input.bcc, subject: input.subject, message: input.message, attachPdf: input.attachPdf };
}

function toRow(r: MeetingEmail, by: { id: string; name: string } | null, account: { id: string; name: string; address: string } | null, canEdit: boolean): MomEmailRow {
  const status = r.status as MomEmailStatus;
  return {
    id: r.id,
    status,
    account,
    from: r.fromAddress,
    to: r.toAddresses,
    cc: r.ccAddresses,
    bcc: r.bccAddresses,
    subject: r.subject,
    message: r.message,
    attachPdf: r.attachPdf,
    accepted: r.accepted,
    rejected: r.rejected,
    error: r.error,
    serverResponse: r.serverResponse,
    momVersion: r.momVersion,
    sentAt: r.sentAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    createdBy: by,
    canSend: canEdit && (status === 'DRAFT' || status === 'FAILED'),
  };
}

