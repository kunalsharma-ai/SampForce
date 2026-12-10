import { Module } from '@nestjs/common';
import { MasterDataModule } from '../master-data/master-data.module';
import { MarketSphereController } from './market-sphere.controller';
import { MarketSphereService } from './market-sphere.service';

/** ADR 0136: MarketSphere, Industry → Department → Job title intelligence over the CRM's contacts. */
@Module({ imports: [MasterDataModule], controllers: [MarketSphereController], providers: [MarketSphereService] })
export class MarketSphereModule {}
