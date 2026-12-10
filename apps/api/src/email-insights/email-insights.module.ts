import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { EmailInsightsController, EmailInsightsTrackingController } from './email-insights.controller';
import { EmailInsightsService } from './email-insights.service';
import { InsightsReportsService } from './insights-reports.service';

/**
 * ADR 0115: Email Insights. The tracker itself (EmailTracker) lives with the senders in AutomationModule, because
 * every send goes through it; this module adds the reports and the public tracking endpoints.
 */
@Module({
  imports: [AutomationModule],
  controllers: [EmailInsightsController, EmailInsightsTrackingController],
  providers: [EmailInsightsService, InsightsReportsService],
  exports: [EmailInsightsService, InsightsReportsService],
})
export class EmailInsightsModule {}
