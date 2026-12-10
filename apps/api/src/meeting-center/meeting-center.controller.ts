import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  meetingCalendarQuerySchema,
  meetingConflictQuerySchema,
  meetingCreateSchema,
  meetingListQuerySchema,
  meetingRescheduleSchema,
  meetingStatusSchema,
  meetingSyncLogQuerySchema,
  momEmailSchema,
  momOrganiseSchema,
  momSaveSchema,
  momVersionQuerySchema,
  meetingUpdateSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { NoPasswordConfirmation } from '../common/password-confirmation/password-confirmation.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { MeetingCenterService } from './meeting-center.service';
import { MeetingEmailService } from './meeting-email.service';
import { MeetingMomService } from './meeting-mom.service';

const uuid = new ParseUUIDPipe();

/** Meetings (ADR 0146): the team's meeting calendar on the one meeting record shared with Client Workspace and SampConnect. */
@Controller('meeting-center')
export class MeetingCenterController {
  constructor(
    private readonly meetings: MeetingCenterService,
    private readonly moms: MeetingMomService,
    private readonly emails: MeetingEmailService,
  ) {}

  @Get('overview')
  @RequirePermissions('activities:read')
  overview(@Auth() auth: AuthContext) {
    return this.meetings.overview(auth);
  }

  @Get('calendar')
  @RequirePermissions('activities:read')
  calendar(@Auth() auth: AuthContext, @Query(new ZodPipe(meetingCalendarQuerySchema)) q: z.output<typeof meetingCalendarQuerySchema>) {
    return this.meetings.calendarView(auth, q);
  }

  @Get()
  @RequirePermissions('activities:read')
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(meetingListQuerySchema)) q: z.output<typeof meetingListQuerySchema>) {
    return this.meetings.list(auth, q);
  }

  /** Read-only: what a time clashes with. A POST only because the team list does not fit a query string. */
  @Post('conflicts')
  @HttpCode(200)
  @RequirePermissions('activities:read')
  conflicts(@Auth() auth: AuthContext, @Body(new ZodPipe(meetingConflictQuerySchema)) body: z.output<typeof meetingConflictQuerySchema>) {
    return this.meetings.conflicts(auth, body);
  }

  @Get('sync-log')
  @RequirePermissions('activities:read')
  syncLog(@Auth() auth: AuthContext, @Query(new ZodPipe(meetingSyncLogQuerySchema)) q: z.output<typeof meetingSyncLogQuerySchema>) {
    return this.meetings.syncLog(auth, q);
  }

  @Post('sync')
  @HttpCode(200)
  @RequirePermissions('activities:write')
  sync(@Auth() auth: AuthContext) {
    return this.meetings.syncNow(auth);
  }

  @Get(':id')
  @RequirePermissions('activities:read')
  get(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.meetings.get(auth, id);
  }

  @Post()
  @RequirePermissions('activities:write')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(meetingCreateSchema)) body: z.output<typeof meetingCreateSchema>, @Meta() meta: RequestMeta) {
    return this.meetings.create(auth, body, meta);
  }

  @Patch(':id')
  @RequirePermissions('activities:write')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(meetingUpdateSchema)) body: z.output<typeof meetingUpdateSchema>, @Meta() meta: RequestMeta) {
    return this.meetings.update(auth, id, body, meta);
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  @RequirePermissions('activities:write')
  reschedule(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(meetingRescheduleSchema)) body: z.output<typeof meetingRescheduleSchema>, @Meta() meta: RequestMeta) {
    return this.meetings.reschedule(auth, id, body, meta);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermissions('activities:write')
  status(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(meetingStatusSchema)) body: z.output<typeof meetingStatusSchema>, @Meta() meta: RequestMeta) {
    return this.meetings.setStatus(auth, id, body, meta);
  }

  // ─── Universal MOM ───

  @Get(':id/mom')
  @RequirePermissions('activities:read')
  mom(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.moms.get(auth, id);
  }

  @Put(':id/mom')
  @RequirePermissions('activities:write')
  saveMom(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(momSaveSchema)) body: z.output<typeof momSaveSchema>, @Meta() meta: RequestMeta) {
    return this.moms.save(auth, id, body, meta);
  }

  /** Sorts call notes into the MOM sections (rules, optionally AI quoting the notes). Saves nothing. */
  @Post(':id/mom/organise')
  @HttpCode(200)
  @RequirePermissions('activities:write')
  organise(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(momOrganiseSchema)) body: z.output<typeof momOrganiseSchema>) {
    return this.moms.organise(auth, id, body);
  }

  @Post(':id/mom/final')
  @HttpCode(200)
  @RequirePermissions('activities:write')
  finalMom(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.moms.finalize(auth, id, meta);
  }

  @Post(':id/mom/reopen')
  @HttpCode(200)
  @RequirePermissions('activities:write')
  reopenMom(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.moms.reopen(auth, id, meta);
  }

  @Get(':id/mom/preview')
  @RequirePermissions('activities:read')
  async previewMom(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(momVersionQuerySchema)) q: z.output<typeof momVersionQuerySchema>) {
    return { html: await this.moms.html(auth, id, q.version) };
  }

  @Get(':id/mom/pdf')
  @RequirePermissions('activities:read')
  async momPdf(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(momVersionQuerySchema)) q: z.output<typeof momVersionQuerySchema>, @Res() res: Response) {
    const file = await this.moms.pdf(auth, id, q.version);
    res.setHeader('content-type', 'application/pdf');
    res.setHeader('content-disposition', `attachment; filename="${file.name}"`);
    res.setHeader('cache-control', 'no-store');
    res.end(file.data);
  }

  // ───────────── Sending the MOM to the client ─────────────

  @Get(':id/mom/email-defaults')
  @RequirePermissions('activities:read')
  momEmailDefaults(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.emails.defaults(auth, id);
  }

  @Get(':id/mom/emails')
  @RequirePermissions('activities:read')
  momEmails(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.emails.list(auth, id);
  }

  @Post(':id/mom/emails')
  @RequirePermissions('activities:write')
  createMomEmail(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(momEmailSchema)) body: z.output<typeof momEmailSchema>, @Meta() meta: RequestMeta) {
    return this.emails.create(auth, id, body, meta);
  }

  @Put(':id/mom/emails/:emailId')
  @RequirePermissions('activities:write')
  updateMomEmail(
    @Auth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('emailId', uuid) emailId: string,
    @Body(new ZodPipe(momEmailSchema)) body: z.output<typeof momEmailSchema>,
    @Meta() meta: RequestMeta,
  ) {
    return this.emails.update(auth, id, emailId, body, meta);
  }

  @Post(':id/mom/emails/:emailId/send')
  @HttpCode(200)
  @RequirePermissions('activities:write')
  sendMomEmail(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('emailId', uuid) emailId: string, @Meta() meta: RequestMeta) {
    return this.emails.send(auth, id, emailId, meta);
  }

  @Delete(':id/mom/emails/:emailId')
  @HttpCode(204)
  @NoPasswordConfirmation('Deletes an unsent MOM email draft (a sent email cannot be deleted); nothing worth a password is lost')
  @RequirePermissions('activities:write')
  async deleteMomEmail(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('emailId', uuid) emailId: string) {
    await this.emails.remove(auth, id, emailId);
  }
}
