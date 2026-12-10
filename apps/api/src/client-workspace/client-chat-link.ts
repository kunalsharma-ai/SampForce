import { Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import type { ChatClientInfo, SampbidxChatPerson } from '@dealflow/types';
import { ChatBus } from '../chat/chat-bus';
import { ChatService, type ConversationRecord, type MessageRecord } from '../chat/chat.service';
import { queueMobilePush } from '../mobile/push/push-queue';
import { ClientNotifier } from './client-notifier.service';

/*
 * A client's chat in Team chat (ADR 0134, Kunal 2026-12-09): every client of the Client Workspace has one CLIENT
 * conversation in Team chat, named after the client ("Binary"), with the person who created the client's login on
 * it. What the client writes appears there; what that person answers there reaches the client. The Client Workspace
 * chat tab shows the same messages, so either place can answer. The client's messages are stored once in
 * client_messages (the client's record) and once in chat_messages, linked by chatMessageId.
 */

export const clientChatKey = (accountId: string) => `client:${accountId}`;

type Signal = Awaited<ReturnType<ChatBus['record']>>;
type Account = { id: string; tenantId: string; companyName: string; brandName: string | null; contactName: string | null; email: string | null; createdById: string | null; chatAssigneeId: string | null; assignedUserIds: string[] };

const PREVIEW_MAX = 140;
const titleOf = (a: Pick<Account, 'companyName' | 'brandName'>) => a.brandName?.trim() || a.companyName;

@Injectable()
export class ClientChatLink implements OnModuleInit {
  constructor(
    private readonly chat: ChatService,
    private readonly bus: ChatBus,
    private readonly notifier: ClientNotifier,
  ) {}

  onModuleInit(): void {
    this.chat.onClientMessage = (tx, conv, msg, userId) => this.fromTeamChat(tx, conv, msg, userId);
    this.chat.onClientRead = async (tx, conv) => {
      const accountId = conv.directKey?.slice(7);
      if (accountId) await tx.clientMessage.updateMany({ where: { tenantId: conv.tenantId, accountId, fromClient: true, readAt: null }, data: { readAt: new Date() } });
    };
    this.chat.clientInfo = async (tx, tenantId, ids) => {
      const rows = await tx.clientAccount.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, companyName: true, brandName: true, contactName: true } });
      return new Map<string, ChatClientInfo>(rows.map((r) => [r.id, { accountId: r.id, companyName: r.companyName, brandName: r.brandName, contactName: r.contactName, href: `/app/client-workspace?tab=chat&client=${r.id}` }]));
    };
  }

  deliver(signals: Signal[]): void {
    this.bus.deliver(signals);
  }

  /**
   * Who the client writes to: the person who created the login. When that person has left, the one answering the
   * chat, then the people assigned to the client, then the Client Workspace managers, so no message goes unread.
   */
  private async recipients(tx: TenantTx, a: Account): Promise<string[]> {
    const active = async (ids: (string | null)[]) => {
      const want = ids.filter((v): v is string => !!v);
      if (!want.length) return [];
      const rows = await tx.membership.findMany({ where: { tenantId: a.tenantId, status: 'ACTIVE', userId: { in: want }, user: { status: 'ACTIVE' } }, select: { userId: true } });
      return [...new Set(rows.map((r) => r.userId))];
    };
    for (const ids of [[a.createdById], [a.chatAssigneeId], a.assignedUserIds]) {
      const found = await active(ids);
      if (found.length) return found;
    }
    return this.notifier.managers(tx, a.tenantId);
  }

  /** The client's conversation, made on first use; its name and people follow the client's login. */
  async conversation(tx: TenantTx, a: Account, signals: Signal[]): Promise<ConversationRecord> {
    const key = clientChatKey(a.id);
    const want = await this.recipients(tx, a);
    let conv = await tx.chatConversation.findFirst({ where: { tenantId: a.tenantId, directKey: key }, include: { members: true } });
    if (!conv) {
      conv = await tx.chatConversation.create({
        data: { tenantId: a.tenantId, kind: 'CLIENT', directKey: key, name: titleOf(a), topic: a.contactName ? `Client · ${a.contactName}` : 'Client', createdById: a.createdById, members: { create: want.map((userId) => ({ tenantId: a.tenantId, userId })) } },
        include: { members: true },
      });
      signals.push(await this.bus.record(tx, this.chat.audience(conv), { type: 'conversation', conversationId: conv.id }));
      return conv;
    }
    const have = new Set(conv.members.map((m) => m.userId).filter((u): u is string => !!u));
    const add = want.filter((u) => !have.has(u));
    const changed = add.length > 0 || conv.name !== titleOf(a) || !!conv.archivedAt;
    if (add.length) await tx.chatMember.createMany({ data: add.map((userId) => ({ tenantId: a.tenantId, conversationId: conv!.id, userId })) });
    if (conv.name !== titleOf(a) || conv.archivedAt) await tx.chatConversation.update({ where: { id: conv.id }, data: { name: titleOf(a), archivedAt: null } });
    if (changed) {
      conv = await tx.chatConversation.findFirstOrThrow({ where: { id: conv.id, tenantId: a.tenantId }, include: { members: true } });
      signals.push(await this.bus.record(tx, this.chat.audience(conv), { type: 'conversation', conversationId: conv.id }));
    }
    return conv;
  }

  private async post(tx: TenantTx, conv: ConversationRecord, data: Omit<Prisma.ChatMessageUncheckedCreateInput, 'tenantId' | 'conversationId'>, signals: Signal[], authorId: string): Promise<MessageRecord> {
    const msg = await tx.chatMessage.create({ data: { ...data, tenantId: conv.tenantId, conversationId: conv.id } });
    const preview = msg.body.replace(/\s+/g, ' ').slice(0, PREVIEW_MAX);
    await tx.chatConversation.update({ where: { id: conv.id }, data: { lastMessageAt: msg.createdAt, lastMessagePreview: preview } });
    signals.push(await this.bus.record(tx, this.chat.audience(conv), { type: 'message', conversationId: conv.id, messageId: msg.id, authorId }));
    return msg;
  }

  /** A client's message from the client's page: into Team chat, to the person who created the login. Returns who got it. */
  async fromClient(tx: TenantTx, a: Account, m: { id: string; body: string; fileName: string | null }, signals: Signal[]): Promise<string[]> {
    const conv = await this.conversation(tx, a, signals);
    const author: SampbidxChatPerson = { id: a.id, name: a.contactName ? `${a.contactName} · ${titleOf(a)}` : titleOf(a), email: a.email, role: 'Client' };
    const body = [m.body.trim(), m.fileName ? `📎 ${m.fileName}` : ''].filter(Boolean).join('\n') || '…';
    const msg = await this.post(tx, conv, { clientId: `client-message:${m.id}`, body, externalAuthor: author as unknown as Prisma.InputJsonValue }, signals, `client:${a.id}`);
    await tx.clientMessage.update({ where: { id: m.id }, data: { chatMessageId: msg.id } });
    const to = conv.members.map((x) => x.userId).filter((u): u is string => !!u);
    if (to.length) await queueMobilePush(tx, a.tenantId, to, { type: 'chat_message', title: titleOf(a), body: body.slice(0, PREVIEW_MAX), route: `/chat/${conv.id}` });
    return to;
  }

  /** The team's answer from the Client Workspace chat tab: shown in Team chat too, under the person who wrote it. */
  async fromClientWorkspace(tx: TenantTx, a: Account, m: { id: string; body: string; fileName: string | null }, userId: string, signals: Signal[]): Promise<void> {
    const conv = await this.conversation(tx, a, signals);
    const body = [m.body.trim(), m.fileName ? `📎 ${m.fileName}` : ''].filter(Boolean).join('\n') || '…';
    const msg = await this.post(tx, conv, { clientId: `client-message:${m.id}`, body, authorUserId: userId }, signals, userId);
    await tx.clientMessage.update({ where: { id: m.id }, data: { chatMessageId: msg.id } });
    // The author has read up to their own message, when they are on the conversation.
    const mine = conv.members.find((x) => x.userId === userId);
    if (mine) await tx.chatMember.update({ where: { id: mine.id }, data: { lastReadAt: msg.createdAt, lastDeliveredAt: msg.createdAt } });
  }

  /** A message written in Team chat in the client's conversation: it reaches the client. */
  private async fromTeamChat(tx: TenantTx, conv: ConversationRecord, msg: MessageRecord, userId: string): Promise<void> {
    const accountId = conv.directKey?.slice(7) ?? '';
    const a = await tx.clientAccount.findFirst({ where: { id: accountId, tenantId: conv.tenantId, deletedAt: null } });
    if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Client not found.' });
    await tx.clientMessage.create({ data: { tenantId: conv.tenantId, accountId: a.id, fromClient: false, authorUserId: userId, body: msg.body, chatMessageId: msg.id } });
    await tx.clientMessage.updateMany({ where: { tenantId: conv.tenantId, accountId: a.id, fromClient: true, readAt: null }, data: { readAt: new Date() } });
    await tx.clientAccount.update({ where: { id: a.id }, data: { chatLastAt: new Date(), chatStatus: a.chatStatus === 'RESOLVED' ? 'RESOLVED' : 'PENDING', ...(a.chatAssigneeId ? {} : { chatAssigneeId: userId }) } });
    if (a.email) void this.notifier.email(conv.tenantId, [a.email], { title: 'New message in your client workspace', body: msg.body.slice(0, 600), link: '/client-workspace' });
  }
}
