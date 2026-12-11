import { Module } from '@nestjs/common';
import { GeoModule } from '../geo/geo.module';
import { NotificationsService } from '../notifications/notifications.service';
import { MasterApprovalsService } from './master-approvals.service';
import { MasterDataController } from './master-data.controller';
import { MasterDataService } from './master-data.service';
import { MasterExportService } from './master-export.service';
import { MasterGeoService } from './master-geo.service';

/**
 * ADR 0128: Master Data lists, their import and export. ADR 0151: geography from the bundled data, one Designation
 * list, approvals for new industries, departments and designations, matching, merging.
 */
@Module({
  imports: [GeoModule],
  controllers: [MasterDataController],
  providers: [MasterDataService, MasterExportService, MasterApprovalsService, MasterGeoService, NotificationsService],
  exports: [MasterDataService, MasterApprovalsService],
})
export class MasterDataModule {}
