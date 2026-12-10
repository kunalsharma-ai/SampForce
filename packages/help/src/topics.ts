import type { LanguageCode } from '@dealflow/types';
import { commandCenterHelp } from './topics-command-center';
import { engageHelp } from './topics-engage';
import { intelligenceHelp } from './topics-intelligence';
import { organizationHelp } from './topics-organization';
import { revenueHelp } from './topics-revenue';
import type { HelpText, HelpTopic } from './types';
import { workspaceHelp } from './topics-workspace';

export type { HelpText, HelpTopic } from './types';

/** Every help topic, by id: `page.*` explains a whole screen, anything else a section or setting on one. */
export const HELP_TOPICS = { ...workspaceHelp, ...engageHelp, ...revenueHelp, ...intelligenceHelp, ...organizationHelp, ...commandCenterHelp } as const;
export type HelpId = keyof typeof HELP_TOPICS;

/** The help topic tables by area, so a test can check no id is defined twice. */
export const HELP_TABLES = { workspaceHelp, engageHelp, revenueHelp, intelligenceHelp, organizationHelp, commandCenterHelp } as const;

/**
 * Which page topic explains each route. Patterns use Next.js `[param]` segments; a static route wins over a
 * dynamic one at the same place (`/app/reports/new` over `/app/reports/[id]`).
 */
