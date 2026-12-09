import { Module } from '@nestjs/common';
import { MasterDataController } from './master-data.controller';
import { MasterDataService } from './master-data.service';
import { MasterExportService } from './master-export.service';

/** ADR 0126: Master Data lists, their import and export, and (later parts) segmentation of companies and contacts. */
@Module({
  controllers: [MasterDataController],
  providers: [MasterDataService, MasterExportService],
  exports: [MasterDataService],
})
export class MasterDataModule {}
