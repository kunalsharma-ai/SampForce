import { z } from 'zod';
import type { CustomFieldEntity } from './custom-fields';
import type { FeatureKey } from './features';
import type { Permission } from './permissions';
import { type ActionGrants, actionAllowed, type WorkspaceAction } from './workspaces';
import { WORKSPACE_LEVELS_FOR_MOBILE, type MobileWorkspaceLevel } from './mobile';
import { defaultInsights, type MobileInsightsLevel, type MobileInsightsSettings, mobileInsightsSchema, normalizeInsights } from './mobile-insights';

/*
 * The Mobile Configuration Center (ADR 0072, M2). The Super Workspace edits a draft and publishes it; each publish is a
 * numbered version kept for rollback. The phone asks for the configuration resolved for the signed-in person (their
 * level, their plan, their permissions) and the API applies the same field rules to every record it sends or accepts.
 */

export const MOBILE_LEVELS = WORKSPACE_LEVELS_FOR_MOBILE;

/** The CRM modules the app offers, each tied to the existing SampForce feature behind it (null = core CRM, every plan). */
export const MOBILE_MODULES = ['dashboard', 'companies', 'contacts', 'follow_ups', 'tasks', 'deals', 'targets', 'reports', 'chat', 'notifications', 'profile', 'attendance', 'approvals', 'help'] as const;
export type MobileModuleKey = (typeof MOBILE_MODULES)[number];

export interface MobileModuleDef {
  key: MobileModuleKey;
  label: string;
  description: string;
  /** Feature that must be in the plan and the person's workspace (ADR 0071); its action grants narrow the module. */
  feature: FeatureKey | null;
  /** Custom fields of this entity can be shown on the phone. */
  customFieldEntity: CustomFieldEntity | null;
  /** Records here can be created, edited or deleted on the phone (dashboard, reports and profile only show). */
  records: boolean;
  /** Role permissions needed to see (read) and change (write) these records, as on the web. */
  permission: { read: Permission; write: Permission } | null;
  /** Always on: the app needs it to work. */
  required?: boolean;
}

export const MOBILE_MODULE_DEFS: MobileModuleDef[] = [
  { key: 'dashboard', label: 'Dashboard', description: 'The home screen with the cards you choose for each workspace level.', feature: null, customFieldEntity: null, records: false, permission: { read: 'dashboard:read', write: 'dashboard:read' }, required: true },
  { key: 'companies', label: 'Companies', description: 'Companies with their status, owner and contact details.', feature: 'account_management', customFieldEntity: 'COMPANY', records: true, permission: { read: 'companies:read', write: 'companies:write' } },
  { key: 'contacts', label: 'Contacts', description: 'Employees and points of contact at client companies.', feature: 'contact_management', customFieldEntity: 'CONTACT', records: true, permission: { read: 'contacts:read', write: 'contacts:write' } },
  { key: 'follow_ups', label: 'Follow-ups', description: 'Calls, meetings and reminders due with clients.', feature: 'follow_up_management', customFieldEntity: 'FOLLOW_UP', records: true, permission: { read: 'activities:read', write: 'activities:write' } },
  { key: 'tasks', label: 'Tasks', description: 'Tasks assigned to people, with priority and due date.', feature: 'task_management', customFieldEntity: null, records: true, permission: { read: 'activities:read', write: 'activities:write' } },
  { key: 'deals', label: 'Sales pipeline', description: 'Deals by stage, with amount and expected close date.', feature: 'opportunity_management', customFieldEntity: 'OPPORTUNITY', records: true, permission: { read: 'deals:read', write: 'deals:write' } },
  { key: 'targets', label: 'Sales targets', description: 'Targets and how much of them is achieved.', feature: 'sales_target_management', customFieldEntity: null, records: false, permission: { read: 'dashboard:read', write: 'dashboard:read' } },
  { key: 'reports', label: 'Sales reports', description: 'Ready-made sales reports, read only.', feature: 'reports', customFieldEntity: null, records: false, permission: { read: 'reports:read', write: 'reports:read' } },
  { key: 'chat', label: 'Internal chat', description: 'The same team chat as on the web.', feature: 'team_chat', customFieldEntity: null, records: false, permission: null },
  { key: 'notifications', label: 'Notifications', description: 'In-app and push notifications.', feature: 'notifications', customFieldEntity: null, records: false, permission: null },
  { key: 'profile', label: 'Profile', description: 'The person’s own profile and photo.', feature: null, customFieldEntity: null, records: false, permission: null, required: true },
  { key: 'attendance', label: 'Attendance', description: 'Check in, take a break and check out; see who in the team is working.', feature: null, customFieldEntity: null, records: false, permission: null },
  { key: 'approvals', label: 'Approvals', description: 'Ask for approval and decide your team’s requests.', feature: null, customFieldEntity: null, records: false, permission: null },
  { key: 'help', label: 'Help', description: 'Help articles and questions to support.', feature: null, customFieldEntity: null, records: false, permission: null },
];
export const MOBILE_MODULE_BY_KEY = Object.fromEntries(MOBILE_MODULE_DEFS.map((m) => [m.key, m])) as Record<MobileModuleKey, MobileModuleDef>;

/** Record modules, the ones with fields. */
export type MobileRecordModule = 'companies' | 'contacts' | 'follow_ups' | 'tasks' | 'deals';
export const MOBILE_RECORD_MODULES: MobileRecordModule[] = ['companies', 'contacts', 'follow_ups', 'tasks', 'deals'];

export interface MobileFieldDef {
  key: string;
  label: string;
  /** Always shown: the record makes no sense without it (a lead's name). Can still be read only. */
  required?: boolean;
  /** Never editable on the phone (numbers, dates the server sets). */
  readOnly?: boolean;
  /** Sensitive by default: off for Executives until the Super Workspace switches it on. */
  sensitive?: boolean;
}

