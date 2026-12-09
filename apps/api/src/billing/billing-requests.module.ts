import { Module } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { ConsoleNotificationsModule } from '../operator/console-notifications.module';
import { OperatorModule } from '../operator/operator.module';
import { BillingDashboardService } from './billing-dashboard.service';
import { BillingModule } from './billing.module';
import { BillingRequestsController, ConsoleBillingController } from './billing-requests.controller';
import { BillingRequestsService } from './billing-requests.service';
import { BillingSettingsService } from './billing-settings.service';
import { UsageLimitsBridge } from './usage-bridge';

/** Billing dashboard, billing requests, quotations and verified payments (ADR 0141). */
@Module({
  imports: [BillingModule, ConsoleNotificationsModule, OperatorModule],
  controllers: [BillingRequestsController, ConsoleBillingController],
  providers: [BillingRequestsService, BillingDashboardService, BillingSettingsService, UsageLimitsBridge, NotificationsService],
})
export class BillingRequestsModule {}
