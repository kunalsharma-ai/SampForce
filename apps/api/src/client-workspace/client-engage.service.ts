import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  CLIENT_SECTION_LABELS,
  type ClientCalendarBlockRow,
  type ClientCalendarView,
  type ClientChatPriority,
  type ClientChatStatus,
  type ClientCommentReply,
  type ClientCommentRow,
  type ClientConversationRow,
  type ClientMeetingRow,
  type ClientMeetingStatus,
  type ClientMessageRow,
  type ClientReactionKind,
  type ClientReactionSummary,
  type ClientSection,
  type ClientSubjectType,
  type ClientWorkspaceSettings,
  type clientCalendarBlockSchema,
  type clientCommentQuerySchema,
  type clientConversationUpdateSchema,
  type clientMessageSchema,
  type clientWorkspaceSettingsSchema,
  type teamMeetingUpdateSchema,
  type z,
  isOpenMeeting,
} from '@dealflow/types';
import { meetingEvent, whenIn } from '../meeting-center/meeting-shared';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { toCsv } from '../crm/csv';
import { names } from '../my-organization/my-organization.service';
import { checkUpload, type UploadedFile } from '../my-organization/org-files';
import { blockRows, busyTimes, lockBooking } from './client-calendar';
import { freeSlots, meetingIcs, meetingRows } from './client-meetings';
import { ClientNotifier } from './client-notifier.service';
import { commentRow, messageRows, newReply } from './client-portal.service';
import { ClientChatLink } from './client-chat-link';
import { accountScope, assertManage, type ClientWsAccess, clientWsAccessOf, settingsOf, visibleAccount } from './client-shared';
import { SampConnectCalendar } from './sampconnect-calendar.service';

const bad = (message: string, code = 'VALIDATION_FAILED') => new BadRequestException({ code, message });

/**
 * The team's side of what clients say and ask (ADR 0134): comments and replies, reactions, the client chat, meeting
 * requests, the company booking calendar and the Client Workspace settings. Everyone works only with the clients they
 * can see (managers: all; others: the ones assigned to them).
 */
