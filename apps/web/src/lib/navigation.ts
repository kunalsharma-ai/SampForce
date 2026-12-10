import {
  Activity,
  BarChart3,
  ChartPie,
  Bot,
  Briefcase,
  Building2,
  Landmark,
  PhoneCall,
  CalendarCheck,
  ClipboardCheck,
  CalendarDays,
  ContactRound,
  CreditCard,
  DoorOpen,
  FileSignature,
  FileSpreadsheet,
  FileText,
  ListChecks,
  ListTodo,
  MessagesSquare,
  Handshake,
  Compass,
  Database,
  Orbit,
  Inbox,
  HeartHandshake,
  KanbanSquare,
  LayoutDashboard,
  LayoutTemplate,
  LineChart,
  type LucideIcon,
  Mail,
  MailCheck,
  Mails,
  Mailbox,
  MailSearch,
  Megaphone,
  Plug,
  Send,
  Settings,
  ShieldCheck,
  Target,
  TrendingUp,
  Trophy,
  Award,
  Medal,
  UserCheck,
  UserPlus,
  Users,
  Workflow,
  GraduationCap,
  NotebookPen,
  Presentation,
} from 'lucide-react';

export type ModuleStatus = 'available' | 'planned';

export interface ModuleDef {
  slug: string;
  label: string;
  icon: LucideIcon;
  group: 'Workspace' | 'Engage' | 'Intelligence' | 'Revenue' | 'Organization';
  status: ModuleStatus;
  /** Roadmap phase (docs/IMPLEMENTATION_PLAN.md) in which the module ships. */
  phase: number;
  summary: string;
  /** Planned capabilities, shown on the module page until it ships. */
  capabilities: string[];
  /**
   * false keeps the module out of the sidebar (redesign, menu: Kunal removed the Revenue section, and on 2026-11-27
   * the Sales Gamification section). The pages, data and links from records stay, and the command palette still
   * finds them.
   */
  inMenu?: false;
  /** Where the menu entry leads when it is not /app/<slug> (Team Management became Workspaces, ADR 0112). */
  href?: string;
}

/** The 30 sidebar modules. Every entry routes to a real page: either the module or its roadmap. */
/** Phase number for work planned after the eight roadmap phases; it has no date. */
export const LATER = 10;