export const PAGE_HELP: Readonly<Record<string, HelpId>> = {
  '/app': 'page.commandCenter',
  '/app/leads': 'page.leads',
  '/app/leads/[id]': 'page.leadRecord',
  '/app/contacts': 'page.contacts',
  '/app/contacts/[id]': 'page.contactRecord',
  '/app/companies': 'page.companies',
  '/app/companies/[id]': 'page.companyRecord',
  '/app/companies/new': 'page.newCompanyLead',
  '/app/accounts': 'page.accounts',
  '/app/deals': 'page.deals',
  '/app/deals/health': 'page.dealHealth',
  '/app/deals/[id]': 'page.dealRecord',
  '/app/pipelines': 'page.pipelineJourney',
  '/app/settings/pipelines': 'page.pipelines',
  '/app/activities': 'page.activities',
  '/app/follow-ups': 'page.followUps',
  '/app/calls': 'page.calls',
  '/app/tasks': 'page.tasks',
  '/app/targets': 'page.targets',
  '/app/performance': 'page.performance',
  '/app/recognition': 'page.recognition',
  '/app/workpulse': 'page.workpulse',
  '/app/workpulse/reports/[id]': 'page.workpulse',
  '/app/workpulse/people/[userId]': 'page.workpulse',
  '/app/team-status': 'page.teamStatus',
  '/app/achievements': 'page.achievements',
  '/app/learning': 'page.learning',
  '/app/learning/[id]': 'page.learning',
  '/app/learning/[id]/attempts/[attemptId]': 'page.learningAssessment',
  '/app/learning/manage': 'page.learningManage',
  '/app/learning/manage/[id]': 'page.learningManage',
  '/app/learning/marking': 'page.learningMarking',
  '/app/learning/marking/[id]': 'page.learningMarking',
  '/app/learning/certificates': 'page.learningCertificates',
  '/app/learning/certificates/templates': 'page.learningCertificateTemplates',
  '/app/learning/settings': 'page.learningSettings',
  '/app/rfqs': 'page.rfqs',
  '/app/chat': 'page.chat',
  '/app/communication': 'page.communication',
  '/app/email-templates': 'page.emailTemplates',
  '/app/sequences': 'page.sequences',
  '/app/sequences/[id]': 'page.sequenceEditor',
  '/app/finder': 'page.finder',
  '/app/email-verifier': 'page.emailVerifier',
  '/app/email-insights': 'page.emailInsights',
  '/app/prospects': 'page.prospects',
  '/app/prospects/[id]': 'page.prospectList',
  '/app/website-enquiries': 'page.websiteEnquiries',
  '/app/company-discovery': 'page.companyDiscovery',
  '/app/master-data': 'page.masterData',
  '/app/master-data/manage': 'page.masterData',
  '/app/market-sphere': 'page.marketSphere',
  '/app/market-sphere/industries': 'page.marketSphere',
  '/app/market-sphere/departments': 'page.marketSphere',
  '/app/market-sphere/titles': 'page.marketSphere',
  '/app/market-sphere/directory': 'page.marketSphere',
  '/app/market-sphere/segments': 'page.marketSphere',
  '/app/market-sphere/targeting': 'page.marketSphere',
  '/app/market-sphere/reports': 'page.marketSphere',
  '/app/market-sphere/settings': 'page.marketSphere',
  '/app/meetings': 'page.meetings',
  '/app/meetings/[id]': 'page.meetingDetail',
  '/app/meetings/[id]/mom': 'page.meetingMom',
  '/app/meetings/records/[id]': 'page.meetingRecord',
  '/app/marketing': 'page.marketing',
  '/app/campaigns': 'page.campaigns',
  '/app/campaigns/[id]': 'page.campaigns',
  '/app/agents': 'page.agents',
  '/app/automation': 'page.automation',
  '/app/automation/[id]': 'page.workflowEditor',
  '/app/approvals': 'page.approvals',
  '/app/quotes': 'page.quotes',
  '/app/quotes/quick': 'page.quickBid',
  '/app/quotes/templates': 'page.bidTemplates',
  '/app/quotes/[id]': 'page.quoteEditor',
  '/app/contracts': 'page.contracts',
  '/app/contracts/[id]': 'page.contractRecord',
  '/app/revenue': 'page.revenue',
  '/app/forecasting': 'page.forecasting',
  '/app/portal': 'page.portal',
  '/app/customer-success': 'page.customerSuccess',
  '/app/reports': 'page.reports',
  '/app/reports/new': 'page.reportEditor',
  '/app/reports/[id]': 'page.reportEditor',
  '/app/reports/dashboards': 'page.dashboards',
  '/app/reports/dashboards/[id]': 'page.dashboard',
  '/app/reports/flow': 'page.pipelineFlow',
  '/app/reports/galaxy': 'page.galaxy',
  '/app/reports/globe': 'page.globe',
  '/app/reports/replay': 'page.replay',
  '/app/gamification': 'page.gamification',
  '/app/my-organization': 'page.myOrganization',
  '/app/client-workspace': 'page.clientWorkspace',
  '/app/team': 'page.team',
  '/app/integrations': 'page.integrations',
  '/app/communication-settings': 'page.communicationSettings',
  '/app/integrations/sampbidx': 'page.integrations',
  '/app/integrations/catalogue': 'page.integrations',
  '/app/integrations/connect/[key]': 'page.integrations',
  '/app/integrations/connections/[id]': 'page.integrations',
  '/app/billing': 'page.billing',
  '/app/billing/invoices/[id]': 'page.billing',
  '/app/settings': 'page.settings',
  '/app/settings/appearance': 'page.themeStudio',
  '/app/settings/crm': 'page.crmConfiguration',
  '/app/settings/custom-fields': 'page.customFields',
  '/app/settings/import': 'page.import',
  '/app/settings/territories': 'page.territories',
  '/app/settings/mobile': 'page.mobileAccess',
  '/app/announcements': 'page.announcements',
  '/app/notifications': 'page.notifications',
  '/app/settings/mobile/configure': 'page.mobileConfiguration',
  '/app/settings/workspaces': 'page.workspaces',
  '/app/administration': 'page.administration',
  '/app/administration/security': 'page.workspaceSecurity',
  '/app/account/security': 'page.accountSecurity',
  '/app/profile': 'page.myProfile',
  '/app/help': 'page.help',
  '/app/help/queries': 'page.helpQueries',
  '/operator': 'page.consoleOverview',
  '/operator/clients': 'page.operatorWorkspaces',
  '/operator/clients/new': 'page.operatorCreateClient',
  '/operator/subscriptions': 'page.operatorSubscriptions',
  '/operator/billing': 'page.operatorBilling',
  '/operator/billing/invoices/[tenantId]/[id]': 'page.operatorBilling',
  '/operator/clients/[id]': 'page.consoleClient',
  '/operator/tenants/[id]': 'page.operatorWorkspace',
  '/operator/plans': 'page.operatorPlans',
  '/operator/mobile': 'page.operatorMobile',
  '/operator/workspace-rules': 'page.operatorWorkspaceRules',
  '/operator/workspaces': 'page.operatorWorkspaceManagement',
  '/operator/workspaces/[id]': 'page.operatorWorkspaceManagement',
  '/operator/mobile/[tenantId]': 'page.operatorMobile',
  '/operator/providers': 'page.operatorProviders',
  '/operator/integrations': 'page.operatorProviders',
  '/operator/audit': 'page.operatorAudit',
  '/operator/notifications': 'page.operatorNotifications',
  '/operator/locations': 'page.operatorLocations',
  '/operator/operators': 'page.operatorOperators',
  '/operator/roles': 'page.operatorRoles',
  '/operator/account': 'page.operatorAccount',
  '/operator/security': 'page.operatorSecurity',
  '/operator/chat': 'page.operatorChat',
  '/operator/support': 'page.operatorSupport',
  '/operator/help': 'page.operatorHelp',
  '/operator/help/manage': 'page.operatorHelpManage',
  '/operator/settings': 'page.operatorSettings',
};

const ROUTES = Object.entries(PAGE_HELP)
  .map(([pattern, id]) => ({ id, parts: pattern.split('/').filter(Boolean), dynamic: pattern.includes('[') }))
  // Static patterns first, so `/app/reports/new` is tried before `/app/reports/[id]`.
  .sort((a, b) => Number(a.dynamic) - Number(b.dynamic));

/** The page topic for a pathname (`/app/deals/abc123` → `page.dealRecord`), or undefined for a page without one. */
export function helpForPath(pathname: string): HelpId | undefined {
  const parts = pathname.split('?')[0]!.split('/').filter(Boolean);
  return ROUTES.find((r) => r.parts.length === parts.length && r.parts.every((p, i) => p.startsWith('[') || p === parts[i]))?.id;
}

const COLUMN: Record<LanguageCode, number> = { en: 0, es: 1, fr: 2, de: 3, ar: 4 };

/** One help sentence in the reader's language. */
export function helpText(text: HelpText, language: LanguageCode): string {
  return text[COLUMN[language]] ?? text[0];
}

export function helpTopic(id: HelpId): HelpTopic {
  return HELP_TOPICS[id];
}
