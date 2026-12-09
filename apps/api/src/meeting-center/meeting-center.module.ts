import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AutomationModule } from '../automation/automation.module';
import { ClientWorkspaceModule } from '../client-workspace/client-workspace.module';
import { CommSettingsModule } from '../communication-settings/comm-settings.module';
import { NotificationsService } from '../notifications/notifications.service';
import { MeetingCenterController } from './meeting-center.controller';
import { MeetingCenterService } from './meeting-center.service';
import { MeetingEmailService } from './meeting-email.service';
import { MeetingMomService } from './meeting-mom.service';

/** Meetings (ADR 0146): calendar, meeting records, MOM. Shares the meeting record and SampConnect sender with Client Workspace. */
@Module({
  imports: [ClientWorkspaceModule, AiModule, AutomationModule, CommSettingsModule],
  controllers: [MeetingCenterController],
  providers: [MeetingCenterService, MeetingMomService, MeetingEmailService, NotificationsService],
})
export class MeetingCenterModule {}