export const MODULES: ModuleDef[] = [
  { slug: '', label: 'Dashboard', icon: LayoutDashboard, group: 'Workspace', status: 'available', phase: 1,
    summary: 'Live KPIs, pipeline health and team activity in one view.', capabilities: [] },
  { slug: 'website-enquiries', label: 'Website Enquiry', icon: Inbox, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Every enquiry, download form, live chat enquiry, newsletter sign-up and review from your company website, as it arrives.',
    capabilities: ['Signed webhook and a pull sync every few minutes', 'New-enquiry highlights and counts by form, type and category', 'Convert into a company and employee', 'Status sent back to the website'] },
  { slug: 'company-discovery', label: 'Company Discovery', icon: Compass, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Fresh companies that are not in your CRM yet, from free public sources, by your own industries, services, places and keywords (ADR 0119).',
    capabilities: ['Saved profiles with ready-made and your own filters', 'Wikidata, GLEIF, OpenStreetMap and web search', '20 at a time from a saved backlog', 'Convert into Companies with auto-fill'] },
  { slug: 'companies', label: 'Companies', icon: Building2, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Organisations, parent-child hierarchies and buying committees.',
    capabilities: ['Account hierarchy', 'Buying committee and stakeholder mapping', 'Relationship health scoring', 'AI account briefings (later phase)'] },
  { slug: 'master-data', label: 'Master Data', icon: Database, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Every industry, department, designation, place and email pattern your forms offer, and your companies and contacts segmented by them (ADR 0128).',
    capabilities: ['Shared dropdown lists with add, edit, on/off and usage', 'Import from Excel or CSV with a preview', 'Industry, department and designation segmentation', 'Contact lists for campaigns with export'] },
  { slug: 'market-sphere', label: 'MarketSphere', icon: Orbit, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Industry and contact intelligence: every contact by industry, department and job title, with export, saved segments and campaign targeting (ADR 0136).',
    capabilities: ['Industry > Department > Job title drill-down', 'Contact directory with server-side filters', 'Excel, CSV and PDF export', 'Saved segments and campaign hand-off'] },
  { slug: 'contacts', label: 'Contacts', icon: ContactRound, group: 'Workspace', status: 'available', phase: 2,
    summary: 'People you sell to, with a unified communication timeline.',
    capabilities: ['Custom fields', 'Consent preferences', 'Communication timeline', 'Import and export'] },
  { slug: 'deals', label: 'Deals', icon: Handshake, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Opportunities with line items, approvals and win/loss analysis.',
    capabilities: ['Kanban, list, table, timeline and calendar views', 'Product line items', 'Competitor tracking and loss reasons', 'Bulk updates and cloning', 'AI deal health'] },
  { slug: 'pipelines', label: 'Pipelines', icon: KanbanSquare, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Multiple configurable pipelines with stage probabilities.',
    capabilities: ['Custom stages and probabilities', 'Stage-based automation (Phase 3)', 'Plan-based pipeline limits'] },
  { slug: 'follow-ups', label: 'Follow-ups', icon: CalendarCheck, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Follow-ups with companies: due today, upcoming, overdue, rescheduled, completed and cancelled.',
    capabilities: ['Due-today and overdue indicators', 'Quick complete and reschedule', 'Team view for managers'] },
  { slug: 'calls', label: 'Calls', icon: PhoneCall, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Call companies and employees through your own dialer, with the call card, remarks, history and next calls.', capabilities: [] },
  { slug: 'tasks', label: 'Tasks', icon: ListTodo, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Tasks handed down from the workspace above, with priority, due date, comments and history.', capabilities: [] },
  { slug: 'workpulse', label: 'WorkPulse', icon: NotebookPen, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Record each day’s work, submit it to your manager, and review your team’s daily status.', capabilities: [] },
  { slug: 'targets', label: 'Targets', icon: Target, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Sales targets for each workspace and how much of them is reached.', capabilities: [] },
  { slug: 'approvals', label: 'Approvals', icon: ClipboardCheck, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Ask your manager before deleting, decide what your team asks for, and bring back deleted items.', capabilities: [] },
  { slug: 'performance', label: 'Performance', icon: Medal, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Rankings of managers and executives by a score whose measures and weights the Super Workspace chooses.', capabilities: [] },
  { slug: 'recognition', label: 'Recognition', icon: Award, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Employee of the Month targets and winners, and performance improvement plans, counted from the records.', capabilities: [] },
  { slug: 'rfqs', label: 'RFQs', icon: FileSpreadsheet, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Requests for quotation with LOI, IR and CPI pricing, deadlines, outcomes and reports.',
    capabilities: ['RFQ numbers and statuses', 'Company, employee and executive reports', 'Conversion to deals'] },
  { slug: 'chat', label: 'Team chat', icon: MessagesSquare, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Direct messages, channels and the support line to super admins, served by your own SampForce server.',
    capabilities: ['Works on an office network without internet', 'Messages wait on your device while offline', 'Read receipts, files, search and record links'] },
  { slug: 'achievements', label: 'My achievements', icon: Trophy, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Your achievements, company and sales target progress, badges and celebration settings.', capabilities: [] },
  { slug: 'learning', label: 'Learning & Development', icon: GraduationCap, group: 'Workspace', status: 'available', phase: 6,
    summary: 'Learning modules with videos, documents and written lessons, assessments, scores, achievements and certificates.', capabilities: [] },
  { slug: 'team-status', label: 'Team status', icon: UserCheck, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Who is working, on a break, away or checked out, with today’s check-in times (redesign R1).', capabilities: [] },
  { slug: 'leads', label: 'Inbound contacts', icon: UserPlus, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Capture, deduplicate, score, route and convert inbound contacts.',
    capabilities: ['Web form, CSV/Excel and API capture', 'Duplicate detection and merge', 'Territory, round-robin and workload routing', 'BANT and MEDDICC qualification frameworks', 'Contact lifecycle and conversion analytics'] },
  { slug: 'accounts', label: 'Accounts', icon: Briefcase, group: 'Workspace', status: 'available', phase: 2,
    summary: 'Customer accounts with ownership, segmentation and account-level forecasting.',
    capabilities: ['Account ownership and segmentation', 'Account-based selling views', 'Document storage'] },
  { slug: 'activities', label: 'Sales Activities', icon: Activity, group: 'Engage', status: 'available', phase: 2,
    summary: 'Calls, emails, meetings, notes and tasks.',
    capabilities: ['Task management with reminders', 'Activity logging from any record', 'Team activity reporting'] },
  { slug: 'email-templates', label: 'Email Templates', icon: LayoutTemplate, group: 'Engage', status: 'available', phase: 9,
    summary: 'Ready-made emails grouped by activity (Bids, Project management, Follow-ups and your own), filled in for the recipient when you write.',
    capabilities: ['Activities with their own colour and icon', 'Ready-made Bids and Project management templates', 'Recipient name filled in from the CRM or the To address', 'Pick a template in Email & Communication and on any contact'] },
  { slug: 'communication', label: 'Email & Communication', icon: Mail, group: 'Engage', status: 'available', phase: 3,
    summary: 'Email with your contacts, synced from Gmail or Microsoft 365.',
    capabilities: ['Gmail and Microsoft 365 sync (requires OAuth app credentials)', 'Send from your own mailbox', 'Templates and sequences (see Email Sequences)', 'Shared inboxes (later phase)'] },
  { slug: 'sequences', label: 'Email Sequences', icon: Mails, group: 'Engage', status: 'available', phase: 9,
    summary: 'Personal email sequences from your own mailbox, with templates and rules for replies, opens, clicks and bounces.',
    capabilities: ['Templates with merge fields', 'Send windows and daily limits', 'Reply and bounce detection from mailbox sync', 'One-click unsubscribe and a do-not-email list'] },
  { slug: 'finder', label: 'Email Finder', icon: MailSearch, group: 'Engage', status: 'available', phase: 9,
    summary: 'Find work email addresses for a company or a person from their public website, with an optional data provider.',
    capabilities: ['Company website lookup', 'Address pattern detection', 'Mail server check', 'Optional Hunter.io key'] },
  { slug: 'email-verifier', label: 'Email Verifier', icon: MailCheck, group: 'Engage', status: 'available', phase: 9,
    summary: 'Every email address in your CRM with a status icon: valid, invalid, accept-all, unknown or risky. Free and rule-based (ADR 0110).',
    capabilities: ['Verify all in the background', 'Domain, mail server and mailbox checks', 'Accept-all detection', 'Same icon on every page'] },
  { slug: 'email-insights', label: 'Email Insights', icon: ChartPie, group: 'Engage', status: 'available', phase: 9,
    summary: 'Every email you sent and what happened to it, by company, employee and campaign: delivered, opened, clicked, replied, bounced (ADR 0115).',
    capabilities: ['Company and employee tracking', 'Exact dates and times', 'Honest open and delivery figures', 'Campaign comparison'] },
  { slug: 'prospects', label: 'Prospect Lists', icon: ListChecks, group: 'Engage', status: 'available', phase: 9,
    summary: 'Lists of people to contact, from files, the browser extension or Apollo.io, kept out of the CRM until you add them.',
    capabilities: ['CSV and Excel import with column mapping', 'Filters by industry, country, size and title', 'Duplicate removal, move and copy', 'Send a list to a sequence and track results'],
    // Kunal 2026-12-09: out of the menu only; the page, API, extension box and data stay (like Sales Gamification).
    inMenu: false },
  { slug: 'meetings', label: 'Meetings', icon: CalendarDays, group: 'Engage', status: 'available', phase: 3,
    summary: 'Customer meetings synced from Google Calendar or Outlook.',
    capabilities: ['Google and Microsoft calendar sync', 'Scheduling links (later phase)', 'AI summaries of pasted meeting notes'] },
  { slug: 'agents', label: 'AI Agents', icon: Bot, group: 'Intelligence', status: 'available', phase: 4,
    summary: 'The Digital Sales Team: permissioned AI agents with approvals and audit trails.',
    capabilities: ['Provider-independent AI gateway', 'Tool allowlists and approval checkpoints', 'Cost limits and kill switches', 'Execution history and evaluations'] },
  { slug: 'automation', label: 'Automation Studio', icon: Workflow, group: 'Intelligence', status: 'available', phase: 3,
    summary: 'Visual workflow builder with simulation, versioning and approvals.',
    capabilities: ['Triggers, conditions and actions', 'Branching and delays', 'Simulation mode and execution logs', 'AI workflow builder'] },
  { slug: 'marketing', label: 'Marketing', icon: Megaphone, group: 'Engage', status: 'available', phase: 5,
    summary: 'Segments and hosted contact forms with recorded consent, connected to sales records.',
    capabilities: ['Segment builder with consent-aware export', 'Hosted, embeddable contact forms', 'Visual journeys and email sending (later phase)'] },
  { slug: 'campaigns', label: 'Campaigns', icon: Send, group: 'Engage', status: 'available', phase: 5,
    summary: 'Campaign tracking with first-touch attribution to contacts, deals and revenue.',
    capabilities: ['First-touch attribution', 'Cost per contact and won ÷ budget', 'A/B testing (later phase)'] },
  { slug: 'quotes', label: 'Quotes & Proposals', icon: FileText, group: 'Revenue', status: 'available', phase: 5,
    summary: 'Catalogue, price books and versioned quotes with discount approvals and PDFs.',
    capabilities: ['Price books per currency', 'Discount approvals (no self-approval)', 'Quote versions and PDF download'], inMenu: false },
  { slug: 'contracts', label: 'Contracts', icon: FileSignature, group: 'Revenue', status: 'available', phase: 5,
    summary: 'Contract register with recorded signatures, renewals and reminders.',
    capabilities: ['Renewal reminders and expiry', 'Linked renewals', 'E-signature provider adapters (later phase, needs provider credentials)'], inMenu: false },
  { slug: 'revenue', label: 'Revenue Intelligence', icon: LineChart, group: 'Intelligence', status: 'available', phase: 5,
    summary: 'Quarterly revenue analytics computed from your records, with targets and exchange rates.',
    capabilities: ['Won revenue by owner, source and product', 'Win rate, velocity and loss reasons', 'Forecast against actual'] },
  { slug: 'forecasting', label: 'Forecasting', icon: TrendingUp, group: 'Intelligence', status: 'available', phase: 4,
    summary: 'Weighted, historical and scenario forecasts, clearly labelled as projections.',
    capabilities: ['Best/base/worst scenarios', 'Reproducible snapshots and comparisons', 'AI explanations of what changed'] },
  { slug: 'portal', label: 'Client Portal', icon: DoorOpen, group: 'Revenue', status: 'available', phase: 9,
    summary: 'A branded, signed-in space where customers follow projects, approve proposals, share documents and ask for help.',
    capabilities: ['Invitations per company with viewer and approver access', 'Proposal approval with a recorded decision', 'Requests, messages and shared documents', 'Milestones you choose to share'], inMenu: false },
  { slug: 'customer-success', label: 'Customer Success', icon: HeartHandshake, group: 'Revenue', status: 'available', phase: 5,
    summary: 'Explained health scores, escalations, renewals and churn-risk alerts.',
    capabilities: ['Rule-based health scoring', 'Escalations', 'Churn-risk alerts', 'Onboarding plans (later phase)'], inMenu: false },
  { slug: 'reports', label: 'Reports & Analytics', icon: BarChart3, group: 'Intelligence', status: 'available', phase: 7,
    summary: 'Report builder, dashboards, Relationship Galaxy, Revenue Globe, pipeline flow and replays.',
    capabilities: ['Report builder over eight record types', 'Custom dashboards', 'CSV export (audited)', '3D views with 2D fallbacks', 'Scheduled exports (later phase)'] },
  { slug: 'gamification', label: 'Sales Gamification', icon: Trophy, group: 'Intelligence', status: 'available', phase: 3,
    summary: 'Configurable points, leaderboards, badges, competitions and team challenges from CRM records.',
    capabilities: ['Admin-chosen scoring rules with daily limits', 'Personal and team leaderboards', 'Badges and target progress', 'Competitions and team challenges'], inMenu: false },
  { slug: 'my-organization', label: 'My Organization', icon: Landmark, group: 'Organization', status: 'available', phase: 1,
    summary: 'Your own company profile, documents, credentials and the links you share with clients.', capabilities: [] },
  { slug: 'client-workspace', label: 'Client Workspace', icon: Presentation, group: 'Organization', status: 'available', phase: 1,
    summary: 'Client logins to a read-only portal of your organisation: what they open, their comments, reactions, chat and meeting bookings (ADR 0134).', capabilities: [] },
  { slug: 'team', label: 'Workspaces', icon: Users, group: 'Organization', status: 'available', phase: 1, href: '/app/settings/workspaces',
    summary: 'Create Manager and Executive Workspaces, invite their people and choose what each may use.', capabilities: [] },
  { slug: 'integrations', label: 'Integrations', icon: Plug, group: 'Organization', status: 'available', phase: 1,
    summary: 'Connection status for every integration.', capabilities: [] },
  { slug: 'communication-settings', label: 'Communication Settings', icon: Mailbox, group: 'Organization', status: 'available', phase: 1,
    summary: 'Every SMTP and IMAP connection of your organisation in one place: shared email accounts, who may use each and what they may do, health and activity (ADR 0116).', capabilities: [] },
  { slug: 'billing', label: 'Billing', icon: CreditCard, group: 'Organization', status: 'available', phase: 1,
    summary: 'Plan, seats, usage, checkout and invoices.', capabilities: [] },
  { slug: 'settings', label: 'Settings', icon: Settings, group: 'Organization', status: 'available', phase: 1,
    summary: 'Workspace and personal preferences.', capabilities: [] },
  { slug: 'administration', label: 'Administration', icon: ShieldCheck, group: 'Organization', status: 'available', phase: 1,
    summary: 'Audit log, support access and governance controls.', capabilities: [] },
];

export const PHASE_NAMES: Record<number, string> = {
  1: 'Product Foundation',
  2: 'Core CRM',
  3: 'Automation and Communication',
  4: 'AI Intelligence',
  5: 'Advanced Revenue Platform',
  6: 'SaaS Commercialization',
  7: 'Immersive Experience',
  8: 'Enterprise Readiness',
  9: 'Email Outreach and Contact Capture',
};

/** How a module's planned phase reads in badges: "Phase 5", or "After launch" for unscheduled work. */
export function phaseLabel(phase: number, short = false): string {
  if (phase >= LATER) return short ? 'Later' : 'After launch';
  return short ? `P${phase}` : `Phase ${phase}`;
}

export function moduleHref(m: ModuleDef): string {
  return m.href ?? (m.slug ? `/app/${m.slug}` : '/app');
}

export function findModule(slug: string): ModuleDef | undefined {
  return MODULES.find((m) => m.slug === slug);
}

/** The catalogue key for a module's name (lib/i18n/messages). */
export function moduleKey(m: Pick<ModuleDef, 'slug'>): `module.${string}` {
  return `module.${m.slug || 'home'}`;
}
