import { createHash, randomBytes, randomInt } from 'node:crypto';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  type ClientAccountRow,
  type ClientAccountState,
  type ClientChatPriority,
  type ClientChatStatus,
  type ClientEngagement,
  type ClientSection,
  type ClientWorkspaceAccess,
  CLIENT_SECTIONS,
  DEFAULT_CLIENT_AVAILABILITY,
  DEFAULT_CLIENT_NOTIFY,
  type ClientAvailability,
  type ClientNotifyPrefs,
  type ClientWorkspaceSettings,
  CLIENT_NOTIFY_EVENTS,
  clientAvailabilitySchema,
} from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { names } from '../my-organization/my-organization.service';
import { orgAccessOf } from '../my-organization/org-access';

/*
 * Pieces the team side and the client side of the Client Workspace (ADR 0134) share.
 */

export const CLIENT_COOKIE = 'sf_client';
export const CLIENT_COOKIE_PATH = '/api/v1/client-workspace';
/** A session ends after 12 hours without use, and after 7 days in any case. */
export const IDLE_HOURS = 12;
export const SESSION_DAYS = 7;
export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;
export const RESET_MINUTES = 60;
export const PASSWORD_LINK_HOURS = 72;
/** A client is "online now" with a heartbeat in the last 90 seconds (the page sends one every 30). */
export const ONLINE_MS = 90_000;

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
/** Tokens carry their organisation in front so they are looked up inside that organisation's data only. */
export const newToken = (tenantId: string) => `${tenantId}.${randomBytes(32).toString('base64url')}`;
export const tenantOfToken = (token: string | undefined | null) => {
  const id = token?.split('.')[0] ?? '';
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
};