/** The built-in fields of each record module, by their names in the API. Custom fields are added as `cf.<key>`. */
export const MOBILE_FIELDS: Record<MobileRecordModule, MobileFieldDef[]> = {
  companies: [
    { key: 'name', label: 'Company name', required: true },
    { key: 'leadNumber', label: 'Company number', readOnly: true },
    { key: 'status', label: 'Company status' },
    { key: 'owner', label: 'Assigned to' },
    { key: 'primaryEmail', label: 'Email address' },
    { key: 'primaryPhone', label: 'Phone number' },
    { key: 'website', label: 'Website' },
    { key: 'industry', label: 'Industry' },
    { key: 'country', label: 'Country' },
    { key: 'city', label: 'City' },
    { key: 'address', label: 'Address' },
    { key: 'companySize', label: 'Company size' },
    { key: 'nextFollowUpAt', label: 'Next follow-up', readOnly: true },
    { key: 'notes', label: 'Notes' },
    { key: 'createdAt', label: 'Created', readOnly: true },
  ],
  contacts: [
    { key: 'firstName', label: 'First name', required: true },
    { key: 'lastName', label: 'Last name' },
    { key: 'jobTitle', label: 'Job title' },
    { key: 'company', label: 'Company' },
    { key: 'email', label: 'Email address' },
    { key: 'phone', label: 'Phone number' },
    { key: 'department', label: 'Department' },
    { key: 'city', label: 'City' },
    { key: 'owner', label: 'Assigned to' },
    { key: 'nextFollowUpAt', label: 'Next follow-up' },
    { key: 'remarks', label: 'Remarks' },
  ],
  follow_ups: [
    { key: 'title', label: 'Follow-up', required: true },
    { key: 'dueAt', label: 'Follow-up date' },
    { key: 'followUpType', label: 'Type' },
    { key: 'company', label: 'Company' },
    { key: 'contact', label: 'Contact' },
    { key: 'assignee', label: 'Assigned to' },
    { key: 'status', label: 'Status' },
    { key: 'priority', label: 'Priority' },
    { key: 'outcome', label: 'Outcome' },
    { key: 'remarks', label: 'Remarks' },
  ],
  tasks: [
    { key: 'title', label: 'Task', required: true },
    { key: 'description', label: 'Description' },
    { key: 'dueAt', label: 'Due date' },
    { key: 'priority', label: 'Priority' },
    { key: 'status', label: 'Status' },
    { key: 'assignee', label: 'Assigned to' },
    { key: 'company', label: 'Company' },
  ],
  deals: [
    { key: 'name', label: 'Deal name', required: true },
    { key: 'dealNumber', label: 'Deal number', readOnly: true },
    { key: 'stage', label: 'Stage' },
    { key: 'amount', label: 'Amount', sensitive: true },
    { key: 'probability', label: 'Probability' },
    { key: 'expectedCloseDate', label: 'Expected close date' },
    { key: 'company', label: 'Company' },
    { key: 'owner', label: 'Owner' },
    { key: 'status', label: 'Status' },
    { key: 'priority', label: 'Priority' },
  ],
};

/** What a level may do with one field. View is the floor: editing, setting or clearing a field you cannot see is refused. */
export const fieldRuleSchema = z.object({ view: z.boolean(), edit: z.boolean(), create: z.boolean(), delete: z.boolean() }).strict();
export type FieldRule = z.infer<typeof fieldRuleSchema>;

/** Record actions on the phone, per module and level. */
export const recordRuleSchema = z.object({ view: z.boolean(), create: z.boolean(), edit: z.boolean(), delete: z.boolean() }).strict();
export type RecordRule = z.infer<typeof recordRuleSchema>;

export const MOBILE_DASHBOARD_CARDS = [
  'greeting',
  'quick_actions',
  'attendance',
  'role_dashboard',
  'todays_target',
  'leads_today',
  'pending_follow_ups',
  'my_tasks',
  'personal_performance',
  'team_performance',
  'executive_ranking',
  'team_tasks',
  'organisation_performance',
  'workspace_performance',
  'targets_achievement',
  'pipeline_summary',
  'announcements',
  'recent_notifications',
  'special_days',
] as const;
export type MobileDashboardCard = (typeof MOBILE_DASHBOARD_CARDS)[number];

