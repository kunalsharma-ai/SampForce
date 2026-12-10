import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { transactionLock, type TenantTx } from '@dealflow/database';
import {
  type PulseCategory,
  type StaffCard,
  WORK_ATTACHMENTS_PER_ACTIVITY,
  type WorkActivityInput,
  workActivitySchema,
  type WorkAmendInput,
  type WorkAttachmentRow,
  type WorkCategoryCreateInput,
  type WorkCategoryUpdateInput,
  type WorkCommentKind,
  type WorkExceptionInput,
  type WorkExceptionRow,
  type WorkNotes,
  type WorkPolicy,
  type WorkReminderCard,
  type WorkReportDetail,
  type WorkReportStatus,
  type WorkReviewInput,
  type WorkSchedule,
  type WorkSettingsView,
  workReportTitle,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { MailerService } from '../mail/mailer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ZodPipe } from '../common/zod.pipe';
import { checkFile } from '../portal/portal.service';
import type { Person } from '../recognition/people';
import { localDay, weekday } from '../task-plans/calendar';
import { HierarchyError } from '../workspaces/workspaces.service';
import { canReview, canSee, canSetException, cardOf, loadPulseDirectory, planFor, type PulseDirectory, reviewersOf, scheduleFor, teamNodeOf, timeZoneOf } from './people';
import { activityRows, type ActivityRecord, byTime, cleanNotes, countActivities, loadCategories, notesOf, type ReportRecord } from './rows';
import { dayState, isSubmitted } from './schedule';

/*
 * WorkPulse – Daily Work Status (ADR 0126): a person's daily report, its activities, sending it, amendments, the
 * review conversation, settings and exceptions. Every call checks who may do what on the server; the screens only
 * mirror it. A sent report is never changed in place: an amendment is a new version, and every version is kept.
 */

export const LINK = '/app/workpulse';
const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Daily work status not found.' });
const locked = () => new ConflictException({ code: 'REPORT_LOCKED', message: 'This daily work status has been submitted. Send an amendment instead.' });
const notYours = () => new ForbiddenException({ code: 'NOT_YOUR_REPORT', message: 'Only the person who wrote this daily work status can change it.' });
const outOfReach = () => new HierarchyError('PERSON_NOT_IN_REACH', 'You can only see the work status of people who report to you.');
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const activityPipe = new ZodPipe(workActivitySchema);
const parseActivity = (raw: unknown) => activityPipe.transform(raw);

export interface Mail {
  to: string[];
  subject: string;
  text: string;
}

@Injectable()
export class WorkPulseService {
  private readonly log = new Logger(WorkPulseService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly mailer: MailerService,
  ) {}

  // ───────────── Shared ─────────────

  /** The directory, with the WorkPulse policy row made on first use (so reminders start for this organisation). */
  async directory(tx: TenantTx, auth: AuthContext, window?: { from: string; to: string }): Promise<PulseDirectory> {
    const dir = await loadPulseDirectory(tx, auth, window);
    if (!dir.hasPolicyRow) {
      await tx.workPulsePolicy.upsert({ where: { tenantId: auth.tenantId }, create: { tenantId: auth.tenantId, policy: dir.pulse }, update: {} });
      dir.hasPolicyRow = true;
    }
    return dir;
  }

  me(dir: PulseDirectory): Person {
    const p = dir.person(dir.callerId);
    if (!p) throw new ForbiddenException({ code: 'NOT_A_MEMBER', message: 'You are not an active member of this organisation.' });
    return p;
  }

  todayOf(dir: PulseDirectory, userId: string, now = new Date()): string {
    return localDay(now, timeZoneOf(dir, userId));
  }

  /** Sends emails after the transaction, when the organisation wants them and SampForce can send email. */
  private deliver(tenantId: string, mails: Mail[]): void {
    if (!mails.length) return;
    void (async () => {
      if (!(await this.mailer.configuredFor(tenantId))) return;
      for (const m of mails) {
        for (const to of m.to) {
          await this.mailer.send({ to, subject: m.subject, text: m.text }, tenantId).catch((err: unknown) => this.log.warn({ err: err instanceof Error ? err.message : err }, 'WorkPulse email not sent'));
        }
      }
    })();
  }

  private async emailsOf(tx: TenantTx, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const users = await tx.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { email: true } });
    return users.map((u) => u.email).filter(Boolean);
  }

  /** One report as the caller sees it (the report may not exist yet: then it is today's empty draft). */
  async detail(tx: TenantTx, dir: PulseDirectory, p: Person, day: string, report: ReportRecord | null, now = new Date()): Promise<WorkReportDetail> {
    const tenantId = dir.org.root.node.tenantId;
    const catList = await loadCategories(tx, tenantId);
    const cats = new Map(catList.map((c) => [c.key, c]));
    const [activities, comments, revisions] = report
      ? await Promise.all([
          tx.workActivity.findMany({ where: { tenantId, reportId: report.id }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
          tx.workReportComment.findMany({ where: { tenantId, reportId: report.id }, orderBy: { createdAt: 'asc' }, take: 500 }),
          tx.workReportRevision.findMany({ where: { tenantId, reportId: report.id }, orderBy: { version: 'asc' } }),
        ])
      : [[], [], []];
    const plan = planFor(dir, p, day);
    const today = this.todayOf(dir, p.id, now);
    const notes = notesOf(report?.notes);
    const started = !!report && (activities.length > 0 || Object.keys(notes).length > 0);
    const rows = byTime(await activityRows(tx, tenantId, activities, cats));
    const nameOf = (id: string | null | undefined) => (id ? { id, name: dir.names.get(id) ?? '—' } : null);
    const mine = p.id === dir.callerId;
    const status = (report?.status ?? 'DRAFT') as WorkReportStatus;
    const reviewer = canReview(dir, p);
    return {
      id: report?.id ?? null,
      header: {
        title: workReportTitle(day),
        person: cardOf(p),
        day,
        weekday: weekday(day),
        timeZone: report?.timeZone ?? timeZoneOf(dir, p.id),
        createdAt: report?.createdAt.toISOString() ?? null,
        updatedAt: report?.updatedAt.toISOString() ?? null,
      },
      status,
      state: dayState(plan, report ? { status: report.status, started } : null, now, today, day),
      notes,
      activities: rows,
      counts: countActivities(activities, cats),
      version: report?.version ?? 0,
      submittedAt: report?.submittedAt?.toISOString() ?? null,
      firstSubmittedAt: report?.firstSubmittedAt?.toISOString() ?? null,
      reviewedAt: report?.reviewedAt?.toISOString() ?? null,
      reviewedBy: nameOf(report?.reviewedById),
      sentTo: (report?.sentToIds?.length ? report.sentToIds : isSubmitted(status) ? [] : reviewersOf(dir, p)).map((id) => ({ id, name: dir.names.get(id) ?? '—' })),
      comments: comments.map((c) => ({ id: c.id, kind: c.kind as WorkCommentKind, body: c.body, author: nameOf(c.authorId)!, version: c.version, createdAt: c.createdAt.toISOString() })),
      revisions: revisions.map((r) => {
        const snap = (r.snapshot ?? {}) as { notes?: unknown; activities?: unknown };
        return {
          version: r.version,
          kind: r.kind as 'SUBMITTED' | 'AMENDED',
          reason: r.reason,
          at: r.createdAt.toISOString(),
          by: nameOf(r.byId)!,
          notes: notesOf(snap.notes),
          activities: Array.isArray(snap.activities) ? (snap.activities as WorkReportDetail['activities']) : [],
        };
      }),
      deadlineAt: plan.deadlineAt?.toISOString() ?? null,
      can: {
        edit: mine && status === 'DRAFT',
        submit: mine && status === 'DRAFT' && started,
        amend: mine && isSubmitted(status),
        review: reviewer && isSubmitted(status),
        reply: mine && isSubmitted(status),
      },
    };
  }

  // ───────────── The person's own report ─────────────

  /** The caller's report for a day (today by default), made up as an empty draft until something is saved. */
  myDay(auth: AuthContext, day?: string): Promise<WorkReportDetail> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = this.me(dir);
      const d = this.checkDay(dir, p, day);
      const report = await tx.workReport.findUnique({ where: { tenantId_userId_day: { tenantId: auth.tenantId, userId: p.id, day: d } } });
      return this.detail(tx, dir, p, d, report);
    });
  }

  /** A day the person may write for: today or an earlier day (to catch up), never the future. */
  private checkDay(dir: PulseDirectory, p: Person, day?: string): string {
    const today = this.todayOf(dir, p.id);
    if (!day) return today;
    if (!DAY_RE.test(day)) throw new BadRequestException({ code: 'INVALID_DAY', message: 'Use a date like 2026-12-09.' });
    if (day > today) throw new BadRequestException({ code: 'FUTURE_DAY', message: 'You can only write the work status of today or an earlier day.' });
    return day;
  }

  private async draftFor(tx: TenantTx, dir: PulseDirectory, p: Person, day: string): Promise<ReportRecord> {
    const tenantId = dir.org.root.node.tenantId;
    const report = await tx.workReport.upsert({
      where: { tenantId_userId_day: { tenantId, userId: p.id, day } },
      create: { tenantId, userId: p.id, day, timeZone: timeZoneOf(dir, p.id), title: workReportTitle(day), workspaceNodeId: p.node === dir.org.root ? null : p.node.node.id, notes: {}, sentToIds: [] },
      update: {},
    });
    if (report.status !== 'DRAFT') throw locked();
    return report;
  }

  saveNotes(auth: AuthContext, day: string | undefined, notes: WorkNotes): Promise<WorkReportDetail> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = this.me(dir);
      const d = this.checkDay(dir, p, day);
      const report = await this.draftFor(tx, dir, p, d);
      const saved = await tx.workReport.update({ where: { id: report.id }, data: { notes: cleanNotes(notes) } });
      return this.detail(tx, dir, p, d, saved);
    });
  }

  private async checkActivity(tx: TenantTx, dir: PulseDirectory, p: Person, input: ReturnType<typeof workActivitySchema.parse>, reportDay: string): Promise<{ day: string }> {
    const tenantId = dir.org.root.node.tenantId;
    const cats = await loadCategories(tx, tenantId);
    const cat = cats.find((c) => c.key === input.categoryKey);
    if (!cat) throw new BadRequestException({ code: 'UNKNOWN_CATEGORY', message: 'Choose one of the activity categories.' });
    if (input.companyId && !(await tx.company.findFirst({ where: { tenantId, id: input.companyId, deletedAt: null }, select: { id: true } }))) {
      throw new BadRequestException({ code: 'UNKNOWN_COMPANY', message: 'That company is not in your CRM.' });
    }
    if (input.contactId && !(await tx.contact.findFirst({ where: { tenantId, id: input.contactId, deletedAt: null }, select: { id: true } }))) {
      throw new BadRequestException({ code: 'UNKNOWN_CONTACT', message: 'That person is not in your CRM.' });
    }
    if (input.targetId) {
      const target = await tx.workspaceTarget.findFirst({ where: { tenantId, id: input.targetId, archivedAt: null }, select: { workspaceNodeId: true } });
      const own = p.node === dir.org.root ? dir.org.root.node.id : p.node.node.id;
      if (!target || target.workspaceNodeId !== own) throw new BadRequestException({ code: 'UNKNOWN_TARGET', message: 'Link the activity to one of your own Assigned Targets.' });
    }
    const day = input.activityDate ?? reportDay;
    if (day > reportDay) throw new BadRequestException({ code: 'FUTURE_DAY', message: 'An activity cannot be dated after the report’s day.' });
    return { day };
  }

  private activityData(input: ReturnType<typeof workActivitySchema.parse>) {
    const { activityDate: _d, ...rest } = input;
    return rest;
  }

  addActivity(auth: AuthContext, day: string | undefined, raw: WorkActivityInput): Promise<WorkReportDetail> {
    const input = parseActivity(raw);
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = this.me(dir);
      const d = this.checkDay(dir, p, day);
      const report = await this.draftFor(tx, dir, p, d);
      const { day: activityDay } = await this.checkActivity(tx, dir, p, input, d);
      const count = await tx.workActivity.count({ where: { tenantId: auth.tenantId, reportId: report.id } });
      if (count >= 200) throw new BadRequestException({ code: 'TOO_MANY_ACTIVITIES', message: 'A daily report can hold up to 200 activities.' });
      await tx.workActivity.create({ data: { tenantId: auth.tenantId, reportId: report.id, userId: p.id, day: activityDay, position: count, ...this.activityData(input) } });
      const touched = await tx.workReport.update({ where: { id: report.id }, data: { updatedAt: new Date() } });
      return this.detail(tx, dir, p, d, touched);
    });
  }

  private async ownDraftActivity(tx: TenantTx, auth: AuthContext, activityId: string): Promise<{ activity: ActivityRecord; report: ReportRecord }> {
    const activity = await tx.workActivity.findFirst({ where: { tenantId: auth.tenantId, id: activityId } });
    if (!activity) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Activity not found.' });
    if (activity.userId !== auth.userId) throw notYours();
    const report = await tx.workReport.findFirstOrThrow({ where: { tenantId: auth.tenantId, id: activity.reportId } });
    if (report.status !== 'DRAFT') throw locked();
    return { activity, report };
  }

  updateActivity(auth: AuthContext, activityId: string, raw: WorkActivityInput): Promise<WorkReportDetail> {
    const input = parseActivity(raw);
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = this.me(dir);
      const { report } = await this.ownDraftActivity(tx, auth, activityId);
      const { day } = await this.checkActivity(tx, dir, p, input, report.day);
      await tx.workActivity.update({ where: { id: activityId }, data: { day, ...this.activityData(input) } });
      const touched = await tx.workReport.update({ where: { id: report.id }, data: { updatedAt: new Date() } });
      return this.detail(tx, dir, p, report.day, touched);
    });
  }

  removeActivity(auth: AuthContext, activityId: string): Promise<WorkReportDetail> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = this.me(dir);
      const { report } = await this.ownDraftActivity(tx, auth, activityId);
      await tx.workActivityFile.deleteMany({ where: { tenantId: auth.tenantId, activityId } });
      await tx.workActivity.delete({ where: { id: activityId } });
      const touched = await tx.workReport.update({ where: { id: report.id }, data: { updatedAt: new Date() } });
      return this.detail(tx, dir, p, report.day, touched);
    });
  }

  attach(auth: AuthContext, activityId: string, file: { name: string; contentType: string; data: Buffer }): Promise<WorkAttachmentRow> {
    checkFile(file);
    return this.prisma.run(auth, async (tx) => {
      const { activity, report } = await this.ownDraftActivity(tx, auth, activityId);
      const count = await tx.workActivityFile.count({ where: { tenantId: auth.tenantId, activityId } });
      if (count >= WORK_ATTACHMENTS_PER_ACTIVITY) throw new BadRequestException({ code: 'TOO_MANY_FILES', message: 'An activity can have up to 5 files.' });
      const row = await tx.workActivityFile.create({
        data: {
          tenantId: auth.tenantId,
          activityId: activity.id,
          reportId: report.id,
          name: file.name.trim(),
          contentType: file.contentType,
          sizeBytes: file.data.length,
          data: new Uint8Array(file.data),
          sha256: createHash('sha256').update(file.data).digest('hex'),
          uploadedById: auth.userId,
        },
      });
      await tx.workReport.update({ where: { id: report.id }, data: { updatedAt: new Date() } });
      return { id: row.id, name: row.name, contentType: row.contentType, sizeBytes: row.sizeBytes, uploadedAt: row.createdAt.toISOString() };
    });
  }

  removeAttachment(auth: AuthContext, fileId: string): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const f = await tx.workActivityFile.findFirst({ where: { tenantId: auth.tenantId, id: fileId }, select: { activityId: true } });
      if (!f) throw new NotFoundException({ code: 'NOT_FOUND', message: 'File not found.' });
      await this.ownDraftActivity(tx, auth, f.activityId);
      await tx.workActivityFile.delete({ where: { id: fileId } });
    });
  }

  /** A file, for the writer and the people who may read the report. */
  download(auth: AuthContext, fileId: string): Promise<{ name: string; contentType: string; data: Buffer }> {
    return this.prisma.run(auth, async (tx) => {
      const f = await tx.workActivityFile.findFirst({ where: { tenantId: auth.tenantId, id: fileId } });
      if (!f) throw new NotFoundException({ code: 'NOT_FOUND', message: 'File not found.' });
      const report = await tx.workReport.findFirst({ where: { tenantId: auth.tenantId, id: f.reportId }, select: { userId: true } });
      const dir = await loadPulseDirectory(tx, auth);
      const owner = report ? dir.person(report.userId) : undefined;
      if (!report || (report.userId !== auth.userId && (!owner || !canSee(dir, owner)))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'File not found.' });
      return { name: f.name, contentType: f.contentType, data: Buffer.from(f.data) };
    });
  }

  // ───────────── Sending, amending and reviewing ─────────────

  private async snapshot(tx: TenantTx, dir: PulseDirectory, p: Person, report: ReportRecord) {
    const tenantId = dir.org.root.node.tenantId;
    const cats = new Map((await loadCategories(tx, tenantId)).map((c) => [c.key, c]));
    const list = await tx.workActivity.findMany({ where: { tenantId, reportId: report.id }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
    return { notes: notesOf(report.notes), activities: byTime(await activityRows(tx, tenantId, list, cats)), count: list.length };
  }

  /** Who hears about a submission: the reviewers, plus the Super Workspace administrators as its policy says. */
  private audience(dir: PulseDirectory, p: Person, what: 'submitted' | 'amended'): string[] {
    const reviewers = reviewersOf(dir, p);
    const extra = dir.pulse.superNotices === 'ALL' || (dir.pulse.superNotices === 'MANAGERS_AND_MISSED' && p.level === 'MANAGER' && what === 'submitted') ? dir.superAdmins : [];
    return [...new Set([...reviewers, ...extra])].filter((id) => id !== p.id);
  }

  submit(auth: AuthContext, reportId: string, meta: RequestMeta): Promise<WorkReportDetail> {
    let mails: Mail[] = [];
    return this.prisma
      .run(auth, async (tx) => {
        await transactionLock(tx, `workreport:${reportId}`);
        const dir = await this.directory(tx, auth);
        const p = this.me(dir);
        const report = await tx.workReport.findFirst({ where: { tenantId: auth.tenantId, id: reportId } });
        if (!report) throw notFound();
        if (report.userId !== auth.userId) throw notYours();
        if (report.status !== 'DRAFT') throw locked();
        const snap = await this.snapshot(tx, dir, p, report);
        if (!snap.count && !Object.keys(snap.notes).length) throw new BadRequestException({ code: 'EMPTY_REPORT', message: 'Write your notes or add at least one activity before you submit.' });
        const now = new Date();
        const sentTo = reviewersOf(dir, p);
        const plan = planFor(dir, p, report.day);
        const saved = await tx.workReport.update({
          where: { id: report.id },
          data: { status: 'SUBMITTED', version: 1, submittedAt: now, firstSubmittedAt: now, sentToIds: sentTo, deadlineAt: plan.deadlineAt, workspaceNodeId: p.node === dir.org.root ? null : p.node.node.id },
        });
        await tx.workReportRevision.create({ data: { tenantId: auth.tenantId, reportId: report.id, version: 1, kind: 'SUBMITTED', snapshot: { notes: snap.notes, activities: snap.activities } as object, byId: p.id } });
        const late = plan.deadlineAt !== null && now > plan.deadlineAt;
        const title = `${p.name} submitted the daily work status for ${dayLabel(report.day)}`;
        const body = `${snap.count} ${snap.count === 1 ? 'activity' : 'activities'} recorded${late ? ', submitted after the deadline' : ''}.`;
        const link = `${LINK}/reports/${report.id}`;
        await this.notifications.send(tx, auth.tenantId, this.audience(dir, p, 'submitted'), { type: 'workpulse.submitted', title, body, link, senderId: p.id, actionRequired: true });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: p.id, action: 'workpulse.report_submitted', entityType: 'work_report', entityId: report.id, metadata: { day: report.day, activities: snap.count, late, sentTo }, meta });
        if (dir.pulse.email) mails = [{ to: await this.emailsOf(tx, sentTo), subject: `SampForce WorkPulse: ${title}`, text: `${title}.\n${body}\n\nOpen it in SampForce: ${link}` }];
        return this.detail(tx, dir, p, report.day, saved, now);
      })
      .then((d) => {
        this.deliver(auth.tenantId, mails);
        return d;
      });
  }

  /**
   * A new version of a sent report: the notes and the full list of activities as they should now read (activities
   * keep their id and files when sent back with it). The original and every earlier version stay in the history.
   */
  amend(auth: AuthContext, reportId: string, input: WorkAmendInput & { activities: (WorkActivityInput & { id?: string })[] }, meta: RequestMeta): Promise<WorkReportDetail> {
    const activities = input.activities.map(({ id, ...rest }) => ({ id, input: parseActivity(rest) }));
    let mails: Mail[] = [];
    return this.prisma
      .run(auth, async (tx) => {
        await transactionLock(tx, `workreport:${reportId}`);
        const dir = await this.directory(tx, auth);
        const p = this.me(dir);
        const report = await tx.workReport.findFirst({ where: { tenantId: auth.tenantId, id: reportId } });
        if (!report) throw notFound();
        if (report.userId !== auth.userId) throw notYours();
        if (!isSubmitted(report.status)) throw new ConflictException({ code: 'NOT_SUBMITTED', message: 'Submit the report first; until then you can change it directly.' });
        const notes = cleanNotes(input.notes);
        if (!activities.length && !Object.keys(notes).length) throw new BadRequestException({ code: 'EMPTY_REPORT', message: 'Write your notes or add at least one activity before you submit.' });
        const existing = await tx.workActivity.findMany({ where: { tenantId: auth.tenantId, reportId }, select: { id: true } });
        const keep = new Set(existing.map((a) => a.id));
        const kept = new Set<string>();
        let position = 0;
        for (const a of activities) {
          const { day } = await this.checkActivity(tx, dir, p, a.input, report.day);
          const data = { day, position: position++, ...this.activityData(a.input) };
          if (a.id && keep.has(a.id) && !kept.has(a.id)) {
            kept.add(a.id);
            await tx.workActivity.update({ where: { id: a.id }, data });
          } else {
            await tx.workActivity.create({ data: { tenantId: auth.tenantId, reportId, userId: p.id, ...data } });
          }
        }
        const gone = [...keep].filter((id) => !kept.has(id));
        if (gone.length) {
          await tx.workActivityFile.deleteMany({ where: { tenantId: auth.tenantId, activityId: { in: gone } } });
          await tx.workActivity.deleteMany({ where: { tenantId: auth.tenantId, id: { in: gone } } });
        }
        const version = report.version + 1;
        const now = new Date();
        const sentTo = reviewersOf(dir, p);
        let saved = await tx.workReport.update({ where: { id: reportId }, data: { notes, status: 'AMENDMENT_SUBMITTED', version, submittedAt: now, sentToIds: sentTo, reviewedAt: null, reviewedById: null } });
        const snap = await this.snapshot(tx, dir, p, saved);
        await tx.workReportRevision.create({ data: { tenantId: auth.tenantId, reportId, version, kind: 'AMENDED', reason: input.reason, snapshot: { notes: snap.notes, activities: snap.activities } as object, byId: p.id } });
        await tx.workReportComment.create({ data: { tenantId: auth.tenantId, reportId, kind: 'AMENDMENT', body: input.reason, authorId: p.id, version } });
        saved = await tx.workReport.findFirstOrThrow({ where: { id: reportId } });
        const title = `${p.name} sent an amended daily work status for ${dayLabel(report.day)}`;
        const link = `${LINK}/reports/${reportId}`;
        await this.notifications.send(tx, auth.tenantId, this.audience(dir, p, 'amended'), { type: 'workpulse.amended', title, body: input.reason, link, senderId: p.id, actionRequired: true });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: p.id, action: 'workpulse.report_amended', entityType: 'work_report', entityId: reportId, metadata: { day: report.day, version, reason: input.reason }, meta });
        if (dir.pulse.email) mails = [{ to: await this.emailsOf(tx, sentTo), subject: `SampForce WorkPulse: ${title}`, text: `${title}.\nReason: ${input.reason}\n\nOpen it in SampForce: ${link}` }];
        return this.detail(tx, dir, p, report.day, saved, now);
      })
      .then((d) => {
        this.deliver(auth.tenantId, mails);
        return d;
      });
  }

  /** A reviewer's comment, request or reviewed mark. The report itself is never changed by it. */
  review(auth: AuthContext, reportId: string, input: Required<WorkReviewInput>, meta: RequestMeta): Promise<WorkReportDetail> {
    let mails: Mail[] = [];
    return this.prisma
      .run(auth, async (tx) => {
        await transactionLock(tx, `workreport:${reportId}`);
        const dir = await this.directory(tx, auth);
        const report = await tx.workReport.findFirst({ where: { tenantId: auth.tenantId, id: reportId } });
        if (!report) throw notFound();
        const p = dir.person(report.userId);
        if (!p || !canReview(dir, p)) throw report.userId === auth.userId ? new ForbiddenException({ code: 'OWN_REPORT', message: 'You cannot review your own daily work status.' }) : outOfReach();
        if (!isSubmitted(report.status)) throw new ConflictException({ code: 'NOT_SUBMITTED', message: 'This daily work status has not been submitted yet.' });
        const me = dir.names.get(auth.userId) ?? '';
        const now = new Date();
        const status: WorkReportStatus =
          input.action === 'REVIEWED' ? 'REVIEWED' : input.action === 'COMMENT' ? (report.status === 'REVIEWED' || report.status === 'CLARIFICATION_REQUIRED' ? (report.status as WorkReportStatus) : 'UNDER_REVIEW') : 'CLARIFICATION_REQUIRED';
        const saved = await tx.workReport.update({
          where: { id: reportId },
          data: { status, ...(input.action === 'REVIEWED' ? { reviewedAt: now, reviewedById: auth.userId } : {}) },
        });
        const body = input.body.trim();
        if (body || input.action === 'REVIEWED') await tx.workReportComment.create({ data: { tenantId: auth.tenantId, reportId, kind: input.action, body: body || '', authorId: auth.userId, version: report.version } });
        const link = `${LINK}/reports/${reportId}`;
        const day = dayLabel(report.day);
        const n =
          input.action === 'REVIEWED'
            ? { type: 'workpulse.reviewed', title: `${me} reviewed your daily work status for ${day}`, actionRequired: false }
            : input.action === 'COMMENT'
              ? { type: 'workpulse.comment', title: `${me} commented on your daily work status for ${day}`, actionRequired: false }
              : input.action === 'CORRECTION_REQUEST'
                ? { type: 'workpulse.correction_requested', title: `${me} asked you to correct your daily work status for ${day}`, actionRequired: true }
                : { type: 'workpulse.clarification_requested', title: `${me} asked for a clarification on your daily work status for ${day}`, actionRequired: true };
        await this.notifications.send(tx, auth.tenantId, [report.userId], { ...n, body: body || null, link, senderId: auth.userId, priority: n.actionRequired ? 'HIGH' : null });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: `workpulse.report_${input.action.toLowerCase()}`, entityType: 'work_report', entityId: reportId, metadata: { day: report.day, person: p.name, status }, meta });
        if (dir.pulse.email && n.actionRequired) mails = [{ to: await this.emailsOf(tx, [report.userId]), subject: `SampForce WorkPulse: ${n.title}`, text: `${n.title}.\n${body}\n\nOpen it in SampForce: ${link}` }];
        return this.detail(tx, dir, p, report.day, saved, now);
      })
      .then((d) => {
        this.deliver(auth.tenantId, mails);
        return d;
      });
  }

  /** The writer's answer to a clarification (or any note to the reviewers). */
  reply(auth: AuthContext, reportId: string, body: string, meta: RequestMeta): Promise<WorkReportDetail> {
    return this.prisma.run(auth, async (tx) => {
      await transactionLock(tx, `workreport:${reportId}`);
      const dir = await this.directory(tx, auth);
      const p = this.me(dir);
      const report = await tx.workReport.findFirst({ where: { tenantId: auth.tenantId, id: reportId } });
      if (!report) throw notFound();
      if (report.userId !== auth.userId) throw notYours();
      if (!isSubmitted(report.status)) throw new ConflictException({ code: 'NOT_SUBMITTED', message: 'This daily work status has not been submitted yet.' });
      await tx.workReportComment.create({ data: { tenantId: auth.tenantId, reportId, kind: 'REPLY', body, authorId: p.id, version: report.version } });
      const saved = report.status === 'CLARIFICATION_REQUIRED' ? await tx.workReport.update({ where: { id: reportId }, data: { status: 'UNDER_REVIEW' } }) : report;
      await this.notifications.send(tx, auth.tenantId, report.sentToIds.length ? report.sentToIds : reviewersOf(dir, p), {
        type: 'workpulse.clarification_answered',
        title: `${p.name} replied on the daily work status for ${dayLabel(report.day)}`,
        body,
        link: `${LINK}/reports/${reportId}`,
        senderId: p.id,
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: p.id, action: 'workpulse.report_replied', entityType: 'work_report', entityId: reportId, metadata: { day: report.day }, meta });
      return this.detail(tx, dir, p, report.day, saved);
    });
  }

  /** A report by id, for its writer and the people who may read it. */
  report(auth: AuthContext, reportId: string): Promise<WorkReportDetail> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const report = await tx.workReport.findFirst({ where: { tenantId: auth.tenantId, id: reportId } });
      if (!report) throw notFound();
      const p = dir.person(report.userId);
      if (!p || !canSee(dir, p)) throw notFound();
      return this.detail(tx, dir, p, report.day, report);
    });
  }

  /** A person's day (with or without a report), for the people who may read it. */
  personDay(auth: AuthContext, userId: string, day?: string): Promise<WorkReportDetail> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = dir.person(userId);
      if (!p || !canSee(dir, p)) throw outOfReach();
      const d = day && DAY_RE.test(day) ? day : this.todayOf(dir, p.id);
      const report = await tx.workReport.findUnique({ where: { tenantId_userId_day: { tenantId: auth.tenantId, userId, day: d } } });
      // Someone else's unsent draft stays private until it is submitted.
      const visible = report && (report.userId === auth.userId || isSubmitted(report.status)) ? report : null;
      const detail = await this.detail(tx, dir, p, d, visible);
      if (!visible && report && detail.state === 'PENDING') detail.state = 'IN_PROGRESS';
      return detail;
    });
  }

  // ───────────── Dashboard card ─────────────

  card(auth: AuthContext): Promise<WorkReminderCard> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = this.me(dir);
      const now = new Date();
      const day = this.todayOf(dir, p.id, now);
      const plan = planFor(dir, p, day);
      const [report, clarifications, awaiting] = await Promise.all([
        tx.workReport.findUnique({ where: { tenantId_userId_day: { tenantId: auth.tenantId, userId: p.id, day } } }),
        tx.workReport.count({ where: { tenantId: auth.tenantId, userId: p.id, status: 'CLARIFICATION_REQUIRED' } }),
        this.awaitingReview(tx, dir),
      ]);
      const activities = report ? await tx.workActivity.count({ where: { tenantId: auth.tenantId, reportId: report.id } }) : 0;
      const started = !!report && (activities > 0 || Object.keys(notesOf(report.notes)).length > 0);
      const sched = scheduleFor(dir, p);
      return {
        day,
        title: workReportTitle(day),
        workingDay: plan.working && !dir.superAdmins.includes(p.id),
        state: dayState(plan, report ? { status: report.status, started } : null, now, day, day),
        status: (report?.status as WorkReportStatus | undefined) ?? null,
        activities,
        deadline: plan.working ? sched.deadline : null,
        deadlineAt: plan.deadlineAt?.toISOString() ?? null,
        minutesLeft: plan.deadlineAt ? Math.round((plan.deadlineAt.getTime() - now.getTime()) / 60_000) : null,
        clarifications,
        awaitingReview: awaiting,
      };
    });
  }

  /** Sent reports of the people the caller reviews that wait for a review (any day). */
  async awaitingReview(tx: TenantTx, dir: PulseDirectory): Promise<number> {
    const ids = [...dir.people.values()].filter((p) => canReview(dir, p)).map((p) => p.id);
    if (!ids.length) return 0;
    return tx.workReport.count({ where: { tenantId: dir.org.root.node.tenantId, userId: { in: ids }, status: { in: ['SUBMITTED', 'AMENDMENT_SUBMITTED', 'UNDER_REVIEW'] } } });
  }

  // ───────────── Settings ─────────────

  settings(auth: AuthContext): Promise<WorkSettingsView> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = dir.person(auth.userId);
      const today = localDay(new Date(), dir.orgTimeZone);
      const [categories, exceptionRows, teamRows, emailAvailable] = await Promise.all([
        loadCategories(tx, auth.tenantId),
        tx.workPulseException.findMany({ where: { tenantId: auth.tenantId, removedAt: null, toDay: { gte: addDaysStr(today, -31) } }, orderBy: { fromDay: 'asc' }, take: 500 }),
        tx.workPulseTeamSchedule.findMany({ where: { tenantId: auth.tenantId } }),
        this.mailer.configuredFor(auth.tenantId),
      ]);
      const exceptions: WorkExceptionRow[] = exceptionRows
        .filter((e) => {
          const who = dir.person(e.userId);
          return who && canSee(dir, who);
        })
        .map((e) => ({ id: e.id, person: { id: e.userId, name: dir.names.get(e.userId) ?? '—' }, kind: e.kind as WorkExceptionRow['kind'], from: e.fromDay, to: e.toDay, note: e.note, setBy: e.setById ? { id: e.setById, name: dir.names.get(e.setById) ?? '—' } : null, createdAt: e.createdAt.toISOString() }));
      const myTeamNode = dir.me.level === 'MANAGER' ? dir.me.node.id : null;
      const ownTeam = myTeamNode ? teamRows.find((t) => t.workspaceNodeId === myTeamNode) : undefined;
      const teams = dir.isSuper
        ? teamRows.flatMap((t) => {
            const node = dir.org.byId.get(t.workspaceNodeId);
            const s = (t.schedule ?? null) as WorkSchedule | null;
            const head = [...dir.people.values()].find((x) => x.node.node.id === t.workspaceNodeId);
            return node && s ? [{ manager: { id: head?.id ?? t.workspaceNodeId, name: head?.name ?? node.node.name }, workspace: node.node.name, schedule: s }] : [];
          })
        : [];
      return {
        policy: dir.pulse,
        team: myTeamNode ? { schedule: (ownTeam?.schedule as WorkSchedule | undefined) ?? null, editable: dir.pulse.managersSetTeamSchedule } : null,
        teams,
        mine: scheduleFor(dir, p),
        timeZone: timeZoneOf(dir, auth.userId),
        categories,
        exceptions,
        people: [...dir.people.values()].filter((x) => canSetException(dir, x)).map((x) => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name)),
        canEditPolicy: dir.isSuper,
        canSetExceptions: dir.isSuper || (dir.pulse.managersSetExceptions && dir.me.level === 'MANAGER'),
        emailAvailable,
      };
    });
  }

  savePolicy(auth: AuthContext, policy: WorkPolicy, meta: RequestMeta): Promise<WorkSettingsView> {
    return this.prisma
      .run(auth, async (tx) => {
        const dir = await this.directory(tx, auth);
        if (!dir.isSuper) throw new HierarchyError('SUPER_ONLY', 'Only the Super Workspace can change the organisation’s WorkPulse settings.');
        const holidays = [...new Map(policy.holidays.map((h) => [h.date, h])).values()].sort((a, b) => a.date.localeCompare(b.date));
        const clean = { ...policy, holidays, schedule: { ...policy.schedule, workingDays: [...new Set(policy.schedule.workingDays)].sort(), reminders: [...new Set(policy.schedule.reminders)].sort() } };
        await tx.workPulsePolicy.upsert({ where: { tenantId: auth.tenantId }, create: { tenantId: auth.tenantId, policy: clean, updatedById: auth.userId }, update: { policy: clean, updatedById: auth.userId } });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'workpulse.settings_changed', entityType: 'workpulse_policy', entityId: auth.tenantId, metadata: { schedule: clean.schedule, holidays: holidays.length, reminders: clean.reminders }, meta });
      })
      .then(() => this.settings(auth));
  }

  saveTeamSchedule(auth: AuthContext, schedule: WorkSchedule | null, meta: RequestMeta): Promise<WorkSettingsView> {
    return this.prisma
      .run(auth, async (tx) => {
        const dir = await this.directory(tx, auth);
        if (dir.me.level !== 'MANAGER') throw new HierarchyError('MANAGERS_ONLY', 'Only a Manager Workspace sets its own team’s hours.');
        if (!dir.pulse.managersSetTeamSchedule) throw new HierarchyError('MANAGERS_NOT_ALLOWED', 'The Super Workspace has not allowed managers to do this.');
        const node = dir.me.node.id;
        if (schedule) {
          const clean = { ...schedule, workingDays: [...new Set(schedule.workingDays)].sort(), reminders: [...new Set(schedule.reminders)].sort() };
          await tx.workPulseTeamSchedule.upsert({ where: { tenantId_workspaceNodeId: { tenantId: auth.tenantId, workspaceNodeId: node } }, create: { tenantId: auth.tenantId, workspaceNodeId: node, schedule: clean, updatedById: auth.userId }, update: { schedule: clean, updatedById: auth.userId } });
        } else {
          await tx.workPulseTeamSchedule.deleteMany({ where: { tenantId: auth.tenantId, workspaceNodeId: node } });
        }
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'workpulse.team_schedule_changed', entityType: 'workspace', entityId: node, metadata: { schedule }, meta });
      })
      .then(() => this.settings(auth));
  }

  addException(auth: AuthContext, input: WorkExceptionInput & { note: string | null }, meta: RequestMeta): Promise<WorkExceptionRow> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const p = dir.person(input.userId);
      if (!p || !canSetException(dir, p)) {
        if (p && dir.me.level === 'MANAGER' && canReview(dir, p) && !dir.pulse.managersSetExceptions) throw new HierarchyError('MANAGERS_NOT_ALLOWED', 'The Super Workspace has not allowed managers to do this.');
        throw outOfReach();
      }
      const days = (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / 86_400_000;
      if (days > 366) throw new BadRequestException({ code: 'RANGE_TOO_LONG', message: 'An exception can cover up to a year.' });
      const row = await tx.workPulseException.create({ data: { tenantId: auth.tenantId, userId: p.id, kind: input.kind, fromDay: input.from, toDay: input.to, note: input.note, setById: auth.userId } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'workpulse.exception_added', entityType: 'workpulse_exception', entityId: row.id, metadata: { person: p.name, kind: input.kind, from: input.from, to: input.to }, meta });
      await this.notifications.send(tx, auth.tenantId, [p.id], {
        type: 'workpulse.exception',
        title: input.from === input.to ? `No daily work status is expected from you on ${dayLabel(input.from)}` : `No daily work status is expected from you from ${dayLabel(input.from)} to ${dayLabel(input.to)}`,
        body: input.note,
        link: LINK,
        senderId: auth.userId,
      });
      return { id: row.id, person: { id: p.id, name: p.name }, kind: input.kind, from: input.from, to: input.to, note: input.note, setBy: { id: auth.userId, name: dir.names.get(auth.userId) ?? '—' }, createdAt: row.createdAt.toISOString() };
    });
  }

  removeException(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.directory(tx, auth);
      const row = await tx.workPulseException.findFirst({ where: { tenantId: auth.tenantId, id, removedAt: null } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Exception not found.' });
      const p = dir.person(row.userId);
      if (!p || !canSetException(dir, p)) throw outOfReach();
      await tx.workPulseException.update({ where: { id }, data: { removedAt: new Date() } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'workpulse.exception_removed', entityType: 'workpulse_exception', entityId: id, metadata: { person: p.name, kind: row.kind, from: row.fromDay, to: row.toDay }, meta });
    });
  }

  // ───────────── Categories (also listed in Master Data) ─────────────

  categories(auth: AuthContext): Promise<PulseCategory[]> {
    return this.prisma.run(auth, (tx) => loadCategories(tx, auth.tenantId));
  }

  private async superOnly(tx: TenantTx, auth: AuthContext): Promise<PulseDirectory> {
    const dir = await this.directory(tx, auth);
    if (!dir.isSuper) throw new HierarchyError('SUPER_ONLY', 'Only the Super Workspace can change the activity categories.');
    return dir;
  }

  createCategory(auth: AuthContext, input: Required<WorkCategoryCreateInput>, meta: RequestMeta): Promise<PulseCategory> {
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const all = await loadCategories(tx, auth.tenantId);
      if (all.some((c) => c.label.trim().toLowerCase() === input.label.trim().toLowerCase())) throw new ConflictException({ code: 'DUPLICATE', message: 'There is already a category with this name.' });
      if (all.filter((c) => !c.builtIn).length >= 100) throw new BadRequestException({ code: 'TOO_MANY', message: 'An organisation can add up to 100 categories.' });
      const slug = input.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'category';
      const key = `c_${slug}_${randomBytes(3).toString('hex')}`;
      const row = await tx.workPulseCategory.create({ data: { tenantId: auth.tenantId, key, label: input.label.trim(), group: input.group, kind: input.kind, colour: input.colour, builtIn: false, position: 1000 + all.length } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'workpulse.category_added', entityType: 'workpulse_category', entityId: row.id, metadata: { label: row.label, kind: row.kind }, meta });
      return { key, label: row.label, group: input.group, kind: input.kind, colour: input.colour, builtIn: false, hidden: false };
    });
  }

  updateCategory(auth: AuthContext, key: string, input: WorkCategoryUpdateInput, meta: RequestMeta): Promise<PulseCategory> {
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const all = await loadCategories(tx, auth.tenantId);
      const cat = all.find((c) => c.key === key);
      if (!cat) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Category not found.' });
      if (input.label && all.some((c) => c.key !== key && c.label.trim().toLowerCase() === input.label!.trim().toLowerCase())) throw new ConflictException({ code: 'DUPLICATE', message: 'There is already a category with this name.' });
      // A built-in category's kind never changes (the summaries count by it); its group stays too.
      const next = { label: input.label?.trim() ?? cat.label, colour: input.colour ?? cat.colour, hidden: input.hidden ?? cat.hidden, group: cat.builtIn ? cat.group : (input.group ?? cat.group) };
      await tx.workPulseCategory.upsert({
        where: { tenantId_key: { tenantId: auth.tenantId, key } },
        create: { tenantId: auth.tenantId, key, label: next.label, group: next.group, kind: cat.kind, colour: next.colour, hidden: next.hidden, builtIn: cat.builtIn },
        update: { label: next.label, colour: next.colour, hidden: next.hidden, group: next.group },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'workpulse.category_changed', entityType: 'workpulse_category', entityId: key, metadata: { ...next }, meta });
      return { ...cat, ...next };
    });
  }

  /** For the views service: the person's team node, exported so both agree. */
  teamNode(dir: PulseDirectory, p: Person): string | null {
    return teamNodeOf(dir, p);
  }

  staff(p: Person): StaffCard {
    return cardOf(p);
  }
}

function addDaysStr(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** "09 December 2026" (English; notifications are translated when read). */
export function dayLabel(day: string): string {
  return workReportTitle(day).replace(/^Daily Work Status – /, '');
}
