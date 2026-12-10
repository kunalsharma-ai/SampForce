import { ConsoleIntegrationsController } from './console-integrations.controller';
import { ConsoleIntegrationsService } from './console-integrations.service';
import { CompanyClosureService } from '../tenants/company-closure.service';
import { GeoModule } from '../geo/geo.module';
import { ConsoleHealthController } from './console-health.controller';
import { ConsoleOverviewController } from './console-overview.controller';
import { ConsoleOverviewService } from './console-overview.service';
import { ConsoleHealthService } from './console-health.service';
import { ConsoleClientsListController } from './console-clients-list.controller';
import { ConsoleClientsListService } from './console-clients-list.service';
import { ConsoleClientsProfileController } from './console-clients-profile.controller';
import { ConsoleClientsProfileService } from './console-clients-profile.service';
import { ConsoleNotificationsController } from './console-notifications.controller';
import { ConsoleNotificationsModule } from './console-notifications.module';
import { ConsoleAuditController } from './console-audit.controller';
import { ConsoleAuditService } from './console-audit.service';
import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ConsoleWorkspacesController } from './console-workspaces.controller';
import { ConsoleWorkspacesService } from './console-workspaces.service';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { HunterClient } from '../finder/hunter';
import { DeepgramClient } from '../meetings/deepgram';
import { ApolloClient } from '../prospects/apollo';
import { ConnectionTests } from './connection-tests';
import { OperatorAdminController } from './operator-admin.controller';
import { OperatorAdminService } from './operator-admin.service';
import { OperatorGuard, OperatorTokens } from './operator-auth';
import { OperatorSecurityController } from './operator-security.controller';
import { OperatorSecurityService } from './operator-security.service';
import { OperatorSessions } from './operator-sessions';
import { OperatorController } from './operator.controller';
import { ConsoleService } from './console.service';
import { ConsoleShellService } from './console-shell.service';
import { OperatorService } from './operator.service';
import { WorkspaceRulesController } from './workspace-rules.controller';
import { ConsoleUsageController } from './console-usage.controller';
import { ConsoleUsageService } from './console-usage.service';
import { WorkspaceRulesService } from './workspace-rules.service';

/** The platform operator console's API, a separate realm from workspace sign-in. */
import { OperatorBirthdaysController } from './operator-birthdays';
import { OperatorPhotosController, OperatorPhotosService } from './operator-photos';

import { CrmModule } from '../crm/crm.module';
import { ConsoleClientCreateService } from './console-client-create.service';
import { ConsoleSubscriptionsController } from './console-subscriptions.controller';
import { ConsoleSubscriptionsService } from './console-subscriptions.service';
import { ConsoleSystemController } from './console-system.controller';
import { ConsoleSystemService } from './console-system.service';
@Module({ imports: [AuthModule, BillingModule, CrmModule, ConsoleNotificationsModule, GeoModule, WorkspacesModule], controllers: [ConsoleIntegrationsController, OperatorPhotosController, OperatorBirthdaysController, ConsoleWorkspacesController, ConsoleClientsListController, OperatorController, ConsoleClientsProfileController, OperatorAdminController, OperatorSecurityController, ConsoleAuditController, ConsoleNotificationsController, ConsoleHealthController, ConsoleOverviewController, ConsoleSystemController, ConsoleSubscriptionsController, WorkspaceRulesController, ConsoleUsageController], providers: [ConsoleUsageService, ConsoleIntegrationsService, ConsoleClientCreateService, ConsoleSubscriptionsService, ConsoleSystemService, OperatorPhotosService, ConsoleWorkspacesService, CompanyClosureService, ConsoleHealthService, ConsoleOverviewService, OperatorService, ConsoleClientsListService, ConsoleClientsProfileService, ConsoleAuditService, OperatorAdminService, OperatorSecurityService, OperatorSessions, WorkspaceRulesService, ConsoleService, ConsoleShellService, OperatorTokens, OperatorGuard, ApolloClient, HunterClient, DeepgramClient, ConnectionTests], exports: [ConsoleUsageService, OperatorTokens, OperatorGuard, OperatorSessions, ConsoleHealthService, ConsoleOverviewService, ConsoleSystemService] })
export class OperatorModule {}