/** 16 characters without look-alikes (no 0/O, 1/l/I), with at least one of each kind. */
export function generatePassword(): string {
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '!@#$%*?';
  const all = lower + upper + digits + symbols;
  const pick = (set: string) => set[randomInt(set.length)]!;
  const chars = [pick(lower), pick(upper), pick(digits), pick(symbols), ...Array.from({ length: 12 }, () => pick(all))];
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

export interface ClientWsAccess extends ClientWorkspaceAccess {
  userId: string;
}

/**
 * Who manages the Client Workspace: the Super Workspace, and Manager Workspaces with Manage on Administration (the
 * same people who manage credentials in My Organization). Everyone else works with the clients assigned to them.
 */
export async function clientWsAccessOf(tx: TenantTx, auth: AuthContext): Promise<ClientWsAccess> {
  const org = await orgAccessOf(tx, auth);
  return { manageAll: org.canManageCredentials, canEditContent: org.canEdit, canDelete: org.canDelete, userId: auth.userId };
}

/**
 * Accounts the caller may see: every one for managers; for everyone else the clients they created and the ones
 * assigned to them. Every workspace may create client logins (Kunal, 2026-12-09).
 */
export function accountScope(access: ClientWsAccess) {
  return access.manageAll ? {} : { OR: [{ assignedUserIds: { has: access.userId } }, { createdById: access.userId }] };
}

/** Client Workspace settings (booking hours, notifications, welcome text) stay with the managers. */
export function assertManage(access: ClientWsAccess): void {
  if (!access.manageAll) throw new ForbiddenException({ code: 'ACTION_NOT_GRANTED', message: 'Only the Super Workspace, and Manager Workspaces allowed to manage administration, can change Client Workspace settings.' });
}

/** Whether the caller may change this client's login: managers, and the person who created it. */
export const ownsAccount = (access: ClientWsAccess, a: { createdById: string | null }) => access.manageAll || (!!a.createdById && a.createdById === access.userId);

export function assertOwnsAccount(access: ClientWsAccess, a: { createdById: string | null }): void {
  if (!ownsAccount(access, a)) throw new ForbiddenException({ code: 'ACTION_NOT_GRANTED', message: 'Only the person who created this client login, the Super Workspace and Managers who manage administration can change it.' });
}

export type AccountRecord = NonNullable<Awaited<ReturnType<TenantTx['clientAccount']['findFirst']>>>;

export async function visibleAccount(tx: TenantTx, auth: AuthContext, access: ClientWsAccess, id: string): Promise<AccountRecord> {
  const a = await tx.clientAccount.findFirst({ where: { id, tenantId: auth.tenantId, deletedAt: null, ...accountScope(access) } });
  if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Client not found.' });
  return a;
}

export function stateOf(a: Pick<AccountRecord, 'status' | 'expiresAt' | 'lockedUntil'>, now = new Date()): ClientAccountState {
  if (a.status === 'DISABLED') return 'disabled';
  if (a.expiresAt && a.expiresAt <= now) return 'expired';
  if (a.lockedUntil && a.lockedUntil > now) return 'locked';
  return 'active';
}

export const EMPTY_ENGAGEMENT: ClientEngagement = { logins: 0, sectionViews: 0, documentViews: 0, downloads: 0, caseStudyViews: 0, presentationViews: 0, linkClicks: 0, videoPlays: 0, comments: 0, reactions: 0, meetings: 0, messages: 0 };

/** Engagement totals per client from the activity record. */
export async function engagementOf(tx: TenantTx, tenantId: string, accountIds: string[]): Promise<Map<string, ClientEngagement>> {
  const out = new Map<string, ClientEngagement>(accountIds.map((id) => [id, { ...EMPTY_ENGAGEMENT }]));
  if (!accountIds.length) return out;
  const rows = await tx.clientActivity.findMany({ where: { tenantId, accountId: { in: accountIds } }, select: { accountId: true, type: true, detail: true } });
  for (const r of rows) {
    const e = out.get(r.accountId);
    if (!e) continue;
    const d = (r.detail ?? {}) as { section?: string; category?: string; kind?: string; removed?: boolean };
    switch (r.type) {
      case 'login': e.logins++; break;
      case 'section_view': e.sectionViews++; break;
      case 'document_view':
        e.documentViews++;
        if (d.section === 'case_studies') e.caseStudyViews++;
        if (d.section === 'presentations') e.presentationViews++;
        break;
      case 'document_download': e.downloads++; break;
      case 'link_click': e.linkClicks++; break;
      case 'video_play': e.videoPlays++; break;
      case 'comment': e.comments++; break;
      case 'reaction': if (!d.removed) e.reactions++; break;
      case 'meeting_requested': e.meetings++; break;
      case 'message': e.messages++; break;
      default: break;
    }
  }
  return out;
}

export async function accountRows(tx: TenantTx, tenantId: string, rows: AccountRecord[], access?: ClientWsAccess): Promise<ClientAccountRow[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const people = await names(tx, rows.flatMap((r) => [...r.assignedUserIds, r.createdById, r.chatAssigneeId]));
  const companyIds = [...new Set(rows.map((r) => r.companyId).filter((v): v is string => !!v))];
  const companies = companyIds.length ? await tx.company.findMany({ where: { tenantId, id: { in: companyIds } }, select: { id: true, name: true } }) : [];
  const engagement = await engagementOf(tx, tenantId, ids);
  const unread = await tx.clientMessage.groupBy({ by: ['accountId'], where: { tenantId, accountId: { in: ids }, fromClient: true, readAt: null }, _count: { _all: true } });
  const unreadBy = new Map(unread.map((u) => [u.accountId, u._count._all]));
  const now = Date.now();
  return rows.map((r) => {
    const online = !!r.lastSeenAt && now - r.lastSeenAt.getTime() < ONLINE_MS && stateOf(r) === 'active';
    return {
      id: r.id,
      companyName: r.companyName,
      brandName: r.brandName,
      contactName: r.contactName,
      designation: r.designation,
      email: r.email,
      phone: r.phone,
      website: r.website,
      industry: r.industry,
      address: r.address,
      internalNotes: r.internalNotes,
      company: r.companyId ? (companies.find((c) => c.id === r.companyId) ?? null) : null,
      username: r.username,
      state: stateOf(r),
      status: r.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
      expiresAt: r.expiresAt?.toISOString().slice(0, 10) ?? null,
      assigned: r.assignedUserIds.flatMap((id) => (people.has(id) ? [people.get(id)!] : [])),
      hiddenSections: r.hiddenSections.filter((s): s is ClientSection => (CLIENT_SECTIONS as readonly string[]).includes(s)),
      hasPassword: !!r.passwordHash,
      passwordSetAt: r.passwordSetAt?.toISOString() ?? null,
      lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
      lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
      online,
      viewing: online && r.lastSection && (CLIENT_SECTIONS as readonly string[]).includes(r.lastSection) ? (r.lastSection as ClientSection) : null,
      loginCount: r.loginCount,
      stats: engagement.get(r.id) ?? { ...EMPTY_ENGAGEMENT },
      chat: {
        status: (['OPEN', 'PENDING', 'RESOLVED'].includes(r.chatStatus) ? r.chatStatus : 'OPEN') as ClientChatStatus,
        priority: (['LOW', 'NORMAL', 'HIGH'].includes(r.chatPriority) ? r.chatPriority : 'NORMAL') as ClientChatPriority,
        assignee: r.chatAssigneeId ? (people.get(r.chatAssigneeId) ?? null) : null,
        unread: unreadBy.get(r.id) ?? 0,
        lastAt: r.chatLastAt?.toISOString() ?? null,
      },
      createdBy: r.createdById ? (people.get(r.createdById) ?? null) : null,
      canManage: access ? ownsAccount(access, r) : true,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

export async function settingsOf(tx: TenantTx, tenantId: string): Promise<ClientWorkspaceSettings> {
  const row = await tx.clientWorkspaceSettings.findUnique({ where: { tenantId } });
  const parsed = clientAvailabilitySchema.safeParse({ ...DEFAULT_CLIENT_AVAILABILITY, ...((row?.availability as object | null) ?? {}) });
  const availability: ClientAvailability = parsed.success ? parsed.data : { ...DEFAULT_CLIENT_AVAILABILITY };
  const stored = (row?.notify ?? {}) as Partial<ClientNotifyPrefs>;
  const notify = Object.fromEntries(CLIENT_NOTIFY_EVENTS.map((e) => [e, { ...DEFAULT_CLIENT_NOTIFY[e], ...(stored[e] ?? {}) }])) as ClientNotifyPrefs;
  return { availability, notify, welcome: row?.welcome ?? null };
}

/** A short "Chrome on Windows" from a user agent, for the activity log. */
export function deviceOf(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  return [browser, os].filter(Boolean).join(' on ') || null;
}
