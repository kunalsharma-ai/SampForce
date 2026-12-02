import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, type EmailTemplateActivity, type TenantTx } from '@dealflow/database';
import {
  EMAIL_ACTIVITY_COLORS,
  EMAIL_ACTIVITY_ICONS,
  emailDesignStrings,
  renderEmailDesign,
  renderMerge,
  STARTER_ACTIVITIES,
  STARTER_TEMPLATES,
  type EmailActivityColor,
  type EmailActivityIcon,
  type EmailActivityInput,
  type EmailActivityRow,
  type EmailTemplateLibrary,
  type EmailTemplateRow,
  type TemplatePreview,
  type TemplateUseInput,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { notFound } from '../crm/crm-helpers';
import { findPersonByEmail, loadPerson, namesFromDisplay, senderValues, variableValues } from './people';
import { TemplatesService } from './templates.service';

const canManage = (auth: AuthContext) => auth.permissions.includes('marketing:manage');

/**
 * The email template library (ADR 0113): activities that group templates, the ready-made activities and templates
 * every workspace starts with, and filling a template for one recipient while writing an email.
 */
@Injectable()
export class TemplateLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly templates: TemplatesService,
  ) {}

  /**
   * Adds the ready-made activities and templates once per workspace. A seed marker row (unique per workspace) makes
   * this safe to call on every library read: two first visits at once race on the marker, and the loser does nothing.
   */
  async ensureSeeded(auth: AuthContext): Promise<void> {
    const done = await this.prisma.run(auth, (tx) => tx.emailTemplateLibrarySeed.findUnique({ where: { tenantId: auth.tenantId }, select: { id: true } }));
    if (done) return;
    try {
      await this.prisma.run(auth, async (tx) => {
        await tx.emailTemplateLibrarySeed.create({ data: { tenantId: auth.tenantId } });
        const existing = await tx.emailTemplateActivity.findMany({ where: { tenantId: auth.tenantId }, select: { id: true, name: true } });
        const byName = new Map(existing.map((a) => [a.name.toLowerCase(), a.id]));
        const ids = new Map<string, string>();
        let position = existing.length;
        for (const a of STARTER_ACTIVITIES) {
          const found = byName.get(a.name.toLowerCase());
          if (found) {
            ids.set(a.key, found);
            continue;
          }
          const row = await tx.emailTemplateActivity.create({ data: { tenantId: auth.tenantId, name: a.name, description: a.description, color: a.color, icon: a.icon, position: position++, starterKey: a.key } });
          ids.set(a.key, row.id);
        }
        for (const t of STARTER_TEMPLATES) {
          const activity = STARTER_ACTIVITIES.find((a) => a.key === t.activity)!;
          await tx.emailTemplate.create({
            data: { tenantId: auth.tenantId, ownerId: null, shared: true, name: t.name, subject: t.subject, body: t.body, category: activity.name, activityId: ids.get(t.activity) ?? null, starterKey: t.key },
          });
        }
      });
    } catch (e) {
      // Someone else's first visit seeded it at the same moment.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2002' || e.code === 'P2034'))) throw e;
    }
  }

  async library(auth: AuthContext): Promise<EmailTemplateLibrary> {
    await this.ensureSeeded(auth);
    const templates = await this.templates.list(auth);
    const activities = await this.prisma.run(auth, (tx) => tx.emailTemplateActivity.findMany({ where: { tenantId: auth.tenantId }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }));
    return {
      activities: activities.map((a) => toActivityRow(a, templates.filter((t) => t.activityId === a.id).length)),
      templates,
      can: { write: auth.permissions.includes('sequences:write'), manageActivities: canManage(auth), share: canManage(auth) },
    };
  }

  createActivity(auth: AuthContext, input: EmailActivityInput, meta: RequestMeta): Promise<EmailActivityRow> {
    return this.prisma.run(auth, async (tx) => {
      await this.assertNameFree(tx, auth.tenantId, input.name);
      const last = await tx.emailTemplateActivity.findFirst({ where: { tenantId: auth.tenantId }, orderBy: { position: 'desc' }, select: { position: true } });
      const row = await tx.emailTemplateActivity.create({ data: { tenantId: auth.tenantId, ...input, position: (last?.position ?? -1) + 1, createdById: auth.userId } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_template_activity.created', entityType: 'email_template_activity', entityId: row.id, metadata: { name: row.name }, meta });
      return toActivityRow(row, 0);
    });
  }

  /** Renaming an activity renames the category of its templates too, so filters and the composer show the new name. */
  updateActivity(auth: AuthContext, id: string, input: EmailActivityInput, meta: RequestMeta): Promise<EmailActivityRow> {
    this.assertManage(auth);
    return this.prisma.run(auth, async (tx) => {
      const a = await this.activity(tx, auth.tenantId, id);
      if (a.name.toLowerCase() !== input.name.toLowerCase()) await this.assertNameFree(tx, auth.tenantId, input.name);
      const row = await tx.emailTemplateActivity.update({ where: { id: a.id }, data: input });
      if (a.name !== row.name) await tx.emailTemplate.updateMany({ where: { tenantId: auth.tenantId, activityId: a.id }, data: { category: row.name } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_template_activity.updated', entityType: 'email_template_activity', entityId: a.id, metadata: { name: row.name, ...(a.name !== row.name ? { was: a.name } : {}) }, meta });
      const count = await tx.emailTemplate.count({ where: { tenantId: auth.tenantId, activityId: a.id, OR: [{ shared: true }, { ownerId: auth.userId }] } });
      return toActivityRow(row, count);
    });
  }

  /** Deleting an activity keeps its templates: they move to "Other". */
  removeActivity(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    this.assertManage(auth);
    return this.prisma.run(auth, async (tx) => {
      const a = await this.activity(tx, auth.tenantId, id);
      const moved = await tx.emailTemplate.updateMany({ where: { tenantId: auth.tenantId, activityId: a.id }, data: { activityId: null, category: null } });
      await tx.emailTemplateActivity.delete({ where: { id: a.id } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_template_activity.deleted', entityType: 'email_template_activity', entityId: a.id, metadata: { name: a.name, templatesMoved: moved.count }, meta });
    });
  }

  reorderActivities(auth: AuthContext, ids: string[], meta: RequestMeta): Promise<void> {
    this.assertManage(auth);
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.emailTemplateActivity.findMany({ where: { tenantId: auth.tenantId }, select: { id: true } });
      const known = new Set(rows.map((r) => r.id));
      if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
        throw new BadRequestException({ code: 'ACTIVITY_ORDER', message: 'List every activity once.' });
      }
      for (const [position, id] of ids.entries()) await tx.emailTemplateActivity.update({ where: { id }, data: { position } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_template_activity.reordered', entityType: 'email_template_activity', entityId: ids[0]!, metadata: { count: ids.length }, meta });
    });
  }

  /**
   * Fills a template for one recipient and counts the use. The recipient is a CRM contact or lead (by id, or found by
   * the typed address); with no match, the display name from Mail gives the first name; with nothing, the template's
   * fallback (such as "there") is used.
   */
  use(auth: AuthContext, id: string, input: TemplateUseInput): Promise<TemplatePreview> {
    return this.prisma.run(auth, async (tx) => {
      const t = await tx.emailTemplate.findFirst({ where: { id, tenantId: auth.tenantId, OR: [{ shared: true }, { ownerId: auth.userId }] } });
      if (!t) throw notFound('Template');
      const byId = input.contactId || input.leadId ? await loadPerson(tx, auth.tenantId, input) : null;
      if ((input.contactId || input.leadId) && !byId) throw notFound(input.contactId ? 'Contact' : 'Inbound contact');
      const person = byId ?? (input.to ? await findPersonByEmail(tx, auth.tenantId, input.to) : null);
      const user = await tx.user.findUnique({ where: { id: auth.userId }, select: { name: true, email: true } });
      const mailbox = await tx.integrationConnection.findFirst({ where: { tenantId: auth.tenantId, userId: auth.userId, status: 'CONNECTED' }, select: { accountEmail: true } });
      const typed = person ? {} : { ...namesFromDisplay(input.toName), ...(input.to ? { email: input.to } : {}) };
      const values = { ...(await variableValues(tx, auth.tenantId)), ...typed, ...(person?.values ?? {}), ...senderValues(user, mailbox?.accountEmail) };
      const design = t.design ? (this.templates.design(t.design) ?? null) : null;
      const subject = renderMerge(t.subject, values);
      const body = renderMerge(design ? emailDesignStrings(design).join('\n') : t.body, values);
      const designed = design ? renderEmailDesign(design, { merge: (text) => renderMerge(text, values).text }) : null;
      if (!input.refresh) await tx.emailTemplate.update({ where: { id: t.id }, data: { useCount: { increment: 1 }, lastUsedAt: new Date() } });
      const fromTyped = !person && typed.full_name ? { name: typed.full_name, email: input.to ?? null } : null;
      return {
        subject: subject.text,
        body: designed ? designed.text : body.text,
        html: designed?.html ?? null,
        missing: [...new Set([...subject.missing, ...body.missing])],
        recipient: person ? { name: person.name, email: person.email } : fromTyped,
      };
    });
  }

  /** Puts a ready-made template back to the wording SampForce shipped. */
  restore(auth: AuthContext, id: string, meta: RequestMeta): Promise<EmailTemplateRow> {
    return this.prisma.run(auth, async (tx) => {
      const t = await tx.emailTemplate.findFirst({ where: { id, tenantId: auth.tenantId, OR: [{ shared: true }, { ownerId: auth.userId }] } });
      if (!t) throw notFound('Template');
      const starter = STARTER_TEMPLATES.find((s) => s.key === t.starterKey);
      if (!starter) throw new ConflictException({ code: 'NOT_READY_MADE', message: 'Only ready-made templates can be restored.' });
      if (t.ownerId !== auth.userId && !canManage(auth)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only someone who manages marketing can change this template.' });
      await tx.emailTemplate.update({ where: { id: t.id }, data: { subject: starter.subject, body: starter.body, design: null } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_template.restored', entityType: 'email_template', entityId: t.id, metadata: { name: t.name }, meta });
      return t.id;
    }).then((templateId) => this.templates.get(auth, templateId));
  }

  private assertManage(auth: AuthContext): void {
    if (!canManage(auth)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only people who manage marketing can change or delete activities.' });
  }

  private async assertNameFree(tx: TenantTx, tenantId: string, name: string): Promise<void> {
    const clash = await tx.emailTemplateActivity.findFirst({ where: { tenantId, name: { equals: name, mode: 'insensitive' } }, select: { id: true } });
    if (clash) throw new ConflictException({ code: 'ACTIVITY_EXISTS', message: `There is already an activity called ${name}.` });
  }

  private async activity(tx: TenantTx, tenantId: string, id: string): Promise<EmailTemplateActivity> {
    const a = await tx.emailTemplateActivity.findFirst({ where: { id, tenantId } });
    if (!a) throw notFound('Activity');
    return a;
  }
}

function toActivityRow(a: EmailTemplateActivity, templates: number): EmailActivityRow {
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    color: (EMAIL_ACTIVITY_COLORS as readonly string[]).includes(a.color) ? (a.color as EmailActivityColor) : 'blue',
    icon: (EMAIL_ACTIVITY_ICONS as readonly string[]).includes(a.icon) ? (a.icon as EmailActivityIcon) : 'mail',
    position: a.position,
    templates,
  };
}
