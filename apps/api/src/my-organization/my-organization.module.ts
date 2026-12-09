import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module';
import { NotificationsService } from '../notifications/notifications.service';
import { MyOrganizationController, OrgSharedController } from './my-organization.controller';
import { MyOrganizationService } from './my-organization.service';
import { OrgAutofillService } from './org-autofill.service';
import { OrgExpiryRemindersService } from './org-expiry-reminders.service';
import { OrgSharesService } from './org-shares.service';
import { OrgShowcaseService } from './org-showcase.service';

/** My Organization (ADR 0100): the organisation's own profile, documents, credentials and client shares. */
@Module({
  imports: [CrmModule],
  controllers: [MyOrganizationController, OrgSharedController],
  providers: [MyOrganizationService, OrgAutofillService, OrgSharesService, OrgShowcaseService, OrgExpiryRemindersService, NotificationsService],
  exports: [OrgExpiryRemindersService, MyOrganizationService, OrgShowcaseService],
})
export class MyOrganizationModule {}
