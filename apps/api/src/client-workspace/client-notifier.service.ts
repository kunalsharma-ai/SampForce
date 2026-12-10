import { Inject, Injectable, Logger } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import type { ClientNotifyEvent } from '@dealflow/types';
import { API_ENV, type ApiEnv } from '../common/env';
import { MailerService } from '../mail/mailer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { resolveOrganisation } from '../workspaces/access';
import { settingsOf } from './client-shared';

export interface ClientNotice {
  title: string;
  body?: string | null;
  link: string;
  eventId?: string;
  priority?: 'NORMAL' | 'HIGH';
  actionRequired?: boolean;
  /** An email attachment (a meeting's calendar file). */
  ics?: string | null;
}

/**
 * Tells the team about what clients do (ADR 0134): the people who manage the Client Workspace (the Super Workspace and
 * Manager Workspaces with Manage on Administration) and the people assigned to the client, in the bell and, where the
 * Client Workspace settings ask for it and SampForce's mail is set up, by email.
 */
@Injectable()
export class ClientNotifier {
  private readonly log = new Logger(ClientNotifier.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly mailer: MailerService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** The address of a page of the web app, for emails. */
  absolute(path: string): string {
    return /^https?:/.test(path) ? path : `${this.env.PUBLIC_WEB_URL.replace(/\/+$/, '')}${path}`;
  }

  /** The people who manage every client. */
  async managers(tx: TenantTx, tenantId: string): Promise<string[]> {
    const org = await resolveOrganisation(tx, tenantId);
    const members = await tx.membership.findMany({ where: { tenantId, status: 'ACTIVE', user: { status: 'ACTIVE' } }, select: { userId: true, workspaceNodeId: true, role: { select: { permissions: true } } } });
    const out: string[] = [];
    for (const m of members) {
      const node = m.workspaceNodeId ? org.byId.get(m.workspaceNodeId) : org.root;
      if (!node || node.node.archivedAt) continue;
      const writes = m.role.permissions.includes('tenant:manage') || m.role.permissions.includes('companies:write');
      if (!writes) continue;
      if (node.level === 'SUPER' || (node.level === 'MANAGER' && (node.actions.Administration ?? []).includes('manage'))) out.push(m.userId);
    }
    return out;
  }

  async recipients(tx: TenantTx, tenantId: string, account: { assignedUserIds: string[] }, also: (string | null | undefined)[] = []): Promise<string[]> {
    return [...new Set([...(await this.managers(tx, tenantId)), ...account.assignedUserIds, ...also.filter((v): v is string => !!v)])];
  }

  /** `only`: exactly these people (a client's chat goes to the person who created the login, ADR 0134). */
  async notify(tx: TenantTx, tenantId: string, account: { id: string; assignedUserIds: string[] }, event: ClientNotifyEvent, n: ClientNotice, also: (string | null | undefined)[] = [], only?: string[]): Promise<void> {
    const prefs = (await settingsOf(tx, tenantId)).notify[event];
    if (!prefs.inApp && !prefs.email) return;
    const to = only ? [...new Set(only)] : await this.recipients(tx, tenantId, account, also);
    if (!to.length) return;
    if (prefs.inApp) {
      await this.notifications.send(tx, tenantId, to, {
        type: `client_workspace.${event}`,
        title: n.title,
        body: n.body ?? null,
        link: n.link,
        eventId: n.eventId ?? null,
        priority: n.priority ?? 'NORMAL',
        actionRequired: n.actionRequired ?? false,
      });
    }
    if (prefs.email) {
      const users = await tx.user.findMany({ where: { id: { in: to }, status: 'ACTIVE' }, select: { email: true } });
      void this.email(tenantId, users.map((u) => u.email), n);
    }
  }

  /**
   * A calendar invitation (or its cancellation) to people outside SampForce: no app link, the .ics carries the meeting.
   * Returns the addresses the mail server took; an address it refused is left out, so nothing is counted as sent
   * that was not (SampConnect handover guide 6.1, ADR 0148).
   */
  async invite(tenantId: string, to: string[], mail: { subject: string; text: string; ics: string; cancel: boolean }): Promise<{ sent: string[]; error: string | null }> {
    if (!to.length) return { sent: [], error: null };
    if (!(await this.mailer.configuredFor(tenantId))) return { sent: [], error: 'SampForce email is not set up, so no invitation could be sent.' };
    const sent: string[] = [];
    let error: string | null = null;
    for (const address of to) {
      try {
        await this.mailer.send({ to: address, subject: mail.subject, text: mail.text, attachments: [{ filename: mail.cancel ? 'cancel.ics' : 'invite.ics', content: mail.ics, contentType: `text/calendar; method=${mail.cancel ? 'CANCEL' : 'REQUEST'}` }] }, tenantId);
        sent.push(address);
      } catch (err) {
        error = (err as Error).message?.slice(0, 200) || 'The mail server refused the invitation.';
      }
    }
    return { sent, error };
  }

  /** Sends after the transaction, never failing the request: email is a convenience next to the bell. */
  async email(tenantId: string, to: string[], n: ClientNotice): Promise<void> {
    if (!to.length) return;
    try {
      if (!(await this.mailer.configuredFor(tenantId))) return;
      for (const address of to) {
        await this.mailer.send({ to: address, subject: n.title, text: `${n.title}\n\n${n.body ?? ''}\n\n${this.absolute(n.link)}`.trim(), ...(n.ics ? { attachments: [{ filename: 'meeting.ics', content: n.ics, contentType: 'text/calendar; method=REQUEST' }] } : {}) }, tenantId).catch(() => undefined);
      }
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'client workspace email not sent');
    }
  }
}
