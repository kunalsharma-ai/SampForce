import { Module } from '@nestjs/common';
import { ClientWorkspaceModule } from '../client-workspace/client-workspace.module';
import { NotificationsService } from '../notifications/notifications.service';
import { MeetingCenterController } from './meeting-center.controller';
import { MeetingCenterService } from './meeting-center.service';

/** Meetings (ADR 0146): calendar, meeting records, MOM. Shares the meeting record and SampConnect sender with Client Workspace. */
@Module({
  imports: [ClientWorkspaceModule],
  controllers: [MeetingCenterController],
  providers: [MeetingCenterService, NotificationsService],
})
export class MeetingCenterModule {}