@Injectable()
export class ClientEngageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifier: ClientNotifier,
    private readonly calendar: SampConnectCalendar,
    private readonly chatLink: ClientChatLink,
  ) {}

  private async scopeIds(tx: TenantTx, auth: AuthContext, access: ClientWsAccess): Promise<{ ids: string[]; accounts: Map<string, { id: string; companyName: string; brandName: string | null; contactName: string | null; email: string | null; assignedUserIds: string[]; chatStatus: string; chatPriority: string; chatAssigneeId: string | null; chatLastAt: Date | null }> }> {
    const rows = await tx.clientAccount.findMany({
      where: { tenantId: auth.tenantId, deletedAt: null, ...accountScope(access) },
      select: { id: true, companyName: true, brandName: true, contactName: true, email: true, assignedUserIds: true, chatStatus: true, chatPriority: true, chatAssigneeId: true, chatLastAt: true },
      take: 5000,
    });
    return { ids: rows.map((r) => r.id), accounts: new Map(rows.map((r) => [r.id, r])) };
  }

  // ─── Comments ───

  comments(auth: AuthContext, q: z.infer<typeof clientCommentQuerySchema>): Promise<ClientCommentRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const { ids, accounts } = await this.scopeIds(tx, auth, access);
      const accountIds = q.accountId ? ids.filter((id) => id === q.accountId) : ids;
      if (!accountIds.length) return [];
      const rows = await tx.clientComment.findMany({
        where: {
          tenantId: auth.tenantId,
          accountId: { in: accountIds },
          deletedAt: null,
          ...(q.status ? { status: q.status } : {}),
          ...(q.q ? { OR: [{ body: { contains: q.q, mode: 'insensitive' } }, { subjectTitle: { contains: q.q, mode: 'insensitive' } }] } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      const people = await names(tx, rows.map((r) => r.resolvedById));
      return rows.map((r) => commentRow(r, accounts.get(r.accountId)!, r.resolvedById ? (people.get(r.resolvedById) ?? null) : null));
    });
  }

  private async visibleComment(tx: TenantTx, auth: AuthContext, access: ClientWsAccess, id: string) {
    const row = await tx.clientComment.findFirst({ where: { tenantId: auth.tenantId, id, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Comment not found.' });
    const account = await visibleAccount(tx, auth, access, row.accountId).catch(() => null);
    if (!account) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Comment not found.' });
    return { row, account };
  }

  reply(auth: AuthContext, id: string, body: string, resolve: boolean | undefined): Promise<ClientCommentRow> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const { row, account } = await this.visibleComment(tx, auth, access, id);
      const me = (await names(tx, [auth.userId])).get(auth.userId);
      const replies = [...((row.replies as unknown as ClientCommentReply[]) ?? []), { ...newReply('team', me?.name ?? 'Team', body), userId: auth.userId }];
      const next = await tx.clientComment.update({
        where: { id: row.id },
        data: { replies: replies as object[], ...(resolve ? { status: 'RESOLVED', resolvedById: auth.userId, resolvedAt: new Date() } : {}) },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.comment_replied', entityType: 'client_comment', entityId: row.id, metadata: { accountId: account.id, resolved: !!resolve } });
      if (account.email) {
        void this.notifier.email(auth.tenantId, [account.email], { title: `New reply on ${row.subjectTitle}`, body: body.slice(0, 600), link: '/client-workspace' });
      }
      return commentRow(next, account, resolve ? (me ?? null) : null);
    });
  }

  setStatus(auth: AuthContext, id: string, status: 'PENDING' | 'RESOLVED'): Promise<ClientCommentRow> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const { row, account } = await this.visibleComment(tx, auth, access, id);
      const next = await tx.clientComment.update({ where: { id: row.id }, data: status === 'RESOLVED' ? { status, resolvedById: auth.userId, resolvedAt: new Date() } : { status, resolvedById: null, resolvedAt: null } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.comment_status', entityType: 'client_comment', entityId: row.id, metadata: { status } });
      const me = status === 'RESOLVED' ? ((await names(tx, [auth.userId])).get(auth.userId) ?? null) : null;
      return commentRow(next, account, me);
    });
  }

  removeComment(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      if (!access.manageAll && !access.canDelete) throw new ForbiddenException({ code: 'ACTION_NOT_GRANTED', message: 'You are not allowed to delete client comments.' });
      const { row } = await this.visibleComment(tx, auth, access, id);
      await tx.clientComment.update({ where: { id: row.id }, data: { deletedAt: new Date(), deletedBy: 'team' } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.comment_deleted', entityType: 'client_comment', entityId: row.id, metadata: { accountId: row.accountId, subject: row.subjectTitle }, meta });
    });
  }

  async exportComments(auth: AuthContext, q: z.infer<typeof clientCommentQuerySchema>): Promise<string> {
    const rows = await this.comments(auth, q);
    return toCsv(
      ['Client', 'On', 'Comment', 'Status', 'Replies', 'Resolved by', 'Date'],
      rows.map((r) => [r.client.companyName, r.subjectTitle, r.body, r.status === 'RESOLVED' ? 'Resolved' : 'Pending', r.replies.map((x) => `${x.name}: ${x.body}`).join(' | '), r.resolvedBy?.name ?? '', r.createdAt]),
    );
  }

  // ─── Reactions ───

  reactions(auth: AuthContext): Promise<ClientReactionSummary[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const { ids, accounts } = await this.scopeIds(tx, auth, access);
      if (!ids.length) return [];
      const rows = await tx.clientReaction.findMany({ where: { tenantId: auth.tenantId, accountId: { in: ids } }, orderBy: { createdAt: 'desc' }, take: 2000 });
      const docIds = [...new Set(rows.filter((r) => r.subjectType === 'document').map((r) => r.subjectId))];
      const itemIds = [...new Set(rows.filter((r) => r.subjectType === 'item').map((r) => r.subjectId))];
      const [docs, items] = await Promise.all([
        docIds.length ? tx.orgDocument.findMany({ where: { tenantId: auth.tenantId, id: { in: docIds } }, select: { id: true, title: true } }) : [],
        itemIds.length ? tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, id: { in: itemIds } }, select: { id: true, title: true } }) : [],
      ]);
      const titleOf = (type: string, id: string) =>
        type === 'document' ? (docs.find((d) => d.id === id)?.title ?? 'Removed document') : type === 'item' ? (items.find((i) => i.id === id)?.title ?? 'Removed card') : (CLIENT_SECTION_LABELS[id as ClientSection] ?? id);
      const out = new Map<string, ClientReactionSummary>();
      for (const r of rows) {
        const key = `${r.subjectType}:${r.subjectId}`;
        let s = out.get(key);
        if (!s) {
          s = { subjectType: r.subjectType as ClientSubjectType, subjectId: r.subjectId, subjectTitle: titleOf(r.subjectType, r.subjectId), counts: {}, by: [] };
          out.set(key, s);
        }
        const kind = r.kind as ClientReactionKind;
        s.counts[kind] = (s.counts[kind] ?? 0) + 1;
        const a = accounts.get(r.accountId)!;
        s.by.push({ client: { id: a.id, companyName: a.companyName }, kind, at: r.createdAt.toISOString() });
      }
      return [...out.values()].sort((a, b) => b.by.length - a.by.length);
    });
  }

  // ─── Chat ───

  conversations(auth: AuthContext): Promise<ClientConversationRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const { ids, accounts } = await this.scopeIds(tx, auth, access);
      if (!ids.length) return [];
      const withMessages = await tx.clientMessage.findMany({ where: { tenantId: auth.tenantId, accountId: { in: ids } }, orderBy: { createdAt: 'desc' }, select: { accountId: true, body: true, fromClient: true, fileName: true, createdAt: true, readAt: true }, take: 5000 });
      const last = new Map<string, (typeof withMessages)[number]>();
      const unread = new Map<string, number>();
      for (const m of withMessages) {
        if (!last.has(m.accountId)) last.set(m.accountId, m);
        if (m.fromClient && !m.readAt) unread.set(m.accountId, (unread.get(m.accountId) ?? 0) + 1);
      }
      const people = await names(tx, [...accounts.values()].map((a) => a.chatAssigneeId));
      return [...last.keys()]
        .map((id) => {
          const a = accounts.get(id)!;
          const l = last.get(id)!;
          return {
            client: { id: a.id, companyName: a.companyName, brandName: a.brandName, contactName: a.contactName },
            status: a.chatStatus as ClientChatStatus,
            priority: a.chatPriority as ClientChatPriority,
            assignee: a.chatAssigneeId ? (people.get(a.chatAssigneeId) ?? null) : null,
            unread: unread.get(id) ?? 0,
            last: { body: l.body || l.fileName || '', fromClient: l.fromClient, at: l.createdAt.toISOString() },
          };
        })
        .sort((a, b) => (b.last?.at ?? '').localeCompare(a.last?.at ?? ''));
    });
  }

  thread(auth: AuthContext, accountId: string, after: string | null): Promise<ClientMessageRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const account = await visibleAccount(tx, auth, access, accountId);
      const rows = await tx.clientMessage.findMany({ where: { tenantId: auth.tenantId, accountId, ...(after ? { createdAt: { gt: new Date(after) } } : {}) }, orderBy: { createdAt: 'asc' }, take: 500 });
      await tx.clientMessage.updateMany({ where: { tenantId: auth.tenantId, accountId, fromClient: true, readAt: null }, data: { readAt: new Date() } });
      return messageRows(tx, auth.tenantId, rows, account.companyName);
    });
  }

  async send(auth: AuthContext, accountId: string, input: z.output<typeof clientMessageSchema>, file: UploadedFile | null): Promise<ClientMessageRow> {
    const f = file ? checkUpload(file, 10 * 1024 * 1024, 'Attachments can be up to 10 MB.') : null;
    const signals: Parameters<ClientChatLink['deliver']>[0] = [];
    const out = await this.prisma.run(auth, async (tx) => {
      signals.length = 0;
      const access = await clientWsAccessOf(tx, auth);
      const account = await visibleAccount(tx, auth, access, accountId);
      let documentId: string | null = null;
      if (input.documentId) {
        const doc = await tx.orgDocument.findFirst({ where: { tenantId: auth.tenantId, id: input.documentId }, select: { id: true } });
        if (!doc) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
        documentId = doc.id;
      }
      const row = await tx.clientMessage.create({
        data: { tenantId: auth.tenantId, accountId, fromClient: false, authorUserId: auth.userId, body: input.body, documentId, ...(f ? { fileName: f.name, fileType: f.contentType, fileSize: f.data.length, fileData: new Uint8Array(f.data) } : {}) },
      });
      // An answer leaves the conversation waiting on the client; whoever answers first takes it when nobody has.
      await tx.clientAccount.update({ where: { id: accountId }, data: { chatLastAt: new Date(), chatStatus: account.chatStatus === 'RESOLVED' ? 'RESOLVED' : 'PENDING', ...(account.chatAssigneeId ? {} : { chatAssigneeId: auth.userId }) } });
      // The same answer shows in Team chat, in the client's conversation (ADR 0134).
      await this.chatLink.fromClientWorkspace(tx, account, { id: row.id, body: input.body, fileName: f?.name ?? null }, auth.userId, signals);
      if (account.email) {
        void this.notifier.email(auth.tenantId, [account.email], { title: 'New message in your client workspace', body: (input.body || f?.name || '').slice(0, 600), link: '/client-workspace' });
      }
      return (await messageRows(tx, auth.tenantId, [row], account.companyName))[0]!;
    });
    this.chatLink.deliver(signals);
    return out;
  }

  updateConversation(auth: AuthContext, accountId: string, input: z.output<typeof clientConversationUpdateSchema>): Promise<ClientConversationRow> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const account = await visibleAccount(tx, auth, access, accountId);
      if (input.assigneeId) {
        const member = await tx.membership.count({ where: { tenantId: auth.tenantId, status: 'ACTIVE', userId: input.assigneeId } });
        if (!member) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team member not found.' });
      }
      const next = await tx.clientAccount.update({
        where: { id: accountId },
        data: { ...(input.status ? { chatStatus: input.status } : {}), ...(input.priority ? { chatPriority: input.priority } : {}), ...(input.assigneeId !== undefined ? { chatAssigneeId: input.assigneeId } : {}) },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.chat_updated', entityType: 'client_account', entityId: accountId, metadata: input });
      if (input.assigneeId && input.assigneeId !== auth.userId && input.assigneeId !== account.chatAssigneeId) {
        await this.notifier.notify(tx, auth.tenantId, { id: account.id, assignedUserIds: [] }, 'message', { title: `You were assigned the chat with ${account.companyName}`, link: `/app/client-workspace?tab=chat&client=${account.id}` }, [input.assigneeId]);
      }
      const last = await tx.clientMessage.findFirst({ where: { tenantId: auth.tenantId, accountId }, orderBy: { createdAt: 'desc' } });
      const unread = await tx.clientMessage.count({ where: { tenantId: auth.tenantId, accountId, fromClient: true, readAt: null } });
      const people = await names(tx, [next.chatAssigneeId]);
      return {
        client: { id: next.id, companyName: next.companyName, brandName: next.brandName, contactName: next.contactName },
        status: next.chatStatus as ClientChatStatus,
        priority: next.chatPriority as ClientChatPriority,
        assignee: next.chatAssigneeId ? (people.get(next.chatAssigneeId) ?? null) : null,
        unread,
        last: last ? { body: last.body || last.fileName || '', fromClient: last.fromClient, at: last.createdAt.toISOString() } : null,
      };
    });
  }

  messageFile(auth: AuthContext, accountId: string, id: string): Promise<{ name: string; contentType: string; data: Buffer }> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      await visibleAccount(tx, auth, access, accountId);
      const m = await tx.clientMessage.findFirst({ where: { tenantId: auth.tenantId, accountId, id } });
      if (!m?.fileData || !m.fileName) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Attachment not found.' });
      return { name: m.fileName, contentType: m.fileType ?? 'application/octet-stream', data: Buffer.from(m.fileData) };
    });
  }

  // ─── Meetings ───

  meetings(auth: AuthContext, status: ClientMeetingStatus | undefined): Promise<ClientMeetingRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const { ids } = await this.scopeIds(tx, auth, access);
      if (!ids.length) return [];
      const rows = await tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, accountId: { in: ids }, ...(status ? { status } : {}) }, orderBy: { startAt: 'desc' }, take: 500 });
      return meetingRows(tx, auth.tenantId, rows);
    });
  }

  async updateMeeting(auth: AuthContext, id: string, input: z.output<typeof teamMeetingUpdateSchema>, meta: RequestMeta): Promise<ClientMeetingRow> {
    if (input.action === 'reschedule') await this.calendar.refresh(auth.tenantId);
    const out = await this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const m = await tx.clientMeeting.findFirst({ where: { tenantId: auth.tenantId, id } });
      if (!m) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Meeting not found.' });
      if (!m.accountId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Meeting not found.' });
      const account = await visibleAccount(tx, auth, access, m.accountId);
      const open = isOpenMeeting(m.status);
      const data: Parameters<TenantTx['clientMeeting']['update']>[0]['data'] = { decidedById: auth.userId, decidedAt: new Date() };
      if (input.meetingLink !== undefined) data.meetingLink = input.meetingLink;
      if (input.note !== undefined) data.teamNote = input.note;
      let clientTitle: string | null = null;
      const { availability } = await settingsOf(tx, auth.tenantId);
      switch (input.action) {
        case 'confirm':
          if (!open) throw new ConflictException({ code: 'NOT_OPEN', message: 'This meeting is not open.' });
          data.status = 'CONFIRMED';
          if (!m.assignedUserIds.length) data.assignedUserIds = [auth.userId];
          clientTitle = `Meeting confirmed: ${m.subject}`;
          break;
        case 'reject':
          if (m.status !== 'REQUESTED') throw new ConflictException({ code: 'NOT_OPEN', message: 'Only a requested meeting can be declined.' });
          data.status = 'REJECTED';
          clientTitle = `Meeting request declined: ${m.subject}`;
          break;
        case 'cancel':
          if (!open) throw new ConflictException({ code: 'NOT_OPEN', message: 'This meeting is not open.' });
          data.status = 'CANCELLED';
          data.cancelledBy = 'team';
          clientTitle = `Meeting cancelled: ${m.subject}`;
          break;
        case 'complete':
          if (!open || m.status === 'REQUESTED') throw new ConflictException({ code: 'NOT_OPEN', message: 'Only a confirmed meeting can be marked as held.' });
          data.status = 'COMPLETED';
          break;
        case 'assign': {
          const ids = [...new Set(input.assignedUserIds ?? [])];
          if (ids.length) {
            const found = await tx.membership.count({ where: { tenantId: auth.tenantId, status: 'ACTIVE', userId: { in: ids } } });
            if (found !== ids.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team member not found.' });
          }
          data.assignedUserIds = ids;
          break;
        }
        case 'reschedule': {
          if (!open) throw new ConflictException({ code: 'NOT_OPEN', message: 'This meeting is not open.' });
          const start = new Date(input.startAt!);
          if (start <= new Date()) throw bad('Pick a time in the future.');
          await lockBooking(tx, auth.tenantId);
          const length = m.endAt.getTime() - m.startAt.getTime();
          const end = new Date(start.getTime() + length);
          const busy = (await busyTimes(tx, auth.tenantId)).filter((b) => !(b.startAt.getTime() === m.startAt.getTime() && b.endAt.getTime() === m.endAt.getTime()));
          // The team may pick any time, but never one already taken on the calendar.
          if (busy.some((b) => start < b.endAt && end > b.startAt)) throw new ConflictException({ code: 'SLOT_TAKEN', message: 'That time is already busy on the calendar. Pick another one.' });
          data.startAt = start;
          data.endAt = end;
          data.reminded = [];
          clientTitle = `Meeting moved: ${m.subject}, ${start.toLocaleString('en-GB', { timeZone: m.clientTimeZone || availability.timeZone, dateStyle: 'medium', timeStyle: 'short' })}`;
          break;
        }
      }
      const next = await tx.clientMeeting.update({ where: { id: m.id }, data });
      await this.calendar.markPending(tx, auth.tenantId, m.id);
      if (input.action !== 'assign')
        await meetingEvent(tx, auth.tenantId, m.id, {
          kind: input.action === 'reschedule' ? 'rescheduled' : 'status',
          source: 'client_workspace',
          actorUserId: auth.userId,
          summary: input.action === 'reschedule' ? `Moved from ${whenIn(m.startAt, m.clientTimeZone)} to ${whenIn(next.startAt, m.clientTimeZone)}` : `${{ confirm: 'Confirmed', reject: 'Declined', cancel: 'Cancelled', complete: 'Marked as held' }[input.action]} in the Client Workspace`,
          detail: { from: m.status, to: next.status },
        });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: `client_workspace.meeting_${input.action}`, entityType: 'client_meeting', entityId: m.id, metadata: { accountId: account.id, status: next.status }, meta });
      if (input.action === 'assign') {
        const added = next.assignedUserIds.filter((u) => !m.assignedUserIds.includes(u) && u !== auth.userId);
        if (added.length) await this.notifier.notify(tx, auth.tenantId, { id: account.id, assignedUserIds: [] }, 'meeting', { title: `You were added to the meeting with ${account.companyName}: ${m.subject}`, link: `/app/client-workspace?tab=meetings&meeting=${m.id}` }, added);
      }
      const org = await tx.tenant.findUnique({ where: { id: auth.tenantId }, select: { name: true } });
      return { row: (await meetingRows(tx, auth.tenantId, [next]))[0]!, next, account, clientTitle, orgName: org?.name ?? 'SampForce' };
    });
    if (out.clientTitle && out.account.email) {
      const n = out.next;
      void this.notifier.email(auth.tenantId, [out.account.email], {
        title: out.clientTitle,
        body: [n.meetingLink ? `Join: ${n.meetingLink}` : '', input.action === 'reject' || input.action === 'cancel' ? (input.note ?? '') : ''].filter(Boolean).join('\n\n') || null,
        link: '/client-workspace',
        ics: input.action === 'reject' ? null : meetingIcs(n, out.orgName, input.action === 'confirm' ? 1 : 2),
      });
    }
    this.calendar.sendSoon(auth.tenantId, id);
    return out.row;
  }

  // ─── The company booking calendar ───

  async calendarView(auth: AuthContext, from: Date, to: Date): Promise<ClientCalendarView> {
    await this.calendar.refresh(auth.tenantId);
    const sampconnect = await this.calendar.status(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const { ids } = await this.scopeIds(tx, auth, access);
      const { availability } = await settingsOf(tx, auth.tenantId);
      const [meetings, blocks] = await Promise.all([
        ids.length ? tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, accountId: { in: ids }, startAt: { lte: to }, endAt: { gte: from } }, orderBy: { startAt: 'asc' }, take: 1000 }) : [],
        tx.clientCalendarBlock.findMany({ where: { tenantId: auth.tenantId, startAt: { lte: to }, endAt: { gte: from } }, orderBy: { startAt: 'asc' }, take: 2000 }),
      ]);
      const free = freeSlots(availability, await busyTimes(tx, auth.tenantId)).filter((d) => d.slots.some((s) => new Date(s) >= from && new Date(s) <= to));
      return { availability, meetings: await meetingRows(tx, auth.tenantId, meetings), blocks: await blockRows(tx, blocks), free, sampconnect };
    });
  }

  async addBlock(auth: AuthContext, input: z.output<typeof clientCalendarBlockSchema>): Promise<ClientCalendarBlockRow> {
    // Blocked time shows in SampConnect too (handover guide 5.3), sent after the transaction.
    const row = await this.addBlockRow(auth, input);
    this.calendar.blocksSoon(auth.tenantId);
    return row;
  }

  private addBlockRow(auth: AuthContext, input: z.output<typeof clientCalendarBlockSchema>): Promise<ClientCalendarBlockRow> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      // Everyone may mark their own busy time; managers may mark anyone's, or the company's.
      const userId = input.userId === undefined ? (access.manageAll ? null : auth.userId) : input.userId;
      if (!access.manageAll && userId !== auth.userId) throw new ForbiddenException({ code: 'ACTION_NOT_GRANTED', message: 'You can only mark your own busy time.' });
      if (userId) {
        const member = await tx.membership.count({ where: { tenantId: auth.tenantId, status: 'ACTIVE', userId } });
        if (!member) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team member not found.' });
      }
      const row = await tx.clientCalendarBlock.create({
        data: { tenantId: auth.tenantId, source: 'MANUAL', title: input.title ?? null, startAt: new Date(input.startAt), endAt: new Date(input.endAt), allDay: input.allDay ?? false, userId, createdById: auth.userId },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.busy_marked', entityType: 'client_calendar_block', entityId: row.id, metadata: { startAt: input.startAt, endAt: input.endAt } });
      return (await blockRows(tx, [row]))[0]!;
    });
  }

  async removeBlock(auth: AuthContext, id: string): Promise<void> {
    await this.removeBlockRow(auth, id);
    this.calendar.blocksSoon(auth.tenantId);
  }

  private removeBlockRow(auth: AuthContext, id: string): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const row = await tx.clientCalendarBlock.findFirst({ where: { tenantId: auth.tenantId, id } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Busy time not found.' });
      if (row.source !== 'MANUAL') throw new ConflictException({ code: 'FROM_SAMPCONNECT', message: 'This busy time comes from SampConnect. Change it there.' });
      if (!access.manageAll && row.createdById !== auth.userId && row.userId !== auth.userId) throw new ForbiddenException({ code: 'ACTION_NOT_GRANTED', message: 'You can only remove your own busy time.' });
      await tx.clientCalendarBlock.delete({ where: { id: row.id } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.busy_removed', entityType: 'client_calendar_block', entityId: row.id, metadata: { startAt: row.startAt.toISOString() } });
    });
  }

  /** "Sync now": reads SampConnect again and sends every meeting change still waiting. */
  async syncCalendar(auth: AuthContext): Promise<{ ok: boolean; sent: number; error: string | null }> {
    const status = await this.calendar.status(auth.tenantId);
    if (!status.connected) throw new ConflictException({ code: 'NOT_CONNECTED', message: 'Connect SampConnect calendar under API & Integrations first.' });
    await this.calendar.refresh(auth.tenantId, { force: true });
    await this.calendar.syncBlocksNow(auth.tenantId);
    const waiting = await this.prisma.run(auth, (tx) => tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, syncState: { in: ['PENDING', 'FAILED'] } }, select: { id: true }, take: 100 }));
    let sent = 0;
    for (const m of waiting) if (await this.calendar.send(auth.tenantId, m.id)) sent++;
    const after = await this.calendar.status(auth.tenantId);
    return { ok: !after.error && after.failedMeetings === 0, sent, error: after.error };
  }

  // ─── Settings ───

  settings(auth: AuthContext): Promise<ClientWorkspaceSettings> {
    return this.prisma.run(auth, (tx) => settingsOf(tx, auth.tenantId));
  }

  async saveSettings(auth: AuthContext, input: z.output<typeof clientWorkspaceSettingsSchema>, meta: RequestMeta): Promise<ClientWorkspaceSettings> {
    const saved = await this.saveSettingsRow(auth, input, meta);
    // Blocked dates are company-wide blocks in SampConnect (handover guide 5.3).
    if (input.availability) this.calendar.blocksSoon(auth.tenantId);
    return saved;
  }

  private saveSettingsRow(auth: AuthContext, input: z.output<typeof clientWorkspaceSettingsSchema>, meta: RequestMeta): Promise<ClientWorkspaceSettings> {
    return this.prisma.run(auth, async (tx) => {
      assertManage(await clientWsAccessOf(tx, auth));
      const current = await settingsOf(tx, auth.tenantId);
      const notify = input.notify ? Object.fromEntries(Object.entries({ ...current.notify, ...input.notify }).filter(([, v]) => !!v)) : undefined;
      const data = {
        ...(input.availability ? { availability: input.availability as object } : {}),
        ...(notify ? { notify: notify as object } : {}),
        ...(input.welcome !== undefined ? { welcome: input.welcome } : {}),
        updatedById: auth.userId,
      };
      await tx.clientWorkspaceSettings.upsert({ where: { tenantId: auth.tenantId }, create: { tenantId: auth.tenantId, ...data }, update: data });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.settings_saved', entityType: 'client_workspace_settings', entityId: auth.tenantId, metadata: { changed: Object.keys(input) }, meta });
      return settingsOf(tx, auth.tenantId);
    });
  }
}
