import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { CompanyOAuthService } from './company-oauth.service';
import { OrgIntegrationsController } from './org-integrations.controller';
import { OrgIntegrationsService } from './org-integrations.service';
import { IntegrationRunner } from './runner';

/** API & Integrations (ADR 0104): the catalogue, an organisation's own connections and their tests. */
@Module({ imports: [AutomationModule], controllers: [OrgIntegrationsController], providers: [OrgIntegrationsService, IntegrationRunner, CompanyOAuthService], exports: [OrgIntegrationsService, IntegrationRunner] })
export class OrgIntegrationsModule {}
