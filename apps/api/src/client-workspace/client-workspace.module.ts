import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChatModule } from '../chat/chat.module';
import { MailModule } from '../mail/mail.module';
import { MyOrganizationModule } from '../my-organization/my-organization.module';
import { NotificationsService } from '../notifications/notifications.service';
import { ClientAccountsService } from './client-accounts.service';
import { ClientAuthService } from './client-auth.service';
import { ClientChatLink } from './client-chat-link';
import { ClientEngageService } from './client-engage.service';
import { ClientNotifier } from './client-notifier.service';
import { ClientPortalService } from './client-portal.service';
import { ClientWorkspaceAdminController, ClientWorkspaceController, SampConnectCalendarHookController } from './client-workspace.controller';
import { ClientWorkspaceSweep } from './client-workspace-sweep.service';
import { SampConnectCalendar } from './sampconnect-calendar.service';

/** Client Workspace (ADR 0134): client logins, the read-only client presentation, feedback, chat and meetings. */
@Module({
  imports: [AuthModule, ChatModule, MailModule, MyOrganizationModule],
  controllers: [ClientWorkspaceAdminController, ClientWorkspaceController, SampConnectCalendarHookController],
  providers: [ClientAccountsService, ClientAuthService, ClientChatLink, ClientEngageService, ClientNotifier, ClientPortalService, ClientWorkspaceSweep, SampConnectCalendar, NotificationsService],
  exports: [ClientWorkspaceSweep, SampConnectCalendar, ClientNotifier],
})
export class ClientWorkspaceModule {}
