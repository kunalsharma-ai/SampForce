import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ClientWorkspaceModule } from '../client-workspace/client-workspace.module';
import { NotificationsService } from '../notifications/notifications.service';
import { MeetingCenterController } from './meeting-center.controller';
import { MeetingCenterService } from './meeting-center.service';
import { MeetingMomService } from './meeting-mom.service';

/** Meetings (ADR 0146): calendar, meeting records, MOM. Shares the meeting record and SampConnect sender with Client Workspace. */
@Module({
  imports: [ClientWorkspaceModule, AiModule],
  controllers: [MeetingCenterController],
  providers: [MeetingCenterService, MeetingMomService, NotificationsService],
})
export class MeetingCenterModule {}