export const MOBILE_DASHBOARD_CARD_DEFS: Record<MobileDashboardCard, { label: string; description: string; levels: MobileWorkspaceLevel[]; module: MobileModuleKey }> = {
  greeting: { label: 'Greeting', description: 'Good morning, the person’s name, photo and the welcome message.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'dashboard' },
  quick_actions: { label: 'Quick actions', description: 'Shortcut buttons the Super Workspace chooses.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'dashboard' },
  attendance: { label: 'Attendance', description: 'Checked in or not, time worked today and a one-tap check-in.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'attendance' },
  role_dashboard: { label: 'Performance dashboard', description: 'The organisation, team or personal dashboard, set up under Role dashboards.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'dashboard' },
  todays_target: { label: 'Today’s target', description: 'Companies to create today and progress so far.', levels: ['EXECUTIVE', 'MANAGER'], module: 'targets' },
  leads_today: { label: 'Companies today', description: 'Companies created today.', levels: ['EXECUTIVE', 'MANAGER', 'SUPER'], module: 'companies' },
  pending_follow_ups: { label: 'Pending follow-ups', description: 'Follow-ups due today and overdue.', levels: ['EXECUTIVE', 'MANAGER'], module: 'follow_ups' },
  my_tasks: { label: 'My tasks', description: 'Open tasks assigned to me.', levels: ['EXECUTIVE', 'MANAGER', 'SUPER'], module: 'tasks' },
  personal_performance: { label: 'My performance', description: 'Companies, calls and won deals this month.', levels: ['EXECUTIVE'], module: 'dashboard' },
  team_performance: { label: 'Team performance', description: 'The team’s companies, follow-ups and wins.', levels: ['MANAGER'], module: 'dashboard' },
  executive_ranking: { label: 'Executive ranking', description: 'Executives ranked by achievement.', levels: ['MANAGER', 'SUPER'], module: 'dashboard' },
  team_tasks: { label: 'Team tasks', description: 'Open and overdue tasks of the team.', levels: ['MANAGER', 'SUPER'], module: 'tasks' },
  organisation_performance: { label: 'Organisation performance', description: 'Sales across the organisation.', levels: ['SUPER'], module: 'dashboard' },
  workspace_performance: { label: 'Manager and executive performance', description: 'Each workspace’s results side by side.', levels: ['SUPER'], module: 'dashboard' },
  targets_achievement: { label: 'Targets and achievement', description: 'Targets set and how much is achieved.', levels: ['SUPER', 'MANAGER'], module: 'targets' },
  pipeline_summary: { label: 'Pipeline', description: 'Open deals by stage.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'deals' },
  announcements: { label: 'Announcements', description: 'Important notices from the organisation.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'notifications' },
  recent_notifications: { label: 'Recent notifications', description: 'The latest unread notifications.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'notifications' },
  special_days: { label: 'Birthdays and special days', description: 'Teammates’ birthdays and work anniversaries.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'], module: 'dashboard' },
};

export const MOBILE_NOTIFICATION_TYPES = ['task_assigned', 'task_due_soon', 'task_overdue', 'chat_message', 'lead_assigned', 'follow_up_reminder', 'target_update', 'announcement', 'account_status', 'approval'] as const;
export type MobileNotificationType = (typeof MOBILE_NOTIFICATION_TYPES)[number];

/** Things the phone can do with a record beyond editing it. */
export const MOBILE_PHONE_ACTIONS = ['call', 'email', 'whatsapp', 'directions', 'share'] as const;
export type MobilePhoneAction = (typeof MOBILE_PHONE_ACTIONS)[number];


/** Colour themes the app offers; 'brand' is the organisation's own primary and accent colours from Branding. */
export const MOBILE_PALETTES = ['brand', 'ember', 'ocean', 'aurora', 'forest', 'sunset', 'midnight'] as const;
export type MobilePaletteKey = (typeof MOBILE_PALETTES)[number];
export const MOBILE_PALETTE_DEFS: Record<MobilePaletteKey, { label: string; primary: string; accent: string; glow: string }> = {
  brand: { label: 'Our brand', primary: '#E02424', accent: '#F97316', glow: '#FFC857' },
  ember: { label: 'Ember', primary: '#E11D48', accent: '#F97316', glow: '#FB7185' },
  ocean: { label: 'Ocean', primary: '#0284C7', accent: '#06B6D4', glow: '#22D3EE' },
  aurora: { label: 'Aurora', primary: '#7C3AED', accent: '#14B8A6', glow: '#A78BFA' },
  forest: { label: 'Forest', primary: '#059669', accent: '#84CC16', glow: '#34D399' },
  sunset: { label: 'Sunset', primary: '#EA580C', accent: '#DB2777', glow: '#FDBA74' },
  midnight: { label: 'Midnight', primary: '#4F46E5', accent: '#EAB308', glow: '#818CF8' },
};
export const MOBILE_THEME_MODES = ['system', 'light', 'dark'] as const;
export type MobileThemeMode = (typeof MOBILE_THEME_MODES)[number];

/** Notification sound categories. Every notification type falls in one (see MOBILE_SOUND_CATEGORY_OF). */
export const MOBILE_SOUND_CATEGORIES = ['task', 'approval', 'rejection', 'attendance', 'announcement', 'reminder', 'message', 'success', 'warning', 'general'] as const;
export type MobileSoundCategory = (typeof MOBILE_SOUND_CATEGORIES)[number];
export const MOBILE_SOUND_CATEGORY_LABELS: Record<MobileSoundCategory, string> = {
  task: 'New and assigned tasks',
  approval: 'Approvals',
  rejection: 'Rejections',
  attendance: 'Attendance',
  announcement: 'Announcements',
  reminder: 'Reminders and follow-ups',
  message: 'Chat messages',
  success: 'Wins and success',
  warning: 'Warnings and overdue',
  general: 'Everything else',
};
/** The app's own sounds, generated for SampForce (no third-party audio, no licence). 'none' = silent. */
export const MOBILE_SOUNDS = ['none', 'chime', 'pop', 'bell', 'ding', 'marimba', 'sparkle', 'soft', 'alert', 'swoosh', 'drop'] as const;
export type MobileSoundKey = (typeof MOBILE_SOUNDS)[number];
export const MOBILE_SOUND_LABELS: Record<MobileSoundKey, string> = {
  none: 'No sound',
  chime: 'Chime',
  pop: 'Pop',
  bell: 'Bell',
  ding: 'Ding',
  marimba: 'Marimba',
  sparkle: 'Sparkle',
  soft: 'Soft tap',
  alert: 'Alert',
  swoosh: 'Swoosh',
  drop: 'Drop',
};
const DEFAULT_SOUND: Record<MobileSoundCategory, MobileSoundKey> = {
  task: 'marimba',
  approval: 'sparkle',
  rejection: 'drop',
  attendance: 'soft',
  announcement: 'bell',
  reminder: 'ding',
  message: 'pop',
  success: 'chime',
  warning: 'alert',
  general: 'swoosh',
};

/**
 * Which sound category a notification type (the server's `type`, such as task.assigned or approval.rejected) uses.
 * The first matching rule wins; anything unknown is 'general'.
 */
export function soundCategoryOf(type: string): MobileSoundCategory {
  const t = type.toLowerCase();
  if (/reject|declin|denied/.test(t)) return 'rejection';
  if (/approv/.test(t)) return 'approval';
  if (/overdue|fail|warning|blocked|limit|expir/.test(t)) return 'warning';
  if (/chat|message|mention/.test(t)) return 'message';
  if (/announce/.test(t)) return 'announcement';
  if (/team\.status|attendance|check(ed)?_?(in|out)/.test(t)) return 'attendance';
  if (/remind|due|follow_?up/.test(t)) return 'reminder';
  if (/won|complete|achiev|award|recogn|celebrat|success/.test(t)) return 'success';
  if (/task/.test(t)) return 'task';
  return 'general';
}

/** The Android channel for a category with its sound and vibration, such as `sf-task-chime-v`. Phone and push share it. */
export function mobileSoundChannelId(category: MobileSoundCategory, sound: MobileSoundKey, vibrate: boolean): string {
  return `sf-${category}-${sound}-${vibrate ? 'v' : 'q'}`;
}

/**
 * How a push for this notification type sounds while the app is closed (ADR 0122): the organisation's choice for its
 * category. Android plays the channel's sound (the phone makes these channels when it loads its configuration); iOS
 * plays the named file. Silent mode, Do Not Disturb and Focus still apply, because the phone's own system plays it.
 */
export function pushSoundFor(sounds: MobileAppConfig['sounds'], type: string): { category: MobileSoundCategory; channelId: string; sound: string | null; vibrate: boolean } {
  return pushSoundForCategory(sounds, soundCategoryOf(type));
}

/** pushSoundFor for a category: the phone uses it to make every category's channel ahead of time. */
export function pushSoundForCategory(sounds: MobileAppConfig['sounds'], category: MobileSoundCategory): { category: MobileSoundCategory; channelId: string; sound: string | null; vibrate: boolean } {
  const c = sounds.categories[category];
  const play = sounds.enabled && c.enabled && c.sound !== 'none';
  const vibrate = c.enabled && c.vibrate;
  return { category, channelId: mobileSoundChannelId(category, play ? c.sound : 'none', vibrate), sound: play ? `${c.sound}.wav` : null, vibrate };
}

/** Shortcut buttons for the dashboard's Quick actions card; each needs its module (and create rights where it adds). */
export const MOBILE_QUICK_ACTIONS = ['add_company', 'add_contact', 'add_follow_up', 'add_task', 'check_in', 'ask_approval', 'open_chat', 'open_targets'] as const;
export type MobileQuickAction = (typeof MOBILE_QUICK_ACTIONS)[number];
export const MOBILE_QUICK_ACTION_DEFS: Record<MobileQuickAction, { label: string; module: MobileModuleKey; needsCreate: boolean }> = {
  add_company: { label: 'Add company', module: 'companies', needsCreate: true },
  add_contact: { label: 'Add contact', module: 'contacts', needsCreate: true },
  add_follow_up: { label: 'Add follow-up', module: 'follow_ups', needsCreate: true },
  add_task: { label: 'Add task', module: 'tasks', needsCreate: true },
  check_in: { label: 'Check in or out', module: 'attendance', needsCreate: false },
  ask_approval: { label: 'Ask for approval', module: 'approvals', needsCreate: false },
  open_chat: { label: 'Open chat', module: 'chat', needsCreate: false },
  open_targets: { label: 'Open my targets', module: 'targets', needsCreate: false },
};

export const MOBILE_BANNER_TONES = ['info', 'success', 'warning', 'celebrate'] as const;
export type MobileBannerTone = (typeof MOBILE_BANNER_TONES)[number];
export const MOBILE_ONBOARDING_ICONS = ['rocket', 'sparkles', 'trophy', 'people', 'flash', 'shield-checkmark', 'heart', 'globe'] as const;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour such as #00D9FF');
const levelRecord = <T extends z.ZodTypeAny>(item: T) => z.object({ SUPER: item, MANAGER: item, EXECUTIVE: item }).strict();

/** A logo is kept as a small data URL with the configuration, so a published version carries the logo it had. */
export const MOBILE_LOGO_MAX_CHARS = 400_000;
export const mobileLogoSchema = z
  .string()
  .max(MOBILE_LOGO_MAX_CHARS, 'The logo is too large. Use an image under 250 KB.')
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Use a PNG, JPEG or WebP image.');

export const mobileBrandingSchema = z
  .object({
    appName: z.string().trim().min(2, 'Use 2 to 30 characters for the app name.').max(30, 'Use 2 to 30 characters for the app name.'),
    primaryColor: hex,
    accentColor: hex,
    theme: z.enum(['system', 'light', 'dark']),
    /** null shows the organisation's initials. */
    logoDataUrl: mobileLogoSchema.nullable(),
  })
  .strict();


const text = (max: number, msg: string) => z.string().trim().max(max, msg);

export const mobileAppearanceSchema = z
  .object({
    /** Modes people may pick. At least one. */
    modes: z.array(z.enum(MOBILE_THEME_MODES)).min(1, 'Allow at least one mode.'),
    /** Colour themes people may pick. At least one. */
    palettes: z.array(z.enum(MOBILE_PALETTES)).min(1, 'Allow at least one colour theme.'),
    defaultMode: z.enum(MOBILE_THEME_MODES),
    defaultPalette: z.enum(MOBILE_PALETTES),
    /** People may choose their own mode and colour theme among the allowed ones. Off = everyone gets the defaults. */
    personalChoice: z.boolean(),
    /** 'full' moving backgrounds and 3D cards, 'reduced' gentle fades only, 'off' no motion. The phone's own reduce-motion setting always wins. */
    motion: z.enum(['full', 'reduced', 'off']),
  })
  .strict();
export type MobileAppearance = z.infer<typeof mobileAppearanceSchema>;

const soundSettingSchema = z.object({ enabled: z.boolean(), sound: z.enum(MOBILE_SOUNDS), vibrate: z.boolean() }).strict();
export const mobileSoundsSchema = z
  .object({
    /** Sounds on at all. Off = every notification is silent (it still shows). */
    enabled: z.boolean(),
    categories: z.record(z.enum(MOBILE_SOUND_CATEGORIES), soundSettingSchema),
    /** People may turn categories off, change the sound and vibration for themselves. */
    personalChoice: z.boolean(),
  })
  .strict();
export type MobileSounds = z.infer<typeof mobileSoundsSchema>;

export const mobileWelcomeSchema = z
  .object({
    /** Good morning / afternoon / evening with the person's first name. */
    greeting: z.boolean(),
    /** A line under the greeting, such as "Ready to make today productive?". Empty = a rotating built-in line. */
    message: text(140, 'Use up to 140 characters.'),
    /** Shown on the sign-in screen above the form. Empty = the built-in line. */
    signInMessage: text(140, 'Use up to 140 characters.'),
    onboarding: z
      .object({
        enabled: z.boolean(),
        slides: z
          .array(z.object({ title: text(60, 'Use up to 60 characters.').min(1, 'Give the slide a title.'), body: text(200, 'Use up to 200 characters.'), icon: z.enum(MOBILE_ONBOARDING_ICONS) }).strict())
          .max(5, 'Use up to 5 slides.'),
      })
      .strict(),
    banner: z
      .object({
        enabled: z.boolean(),
        text: text(160, 'Use up to 160 characters.'),
        tone: z.enum(MOBILE_BANNER_TONES),
        /** The module the banner opens when tapped, or null. */
        module: z.enum(MOBILE_MODULES).nullable(),
      })
      .strict(),
  })
  .strict();
export type MobileWelcome = z.infer<typeof mobileWelcomeSchema>;

export const mobileSecuritySchema = z
  .object({
    /** Offer "Remember me" on sign-in. Off = every phone signs in again after the short session ends. */
    rememberMe: z.boolean(),
    /** How long a remembered phone stays signed in, in days. */
    rememberDays: z.number().int().min(1, 'Use 1 to 90 days.').max(90, 'Use 1 to 90 days.'),
    /** How long a phone that did not tick "Remember me" stays signed in, in hours. */
    sessionHours: z.number().int().min(1, 'Use 1 to 24 hours.').max(24, 'Use 1 to 24 hours.'),
    /** Offer fingerprint or face unlock on phones that have it. */
    biometrics: z.boolean(),
    /** Ask for the fingerprint or face again after the app was in the background this many minutes (0 = never). */
    lockAfterMinutes: z.number().int().min(0).max(240),
    /** Keep the last configuration and the records already opened on the phone while offline. */
    offlineCache: z.boolean(),
  })
  .strict();
export type MobileSecurity = z.infer<typeof mobileSecuritySchema>;

const moduleSettingSchema = z.object({ enabled: z.boolean(), levels: levelRecord(recordRuleSchema) }).strict();
const fieldKeySchema = z.string().regex(/^(cf\.)?[A-Za-z][A-Za-z0-9_]{0,60}$/, 'Use a field from the list.');

/**
 * What the Super Workspace edits. Anything left out falls back to the defaults (`normalizeMobileConfig`), so an older
 * saved configuration keeps working when a module or field is added.
 */
export const mobileAppConfigSchema = z
  .object({
    branding: mobileBrandingSchema,
    modules: z.record(z.enum(MOBILE_MODULES), moduleSettingSchema),
    /** module -> field key (built in, or `cf.<key>` for a custom field) -> level -> rule. */
    fields: z.record(z.enum(['companies', 'contacts', 'follow_ups', 'tasks', 'deals']), z.record(fieldKeySchema, levelRecord(fieldRuleSchema))),
    /** Dashboard cards per level, in the order shown. A card that is not listed is off. */
    dashboard: levelRecord(z.array(z.object({ card: z.enum(MOBILE_DASHBOARD_CARDS), showChart: z.boolean() }).strict()).max(MOBILE_DASHBOARD_CARDS.length)),
    /** Bottom tabs per level, in order (up to 5). Every other module the person can use goes under More. */
    navigation: levelRecord(z.array(z.enum(MOBILE_MODULES)).max(5, 'Choose up to 5 tabs.')),
    chat: z.object({ enabled: z.boolean() }).strict(),
    notifications: z.object({ enabled: z.boolean(), types: z.record(z.enum(MOBILE_NOTIFICATION_TYPES), z.boolean()) }).strict(),
    profilePictures: z.object({ visible: z.boolean() }).strict(),
    phoneActions: levelRecord(z.array(z.enum(MOBILE_PHONE_ACTIONS)).max(MOBILE_PHONE_ACTIONS.length)),
    /* Added with the redesign (ADR 0122). Optional so configurations saved before it still read; defaults fill them. */
    appearance: mobileAppearanceSchema.optional(),
    sounds: mobileSoundsSchema.optional(),
    welcome: mobileWelcomeSchema.optional(),
    security: mobileSecuritySchema.optional(),
    quickActions: levelRecord(z.array(z.enum(MOBILE_QUICK_ACTIONS)).max(6, 'Choose up to 6 quick actions.')).optional(),
    /** Role dashboards (ADR 0123). */
    insights: mobileInsightsSchema.optional(),
  })
  .strict();
export type MobileAppConfigInput = z.infer<typeof mobileAppConfigSchema>;

/** A configuration with every module, field, level and type filled in. */
export interface MobileAppConfig {
  branding: z.infer<typeof mobileBrandingSchema>;
  modules: Record<MobileModuleKey, { enabled: boolean; levels: Record<MobileWorkspaceLevel, RecordRule> }>;
  fields: Record<MobileRecordModule, Record<string, Record<MobileWorkspaceLevel, FieldRule>>>;
  dashboard: Record<MobileWorkspaceLevel, { card: MobileDashboardCard; showChart: boolean }[]>;
  navigation: Record<MobileWorkspaceLevel, MobileModuleKey[]>;
  chat: { enabled: boolean };
  notifications: { enabled: boolean; types: Record<MobileNotificationType, boolean> };
  profilePictures: { visible: boolean };
  phoneActions: Record<MobileWorkspaceLevel, MobilePhoneAction[]>;
  appearance: MobileAppearance;
  sounds: { enabled: boolean; personalChoice: boolean; categories: Record<MobileSoundCategory, { enabled: boolean; sound: MobileSoundKey; vibrate: boolean }> };
  welcome: MobileWelcome;
  security: MobileSecurity;
  quickActions: Record<MobileWorkspaceLevel, MobileQuickAction[]>;
  insights: MobileInsightsSettings;
}

export const mobilePublishSchema = z.object({ note: z.string().trim().max(200).optional() }).strict();
export const mobileRollbackSchema = z.object({ version: z.number().int().min(1) }).strict();

export function defaultAppearance(): MobileAppearance {
  return { modes: [...MOBILE_THEME_MODES], palettes: [...MOBILE_PALETTES], defaultMode: 'system', defaultPalette: 'brand', personalChoice: true, motion: 'full' };
}
export function defaultSounds(): MobileAppConfig['sounds'] {
  return {
    enabled: true,
    personalChoice: true,
    categories: Object.fromEntries(MOBILE_SOUND_CATEGORIES.map((c) => [c, { enabled: true, sound: DEFAULT_SOUND[c], vibrate: c !== 'general' }])) as MobileAppConfig['sounds']['categories'],
  };
}
export function defaultWelcome(): MobileWelcome {
  return {
    greeting: true,
    message: '',
    signInMessage: '',
    onboarding: {
      enabled: true,
      slides: [
        { title: 'Your whole day in one place', body: 'Targets, follow-ups, tasks and approvals, ready the moment you open the app.', icon: 'rocket' },
        { title: 'Never miss a beat', body: 'Every notification has its own sound, so you know what came in without looking.', icon: 'flash' },
        { title: 'Make it yours', body: 'Pick light, dark or a colour theme. Your organisation keeps everything secure.', icon: 'sparkles' },
      ],
    },
    banner: { enabled: false, text: '', tone: 'info', module: null },
  };
}
export function defaultSecurity(): MobileSecurity {
  return { rememberMe: true, rememberDays: 30, sessionHours: 12, biometrics: true, lockAfterMinutes: 0, offlineCache: true };
}
const DEFAULT_QUICK_ACTIONS: Record<MobileWorkspaceLevel, MobileQuickAction[]> = {
  SUPER: ['add_company', 'add_task', 'ask_approval', 'open_chat'],
  MANAGER: ['add_company', 'add_task', 'check_in', 'open_chat'],
  EXECUTIVE: ['add_company', 'add_follow_up', 'check_in', 'add_contact'],
};

const ALL = <T>(v: T): Record<MobileWorkspaceLevel, T> => ({ SUPER: v, MANAGER: v, EXECUTIVE: v });

function defaultRecordRule(level: MobileWorkspaceLevel, records: boolean): RecordRule {
  if (!records) return { view: true, create: false, edit: false, delete: false };
  return { view: true, create: true, edit: true, delete: level === 'SUPER' };
}

/** The built-in rule for a field: everything a level may do with the record, sensitive fields hidden from Executives. */
export function defaultFieldRule(def: MobileFieldDef | undefined, level: MobileWorkspaceLevel): FieldRule {
  const view = !(def?.sensitive && level === 'EXECUTIVE');
  const change = view && !def?.readOnly;
  return { view, edit: change, create: change, delete: change && !def?.required };
}

const DEFAULT_TABS: Record<MobileWorkspaceLevel, MobileModuleKey[]> = {
  SUPER: ['dashboard', 'companies', 'deals', 'chat', 'profile'],
  MANAGER: ['dashboard', 'companies', 'tasks', 'chat', 'profile'],
  EXECUTIVE: ['dashboard', 'companies', 'follow_ups', 'tasks', 'profile'],
};

/** The layout phones use until the Super Workspace publishes its own. */
export function defaultMobileConfig(): MobileAppConfig {
  return normalizeMobileConfig({
    branding: { appName: 'SampForce', primaryColor: '#E02424', accentColor: '#F97316', theme: 'system', logoDataUrl: null },
    modules: {},
    fields: {},
    dashboard: Object.fromEntries(MOBILE_LEVELS.map((l) => [l, MOBILE_DASHBOARD_CARDS.filter((c) => MOBILE_DASHBOARD_CARD_DEFS[c].levels.includes(l)).map((card) => ({ card, showChart: true }))])) as MobileAppConfigInput['dashboard'],
    navigation: DEFAULT_TABS,
    chat: { enabled: true },
    notifications: { enabled: true, types: {} },
    profilePictures: { visible: true },
    phoneActions: ALL([...MOBILE_PHONE_ACTIONS]),
    appearance: defaultAppearance(),
    sounds: defaultSounds(),
    welcome: defaultWelcome(),
    security: defaultSecurity(),
    quickActions: DEFAULT_QUICK_ACTIONS,
    insights: defaultInsights(),
  });
}

/**
 * Fills in what is missing and makes the rules consistent, the same way on the web and the API:
 * - required modules stay on, and every level can at least view them;
 * - a level cannot create, edit or delete records it cannot view, and modules without records only show;
 * - view is the floor for a field: no editing, setting or clearing a field the level cannot see;
 * - read-only fields can never be changed on the phone, required fields are always shown and never cleared;
 * - dashboard cards are kept only for levels they suit, once each; tabs only for enabled modules, once each.
 */
export function normalizeMobileConfig(input: MobileAppConfigInput): MobileAppConfig {
  const modules = {} as MobileAppConfig['modules'];
  for (const def of MOBILE_MODULE_DEFS) {
    const given = input.modules[def.key];
    const levels = {} as Record<MobileWorkspaceLevel, RecordRule>;
    for (const level of MOBILE_LEVELS) {
      const r = given?.levels[level] ?? defaultRecordRule(level, def.records);
      const view = def.required ? true : r.view;
      levels[level] = { view, create: def.records && view && r.create, edit: def.records && view && r.edit, delete: def.records && view && r.delete };
    }
    modules[def.key] = { enabled: def.required ? true : (given?.enabled ?? true), levels };
  }

  const fields = {} as MobileAppConfig['fields'];
  for (const module of MOBILE_RECORD_MODULES) {
    const given = input.fields[module] ?? {};
    const out: Record<string, Record<MobileWorkspaceLevel, FieldRule>> = {};
    const builtIn = MOBILE_FIELDS[module];
    const keys = [...builtIn.map((f) => f.key), ...Object.keys(given).filter((k) => k.startsWith('cf.'))];
    for (const key of keys) {
      const def = builtIn.find((f) => f.key === key);
      const perLevel = {} as Record<MobileWorkspaceLevel, FieldRule>;
      for (const level of MOBILE_LEVELS) {
        const r = given[key]?.[level] ?? defaultFieldRule(def, level);
        const view = def?.required ? true : r.view;
        const change = view && !def?.readOnly;
        perLevel[level] = { view, edit: change && r.edit, create: change && r.create, delete: change && !def?.required && r.delete };
      }
      out[key] = perLevel;
    }
    fields[module] = out;
  }

  const dashboard = {} as MobileAppConfig['dashboard'];
  const navigation = {} as MobileAppConfig['navigation'];
  const phoneActions = {} as MobileAppConfig['phoneActions'];
  // A configuration saved before ADR 0122 has no welcome or appearance section: its home screen always showed the
  // greeting, the newest notifications and special days, so those cards (and the new quick actions and attendance)
  // are put in for it, keeping what people saw. Once saved again, the Super Workspace's own list is kept as it is.
  const legacy = !input.welcome && !input.appearance;
  for (const level of MOBILE_LEVELS) {
    const seen = new Set<MobileDashboardCard>();
    const given = legacy
      ? [...(['greeting', 'quick_actions', 'attendance', 'role_dashboard'] as const).map((card) => ({ card, showChart: true })), ...input.dashboard[level], ...(['recent_notifications', 'special_days'] as const).map((card) => ({ card, showChart: true }))]
      : input.dashboard[level];
    dashboard[level] = given.filter((c) => MOBILE_DASHBOARD_CARD_DEFS[c.card].levels.includes(level) && !seen.has(c.card) && seen.add(c.card));
    navigation[level] = [...new Set(input.navigation[level])].filter((m) => modules[m].enabled && modules[m].levels[level].view).slice(0, 5);
    phoneActions[level] = [...new Set(input.phoneActions[level])];
  }

  const types = Object.fromEntries(MOBILE_NOTIFICATION_TYPES.map((t) => [t, input.notifications.types[t] ?? true])) as Record<MobileNotificationType, boolean>;

  // Appearance: the defaults must be among the allowed choices.
  const ap = input.appearance ?? defaultAppearance();
  const modes = MOBILE_THEME_MODES.filter((m) => ap.modes.includes(m));
  const palettes = MOBILE_PALETTES.filter((p) => ap.palettes.includes(p));
  const appearance: MobileAppearance = {
    modes: modes.length ? modes : ['system'],
    palettes: palettes.length ? palettes : ['brand'],
    defaultMode: modes.includes(ap.defaultMode) ? ap.defaultMode : (modes[0] ?? 'system'),
    defaultPalette: palettes.includes(ap.defaultPalette) ? ap.defaultPalette : (palettes[0] ?? 'brand'),
    personalChoice: ap.personalChoice,
    motion: ap.motion,
  };
  const sd = defaultSounds();
  const sounds: MobileAppConfig['sounds'] = {
    enabled: input.sounds?.enabled ?? sd.enabled,
    personalChoice: input.sounds?.personalChoice ?? sd.personalChoice,
    categories: Object.fromEntries(MOBILE_SOUND_CATEGORIES.map((c) => [c, { ...(input.sounds?.categories[c] ?? sd.categories[c]) }])) as MobileAppConfig['sounds']['categories'],
  };
  const quickActions = {} as MobileAppConfig['quickActions'];
  for (const level of MOBILE_LEVELS) {
    const given = input.quickActions?.[level] ?? DEFAULT_QUICK_ACTIONS[level];
    quickActions[level] = [...new Set(given)].filter((a) => {
      const m = modules[MOBILE_QUICK_ACTION_DEFS[a].module];
      return m.enabled && m.levels[level].view && (!MOBILE_QUICK_ACTION_DEFS[a].needsCreate || m.levels[level].create);
    });
  }
  return {
    branding: input.branding,
    modules,
    fields,
    dashboard,
    navigation,
    chat: { enabled: modules.chat.enabled && input.chat.enabled },
    notifications: { enabled: input.notifications.enabled, types },
    profilePictures: input.profilePictures,
    phoneActions,
    appearance,
    sounds,
    // Copies, so editing a normalised configuration never changes the one it came from.
    welcome: input.welcome ? (JSON.parse(JSON.stringify(input.welcome)) as MobileWelcome) : defaultWelcome(),
    security: input.security ? { ...input.security } : defaultSecurity(),
    quickActions,
    insights: normalizeInsights(input.insights),
  };
}

/** One module as the signed-in person may use it on the phone. */
export interface MobileResolvedModule {
  key: MobileModuleKey;
  create: boolean;
  edit: boolean;
  delete: boolean;
}

/** The configuration for one person: only what their level, plan and role allow. The phone draws exactly this. */
export interface MobileResolvedConfig {
  level: MobileWorkspaceLevel;
  branding: MobileAppConfig['branding'];
  modules: MobileResolvedModule[];
  /** Only the fields the person may see; each says what they may do with it. */
  fields: Partial<Record<MobileRecordModule, Record<string, Omit<FieldRule, 'view'>>>>;
  dashboard: { card: MobileDashboardCard; showChart: boolean }[];
  tabs: MobileModuleKey[];
  more: MobileModuleKey[];
  chat: { enabled: boolean };
  notifications: { enabled: boolean; types: MobileNotificationType[] };
  profilePictures: { visible: boolean };
  phoneActions: MobilePhoneAction[];
  appearance: MobileAppearance;
  /** Only categories with sound on; a category left out is silent. Empty when sounds are off. */
  sounds: MobileAppConfig['sounds'];
  welcome: MobileWelcome;
  security: MobileSecurity;
  quickActions: MobileQuickAction[];
  /** The level's role dashboard settings; null when its card is not on this person's home screen. */
  insights: MobileInsightsLevel | null;
}

export interface MobileAccessContext {
  level: MobileWorkspaceLevel;
  /** Effective features of the person's workspace (the plan, narrowed down the hierarchy, ADR 0071). */
  features: readonly string[];
  /** The workspace's action grants (ADR 0071). Left out by the web preview, which shows the configuration alone. */
  actions?: ActionGrants;
  /** The person's role permissions. */
  permissions: readonly string[];
}

/** Black or white, whichever reads better on a branding colour (WCAG relative luminance). Web preview and app share it. */
export function readableTextOn(hex: string): '#FFFFFF' | '#000000' {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#FFFFFF' : '#000000';
}

/** Narrows a configuration to one person. Used by the API for the phone and by the web for the preview. */
export function resolveMobileConfig(config: MobileAppConfig, who: MobileAccessContext): MobileResolvedConfig {
  const { level } = who;
  const features = new Set(who.features);
  const perms = new Set(who.permissions);
  const modules: MobileResolvedModule[] = [];
  for (const def of MOBILE_MODULE_DEFS) {
    const m = config.modules[def.key];
    const rule = m.levels[level];
    if (!m.enabled || !rule.view) continue;
    if (def.feature && !features.has(def.feature)) continue;
    if (def.permission && !perms.has(def.permission.read)) continue;
    const granted = (action: WorkspaceAction) => !who.actions || !def.feature || actionAllowed(who.actions, def.feature as FeatureKey, action);
    if (!granted('view')) continue;
    const write = !def.permission || perms.has(def.permission.write);
    modules.push({ key: def.key, create: write && rule.create && granted('create'), edit: write && rule.edit && granted('edit'), delete: write && rule.delete && granted('delete') });
  }
  const open = new Map(modules.map((m) => [m.key, m]));
  const fields: MobileResolvedConfig['fields'] = {};
  for (const module of MOBILE_RECORD_MODULES) {
    const m = open.get(module);
    if (!m) continue;
    const out: Record<string, Omit<FieldRule, 'view'>> = {};
    for (const [key, rules] of Object.entries(config.fields[module])) {
      const r = rules[level];
      if (r.view) out[key] = { edit: m.edit && r.edit, create: m.create && r.create, delete: m.edit && r.delete };
    }
    fields[module] = out;
  }
  const tabs = config.navigation[level].filter((k) => open.has(k));
  return {
    level,
    branding: config.branding,
    modules,
    fields,
    dashboard: config.dashboard[level].filter((c) => open.has(MOBILE_DASHBOARD_CARD_DEFS[c.card].module)),
    tabs,
    more: modules.map((m) => m.key).filter((k) => !tabs.includes(k)),
    chat: { enabled: config.chat.enabled && open.has('chat') },
    notifications: { enabled: config.notifications.enabled, types: config.notifications.enabled ? MOBILE_NOTIFICATION_TYPES.filter((t) => config.notifications.types[t]) : [] },
    profilePictures: config.profilePictures,
    phoneActions: config.phoneActions[level],
    appearance: config.appearance,
    sounds: config.sounds,
    welcome: { ...config.welcome, banner: { ...config.welcome.banner, module: config.welcome.banner.module && open.has(config.welcome.banner.module) ? config.welcome.banner.module : null } },
    security: config.security,
    quickActions: config.quickActions[level].filter((a) => {
      const m = open.get(MOBILE_QUICK_ACTION_DEFS[a].module);
      return !!m && (!MOBILE_QUICK_ACTION_DEFS[a].needsCreate || m.create);
    }),
    insights: open.has('dashboard') && config.dashboard[level].some((c) => c.card === 'role_dashboard') ? { ...config.insights[level], sections: [...config.insights[level].sections], kpis: [...config.insights[level].kpis] } : null,
  };
}

/** A published version, as the Configuration Center lists it. */
export interface MobileConfigVersionRow {
  version: number;
  publishedAt: string;
  publishedBy: string | null;
  note: string | null;
  /** The older version this one put back, for a rollback. */
  restoredFrom: number | null;
}

/** Everything the Super Workspace's Configuration Center needs. */
export interface MobileConfigCenter {
  draft: MobileAppConfig;
  draftUpdatedAt: string | null;
  draftUpdatedBy: string | null;
  /** The draft differs from the published version (or nothing is published yet). */
  unpublishedChanges: boolean;
  published: MobileConfigVersionRow | null;
  versions: MobileConfigVersionRow[];
  /** Custom fields that can be shown on the phone, per module. */
  customFields: Partial<Record<MobileRecordModule, { key: string; label: string }[]>>;
  /** The plan's features, so the screen can say which modules the plan leaves out. */
  features: string[];
}

/** What the phone gets from GET /mobile/config. `unchanged` when it already has this version. */
export interface MobileConfigResponse {
  version: number;
  unchanged: boolean;
  config: MobileResolvedConfig | null;
  /**
   * A short hash of the configuration resolved for this person. It changes when a new version is published and also
   * when their workspace's permissions or plan change, which do not move the version number. Live sync compares it.
   */
  fingerprint?: string;
}

/** GET /mobile/config/live: held open until this person's configuration changes or `wait` seconds pass. */
export const mobileConfigLiveQuerySchema = z
  .object({
    fingerprint: z.string().regex(/^[a-f0-9]{8,64}$/).optional(),
    wait: z.coerce.number().int().min(0).max(50).default(25),
  })
  .strict();

/** A small, stable hash (FNV-1a, 32 bit, hex) of a resolved configuration. API and phone use the same function. */
export function mobileConfigFingerprint(config: MobileResolvedConfig): string {
  const json = JSON.stringify(config);
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) {
    h ^= json.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16).padStart(8, '0')}${json.length.toString(16).padStart(8, '0')}`;
}
