import { TextCatalogue } from './catalogue';
import { consoleAdmin } from './text/console';
import { composed } from './text/composed';
import { crmAdmin, crmAdminNotifications } from './text/crm-admin';
import { errorsAccess } from './text/errors-access';
import { errorsProviders } from './text/errors-providers';
import { errorsRecords } from './text/errors-records';
import { errorsWork } from './text/errors-work';
import { billingNotifications, billingText } from './text/billing';
import { learningNotifications, learningText } from './text/learning';
import { communicationText } from './text/communication';
import { masterDataText } from './text/master-data';
import { emailCampaignNotifications, emailCampaignText } from './text/email-campaigns';
import { emailInsightsNotifications, emailInsightsText } from './text/email-insights';
import { clientWorkspaceNotifications, clientWorkspaceText } from './text/client-workspace';
import { meetingCenterText } from './text/meeting-center';
import { features } from './text/features';
import { integrationsText } from './text/integrations';
import { mobile } from './text/mobile';
import { myOrganization, myOrganizationNotifications } from './text/my-organization';
import { notifications } from './text/notifications';
import { RENAMED_TEXT } from './text/renamed';
import { recognition, recognitionNotifications } from './text/recognition';
import { stored } from './text/stored';
import { validation } from './text/validation';
import { workspaces } from './text/workspaces';
import { workpulseNotifications, workpulseText } from './text/workpulse';
import { orgLibraryText } from './text/org-library';

export { pickLanguage, placeholdersOf, TextCatalogue, type TextRow, type TextTable, type TextVars } from './catalogue';

/** Every table of text the server writes, by area. A phrase lives in one table (i18n.test.ts checks for repeats). */
export const SERVER_TEXT_TABLES = { validation, errorsAccess, errorsRecords, errorsWork, errorsProviders, features, stored, notifications, composed, crmAdmin, crmAdminNotifications, workspaces, mobile, consoleAdmin, recognition, recognitionNotifications, myOrganization, myOrganizationNotifications, learningText, learningNotifications, integrationsText, communicationText, workpulseText, workpulseNotifications, masterDataText, emailCampaignText, emailCampaignNotifications, emailInsightsText, emailInsightsNotifications, clientWorkspaceText, clientWorkspaceNotifications, meetingCenterText, billingText, billingNotifications, orgLibraryText } as const;

const broad = [validation, errorsAccess, errorsRecords, errorsWork, errorsProviders, features, stored, crmAdmin, workspaces, mobile, consoleAdmin, recognition, myOrganization, learningText, integrationsText, communicationText, workpulseText, masterDataText, emailCampaignText, emailInsightsText, clientWorkspaceText, meetingCenterText, billingText, orgLibraryText];

/**
 * The server's text in Spanish, French, German and Arabic, for translating finished English text: the API's error and
 * validation messages (by Accept-Language), stored signals, and in the web app text that arrives as data. Notification
 * and composed sentences are left out of the matching here, because their patterns ("{name} replied") are only safe on
 * text known to be a notification or written by `tr()`.
 */
export const SERVER_TEXT = /* @__PURE__ */ new TextCatalogue(broad, RENAMED_TEXT);

/** For notifications, which are stored in English and translated when someone opens them. */
export const NOTIFICATION_TEXT = /* @__PURE__ */ new TextCatalogue([...broad, notifications, crmAdminNotifications, recognitionNotifications, myOrganizationNotifications, learningNotifications, workpulseNotifications, emailCampaignNotifications, emailInsightsNotifications, clientWorkspaceNotifications, billingNotifications], RENAMED_TEXT);

/** Every phrase, for `tr(key)` in the API, which writes a known phrase by its key. */
export const ALL_SERVER_TEXT = /* @__PURE__ */ new TextCatalogue(Object.values(SERVER_TEXT_TABLES));
