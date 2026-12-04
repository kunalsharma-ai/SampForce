import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module';
import { CompanyDiscoveryController } from './company-discovery.controller';
import { CompanyDiscoveryService } from './company-discovery.service';

/** ADR 0119: Company Discovery. Free public sources only, rule-based, no AI. */
@Module({
  imports: [CrmModule],
  controllers: [CompanyDiscoveryController],
  providers: [CompanyDiscoveryService],
  exports: [CompanyDiscoveryService],
})
export class CompanyDiscoveryModule {}
