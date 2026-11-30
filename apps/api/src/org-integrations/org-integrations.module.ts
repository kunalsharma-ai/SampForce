import { Module } from '@nestjs/common';
import { OrgIntegrationsController } from './org-integrations.controller';
import { OrgIntegrationsService } from './org-integrations.service';
import { IntegrationRunner } from './runner';

/** API & Integrations (ADR 0104): the catalogue, an organisation's own connections and their tests. */
@Module({ controllers: [OrgIntegrationsController], providers: [OrgIntegrationsService, IntegrationRunner], exports: [OrgIntegrationsService, IntegrationRunner] })
export class OrgIntegrationsModule {}
