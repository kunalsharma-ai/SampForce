import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { CommSettingsModule } from '../communication-settings/comm-settings.module';
import { CrmModule } from '../crm/crm.module';
import { MasterDataModule } from '../master-data/master-data.module';
import { CampaignSender } from './campaign-sender.service';
import { EmailCampaignsController } from './email-campaigns.controller';
import { EmailCampaignsService } from './email-campaigns.service';

/** Email campaigns in batches (ADR 0132). CampaignSender is exported for the worker loop. */
@Module({
  imports: [AutomationModule, CrmModule, CommSettingsModule, MasterDataModule],
  controllers: [EmailCampaignsController],
  providers: [EmailCampaignsService, CampaignSender],
  exports: [CampaignSender, EmailCampaignsService],
})
export class EmailCampaignsModule {}
