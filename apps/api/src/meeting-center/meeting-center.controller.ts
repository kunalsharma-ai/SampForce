import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  meetingCalendarQuerySchema,
  meetingConflictQuerySchema,
  meetingCreateSchema,
  meetingListQuerySchema,
  meetingRescheduleSchema,
  meetingStatusSchema,
  meetingSyncLogQuerySchema,
  meetingUpdateSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { MeetingCenterService } from './meeting-center.service';

const uuid = new ParseUUIDPipe();

/** Meetings (ADR 0146): the team's meeting calendar on the one meeting record shared with Client Workspace and SampConnect. */
@Controller('meeting-center')
export class MeetingCenterController {
  constructor(private readonly meetings: MeetingCenterService) {}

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
}
