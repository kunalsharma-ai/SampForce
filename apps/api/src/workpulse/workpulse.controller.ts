import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  type WorkActivityInput,
  workAmendRequestSchema,
  type WorkAmendRequest,
  type WorkCategoryCreateInput,
  workCategoryCreateSchema,
  type WorkCategoryUpdateInput,
  workCategoryUpdateSchema,
  workExceptionSchema,
  type WorkHistoryQuery,
  workHistoryQuerySchema,
  type WorkPolicy,
  workPolicySchema,
  workReplySchema,
  workReportSaveSchema,
  type WorkReportSaveInput,
  type WorkReviewInput,
  workReviewSchema,
  workTeamScheduleSchema,
  type WorkSchedule,
  WORK_NOTE_SECTIONS,
  WORK_NOTE_SECTION_LABEL,
  WORK_REPORT_STATUS_LABEL,
} from '@dealflow/types';
import { featureNotIncluded, hasFeature } from '../billing/entitlements';
import { Auth, type AuthContext, Meta, type RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { NoPasswordConfirmation } from '../common/password-confirmation';
import { localize, tr } from '../common/request-language';
import { ZodPipe } from '../common/zod.pipe';
import { toWorkbook } from '../crm/company-export.service';
import { fileFrom, readUpload, sendFile } from '../portal/portal-documents';
import { renderWorkPulsePdf } from './pdf';
import { WorkPulseViewsService } from './views.service';
import { WorkPulseService } from './workpulse.service';

const uuid = new ParseUUIDPipe();
const dayQuery = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * WorkPulse – Daily Work Status (ADR 0126). Everyone in an organisation writes their own daily status; what they may
 * read of others follows the reporting hierarchy, which the services check on every call.
 */
@Controller('workpulse')
export class WorkPulseController {
  constructor(
    private readonly pulse: WorkPulseService,
    private readonly views: WorkPulseViewsService,
    private readonly prisma: PrismaService,
  ) {}

  /** The dashboard card: today's report against the deadline, and reviews waiting. */
  @Get('card')
  card(@Auth() auth: AuthContext) {
    return this.pulse.card(auth);
  }

  @Get('overview')
  overview(@Auth() auth: AuthContext, @Query('day', new ZodPipe(dayQuery)) day?: string) {
    return this.views.overview(auth, day);
  }

  /** Sent reports waiting for the caller's review. */
  @Get('inbox')
  inbox(@Auth() auth: AuthContext) {
    return this.views.inbox(auth);
  }

  // ── The caller's own day ──

  @Get('my')
  my(@Auth() auth: AuthContext, @Query('day', new ZodPipe(dayQuery)) day?: string) {
    return this.pulse.myDay(auth, day);
  }

  @Put('my/notes')
  saveNotes(@Auth() auth: AuthContext, @Body(new ZodPipe(workReportSaveSchema)) body: WorkReportSaveInput, @Query('day', new ZodPipe(dayQuery)) day?: string) {
    return this.pulse.saveNotes(auth, day, body.notes);
  }

  @Post('my/activities')
  addActivity(@Auth() auth: AuthContext, @Body() body: WorkActivityInput, @Query('day', new ZodPipe(dayQuery)) day?: string) {
    return this.pulse.addActivity(auth, day, body);
  }

  @Patch('activities/:id')
  updateActivity(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body() body: WorkActivityInput) {
    return this.pulse.updateActivity(auth, id, body);
  }

  @Delete('activities/:id')
  @NoPasswordConfirmation('Removes an activity from your own unsubmitted draft')
  removeActivity(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.pulse.removeActivity(auth, id);
  }

  @Post('activities/:id/files')
  async attach(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query('name') name: string | undefined, @Req() req: Request) {
    return this.pulse.attach(auth, id, fileFrom(req, name, await readUpload(req)));
  }

  @Delete('files/:id')
  @NoPasswordConfirmation('Removes a file from your own unsubmitted draft')
  @HttpCode(204)
  removeFile(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.pulse.removeAttachment(auth, id);
  }

  @Get('files/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    sendFile(res, await this.pulse.download(auth, id));
  }

  // ── Reports ──

  @Get('reports/:id')
  report(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.pulse.report(auth, id);
  }

  @Post('reports/:id/submit')
  @HttpCode(200)
  submit(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.pulse.submit(auth, id, meta);
  }

  @Post('reports/:id/amend')
  @HttpCode(200)
  amend(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(workAmendRequestSchema)) body: WorkAmendRequest, @Meta() meta: RequestMeta) {
    return this.pulse.amend(auth, id, body as Parameters<WorkPulseService['amend']>[2], meta);
  }

  @Post('reports/:id/review')
  @HttpCode(200)
  review(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(workReviewSchema)) body: WorkReviewInput, @Meta() meta: RequestMeta) {
    return this.pulse.review(auth, id, body as Required<WorkReviewInput>, meta);
  }

  @Post('reports/:id/reply')
  @HttpCode(200)
  reply(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(workReplySchema)) body: { body: string }, @Meta() meta: RequestMeta) {
    return this.pulse.reply(auth, id, body.body, meta);
  }

  @Get('people/:userId')
  person(@Auth() auth: AuthContext, @Param('userId', uuid) userId: string, @Query('day', new ZodPipe(dayQuery)) day?: string) {
    return this.pulse.personDay(auth, userId, day);
  }

  // ── History, calendar, analytics, exports ──

  @Get('history')
  history(@Auth() auth: AuthContext, @Query(new ZodPipe(workHistoryQuerySchema)) q: WorkHistoryQuery) {
    return this.views.history(auth, q);
  }

  @Get('calendar')
  calendar(@Auth() auth: AuthContext, @Query(new ZodPipe(workHistoryQuerySchema)) q: WorkHistoryQuery) {
    return this.views.calendar(auth, q);
  }

  @Get('analytics')
  analytics(@Auth() auth: AuthContext, @Query(new ZodPipe(workHistoryQuerySchema)) q: WorkHistoryQuery) {
    return this.views.analytics(auth, q);
  }

  @Get('export.pdf')
  async pdf(@Auth() auth: AuthContext, @Query(new ZodPipe(workHistoryQuerySchema)) q: WorkHistoryQuery, @Res() res: Response): Promise<void> {
    const data = await this.views.exportData(auth, q);
    const logo = await this.prisma.run(auth, (tx) => tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { logoData: true, logoContentType: true } }));
    const pdf = await renderWorkPulsePdf({ ...data, logo: logo?.logoData && logo.logoContentType ? { data: Buffer.from(logo.logoData), contentType: logo.logoContentType } : null });
    const who = data.person ? slug(data.person.name) : 'team';
    res.setHeader('content-type', 'application/pdf');
    res.setHeader('content-disposition', `attachment; filename="work-status-${who}-${data.from}${data.to !== data.from ? `-to-${data.to}` : ''}.pdf"`);
    res.setHeader('cache-control', 'private, no-store');
    res.send(pdf);
  }

  @Get('export.xlsx')
  async xlsx(@Auth() auth: AuthContext, @Query(new ZodPipe(workHistoryQuerySchema)) q: WorkHistoryQuery, @Res() res: Response): Promise<void> {
    if (!(await this.prisma.run(auth, (tx) => hasFeature(tx, auth.tenantId, 'excel_export')))) throw featureNotIncluded('excel_export');
    const data = await this.views.exportData(auth, q);
    const reportRows = data.reports.map((r) => [
      r.header.day,
      r.header.person.name,
      r.header.person.employeeCode ?? '',
      r.header.person.department ?? '',
      r.header.person.designation ?? '',
      r.header.person.managers.map((m) => m.name).join(', '),
      tr(WORK_REPORT_STATUS_LABEL[r.status]),
      r.firstSubmittedAt ? new Date(r.firstSubmittedAt) : null,
      r.version,
      r.counts.activities,
      r.counts.calls,
      r.counts.meetings,
      r.counts.offsite,
      r.counts.followUps,
      r.reviewedBy?.name ?? '',
      ...WORK_NOTE_SECTIONS.map((s) => r.notes[s] ?? ''),
    ]);
    const activityRows = data.reports.flatMap((r) =>
      r.activities.map((a) => [
        a.activityDate,
        r.header.person.name,
        a.title,
        localize(a.category.label),
        a.startTime ?? '',
        a.endTime ?? '',
        a.company?.name ?? '',
        a.contact?.name ?? '',
        a.contactNumber ?? '',
        a.location ?? '',
        a.address ?? '',
        a.purpose ?? '',
        a.description ?? '',
        a.outcome ?? '',
        a.durationMinutes,
        a.followUpRequired ? tr('Yes') : tr('No'),
        a.followUpDate ?? '',
        a.target?.label ?? '',
        a.targetQuantity,
        a.remarks ?? '',
      ]),
    );
    const commentRows = data.reports.flatMap((r) => r.comments.map((c) => [r.header.day, r.header.person.name, c.author.name, c.kind, c.body, new Date(c.createdAt)]));
    const book = await toWorkbook([
      {
        name: tr('Daily reports'),
        headers: [tr('Date'), tr('Employee Name'), tr('Employee ID'), tr('Department'), tr('Designation'), tr('Reporting Manager'), tr('Status'), tr('Submitted'), tr('Version'), tr('Activities'), tr('Calls'), tr('Meetings'), tr('Off-site'), tr('Follow-ups'), tr('Reviewed by'), ...WORK_NOTE_SECTIONS.map((s) => tr(WORK_NOTE_SECTION_LABEL[s]))],
        rows: reportRows,
      },
      {
        name: tr('Activities'),
        headers: [tr('Date'), tr('Employee Name'), tr('Activity Title'), tr('Activity Category'), tr('Start Time'), tr('End Time'), tr('Company'), tr('Contact Person'), tr('Contact Number'), tr('Location'), tr('Address'), tr('Purpose'), tr('Description'), tr('Outcome'), tr('Call Duration'), tr('Follow-up Required'), tr('Next Follow-up'), tr('Linked target'), tr('Reported'), tr('Remarks')],
        rows: activityRows,
      },
      { name: tr('Manager Comments'), headers: [tr('Date'), tr('Employee Name'), tr('Author'), tr('Type'), tr('Comment'), tr('Created')], rows: commentRows },
    ]);
    const who = data.person ? slug(data.person.name) : 'team';
    res.setHeader('content-type', XLSX_TYPE);
    res.setHeader('content-disposition', `attachment; filename="work-status-${who}-${data.from}-to-${data.to}.xlsx"`);
    res.setHeader('cache-control', 'private, no-store');
    res.send(book);
  }

  // ── Settings ──

  @Get('settings')
  settings(@Auth() auth: AuthContext) {
    return this.pulse.settings(auth);
  }

  @Put('settings/policy')
  savePolicy(@Auth() auth: AuthContext, @Body(new ZodPipe(workPolicySchema)) body: WorkPolicy, @Meta() meta: RequestMeta) {
    return this.pulse.savePolicy(auth, body, meta);
  }

  @Put('settings/team')
  saveTeam(@Auth() auth: AuthContext, @Body(new ZodPipe(workTeamScheduleSchema)) body: { schedule: WorkSchedule | null }, @Meta() meta: RequestMeta) {
    return this.pulse.saveTeamSchedule(auth, body.schedule, meta);
  }

  @Post('exceptions')
  addException(@Auth() auth: AuthContext, @Body(new ZodPipe(workExceptionSchema)) body: z.infer<typeof workExceptionSchema>, @Meta() meta: RequestMeta) {
    return this.pulse.addException(auth, body, meta);
  }

  @Delete('exceptions/:id')
  @NoPasswordConfirmation('Removes a leave entry; nothing stored is lost and it can be added again')
  @HttpCode(204)
  removeException(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.pulse.removeException(auth, id, meta);
  }

  @Get('categories')
  categories(@Auth() auth: AuthContext) {
    return this.pulse.categories(auth);
  }

  @Post('categories')
  createCategory(@Auth() auth: AuthContext, @Body(new ZodPipe(workCategoryCreateSchema)) body: WorkCategoryCreateInput, @Meta() meta: RequestMeta) {
    return this.pulse.createCategory(auth, body as Required<WorkCategoryCreateInput>, meta);
  }

  @Patch('categories/:key')
  updateCategory(@Auth() auth: AuthContext, @Param('key') key: string, @Body(new ZodPipe(workCategoryUpdateSchema)) body: WorkCategoryUpdateInput, @Meta() meta: RequestMeta) {
    return this.pulse.updateCategory(auth, key.slice(0, 80), body, meta);
  }
}

function slug(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .slice(0, 40) || 'person'
  );
}
