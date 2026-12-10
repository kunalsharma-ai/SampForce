import { Global, Module } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { WorkPulseRemindersService } from './reminders.service';
import { WorkPulseViewsService } from './views.service';
import { WorkPulseController } from './workpulse.controller';
import { WorkPulseService } from './workpulse.service';

/** WorkPulse – Daily Work Status (ADR 0126). Global, so the worker can run its reminder sweep. */
@Global()
@Module({
  controllers: [WorkPulseController],
  providers: [WorkPulseService, WorkPulseViewsService, WorkPulseRemindersService, NotificationsService],
  exports: [WorkPulseService, WorkPulseRemindersService],
})
export class WorkPulseModule {}
