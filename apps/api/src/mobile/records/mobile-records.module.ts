import { Module } from '@nestjs/common';
import { AnnouncementsModule } from '../../announcements/announcements.module';
import { CrmModule } from '../../crm/crm.module';
import { EmailVerifierModule } from '../../email-verifier/email-verifier.module';
import { WorkspaceWorkModule } from '../../workspace-work/workspace-work.module';
import { MobileDashboardController } from '../dashboard/mobile-dashboard.controller';
import { MobileDashboardService } from '../dashboard/mobile-dashboard.service';
import { MobileInsightsController } from '../insights/mobile-insights.controller';
import { MobileInsightsService } from '../insights/mobile-insights.service';
import { MobileModule } from '../mobile.module';
import { MobileRecordsController } from './mobile-records.controller';
import { MobileRecordsService } from './mobile-records.service';

/** Records (M4) and the home screen's figures and targets (M5) on the phone (ADR 0072). */
@Module({
  imports: [CrmModule, EmailVerifierModule, MobileModule, WorkspaceWorkModule, AnnouncementsModule],
  controllers: [MobileRecordsController, MobileDashboardController, MobileInsightsController],
  providers: [MobileRecordsService, MobileDashboardService, MobileInsightsService],
})
export class MobileRecordsModule {}
