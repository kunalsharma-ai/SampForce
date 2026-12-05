import { MobileModule } from '../mobile/mobile.module';
import { Module } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { AvailabilityController } from './availability.controller';
import { AvailabilityService } from './availability.service';

@Module({
  imports: [MobileModule],
  controllers: [AvailabilityController],
  providers: [AvailabilityService, NotificationsService],
  exports: [AvailabilityService],
})
export class AvailabilityModule {}
