import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CALL_OUTCOME_LABELS, CALL_STATUS_LABELS, CALL_WINDOW_LABELS, DIALER_AUTH_LABELS, DIALER_CAPABILITIES, DIALER_CATEGORY_LABELS, DIALER_PLACEHOLDERS, DIALER_PRESETS, DIALER_PROVIDERS, ENQUIRY_CATEGORY_LABELS, ENQUIRY_STATUS_LABELS, ENQUIRY_TYPE_LABELS, METRIC_RULE, OUTCOME_ACTION_LABELS, RANKING_METRIC_LABEL, RECORDING_SOURCE_LABELS, SUPER_TASK_NOTICES_LABEL, TARGET_METRIC_LABEL, TASK_CADENCE_LABEL, TASK_PLAN_DURATION_LABEL, TASK_PLAN_STATUS_LABEL, TASK_STATUS_LABEL, WEEKDAY_SHORT } from '@dealflow/types';
import { DELIVERY_EVIDENCE_LABELS, PROBLEM_STOPPED_BY_LABELS, SUPPRESSION_REASON_LABELS, EMAIL_INSIGHT_STATUS_HELP, EMAIL_INSIGHT_STATUS_LABELS, EVENT_CERTAINTY_LABELS, EVENT_SOURCE_LABELS, TRACKED_EMAIL_SOURCE_LABELS, TRACKED_EVENT_LABELS, UNCERTAIN_REASON_LABELS } from '@dealflow/types';
import { INTEGRATION_AVAILABILITY_LABELS, INTEGRATION_CATEGORY_LABELS, INTEGRATION_STATUS_LABELS, ORG_INTEGRATION_STATE_LABELS } from '@dealflow/types';
import { CLIENT_ACCOUNT_STATE_LABELS, CLIENT_ACTIVITY_LABELS, CLIENT_CALENDAR_SYNC_LABELS, CLIENT_CHAT_PRIORITY_LABELS, CLIENT_CHAT_STATUS_LABELS, CLIENT_MEETING_STATUS_LABELS, CLIENT_MEETING_TYPE_LABELS, CLIENT_NOTIFY_LABELS, CLIENT_REACTION_LABELS, CLIENT_SECTION_LABELS, CLIENT_SESSION_HEADER_NOTE, ORG_CLIENT_ACCESS_HELP, ORG_CLIENT_ACCESS_LABELS, ORG_DOCUMENT_STATUS_LABELS, ORG_MEDIA_TYPE_LABELS, ORG_SHOWCASE_ITEM_LABELS, ORG_SHOWCASE_KIND_LABELS } from '@dealflow/types';
import { ORG_ACTIVITY_LABELS, ORG_COMPLETENESS_FIELDS, ORG_CREDENTIAL_ACCESS_LABELS, ORG_CREDENTIAL_KIND_LABELS, ORG_DOCUMENT_CATEGORY_LABELS, ORG_DOCUMENT_VISIBILITY_LABELS, ORG_SHARE_SECTION_LABELS } from '@dealflow/types';
import {
  ENRICH_FIELD_LABELS,
  COMPANY_EMAIL_CTA_LABELS,
  COMPANY_EMAIL_PURPOSE_LABELS,
  COMPANY_EMAIL_RECIPIENT_LABELS,
  PERSONALISATION_LABELS,
  OPERATING_STATUSES,
  FIELD_SOURCE_LABELS,
  MOBILE_DASHBOARD_CARD_DEFS,
  MOBILE_FIELDS,
  MOBILE_MODULE_DEFS,
  MOBILE_PALETTE_DEFS,
  MOBILE_QUICK_ACTION_DEFS,
  MOBILE_SOUND_CATEGORY_LABELS,
  MOBILE_SOUND_LABELS,
  OWN_ACTION_SOUNDS,
  SOUND_EFFECT_LABELS,
  SOUND_EVENT_INFO,
  ACTIVITY_TYPES,
  DEFAULT_DEPARTMENTS,
  DEFAULT_DESIGNATIONS,
  DEFAULT_STATUSES,
  BID_TEMPLATES,
  CHURN_RISK,
  DATE_BUCKETS,
  DEAL_PRIORITIES,
  DEAL_RISK_LABELS,
  EMAIL_BLOCK_LABELS,
  EMAIL_INTENT_LABELS,
  EMAIL_NEXT_ACTION_LABELS,
  EMAIL_TONE_LABELS,
  EMAIL_STATUS_LABELS,
  ENROLL_SKIP_LABELS,
  INBOX_CATEGORY_LABELS,
  INBOX_STATUS_LABELS,
  LANGUAGES,
  SERVER_TEXT,
  LEAD_STATUSES,
  MEETING_PLATFORM_LABELS,
  MERGE_FIELDS,
  NEXT_ACTION_LABELS,
  PLAN_CATALOG,
  FEATURES,
  FEATURE_GROUPS,
  PROPOSAL_TEMPLATES,
  REPORT_CATALOG,
  REPORT_TEMPLATES,
  RULE_ACTION_LABELS,
  SSO_ERRORS,
  THEMES,
  TIMELINE_KIND_LABELS,
  TRIGGER_EVENTS,
  AI_AGENTS,
  BADGE_METRIC_LABELS,
  CAMPAIGN_CHANNELS,
  COMPETITION_METRIC_LABELS,
  DOMAIN_SOURCE_LABELS,
  FINDER_STATUS_LABELS,
  FORM_FIELD_LABELS,
  PORTAL_REQUEST_CATEGORY_LABELS,
  PORTAL_REQUEST_STATUS_LABELS,
  PORTAL_ROLE_LABELS,
  PROSPECT_IMPORT_FIELD_LABELS,
  PROSPECT_SOURCE_LABELS,
  SCORING_RULE_LABELS,
  SEGMENT_FIELDS,
  SEGMENT_OP_LABELS,
} from '@dealflow/types';
import { beforeAll, describe, expect, it } from 'vitest';
import { ENTITY_LABEL, titleCase } from '@/lib/crm';
import { MODULES, moduleKey } from '@/lib/navigation';
import { MOBILE_BANNER_TONE_LABEL, MOBILE_LEVEL_LABEL, MOBILE_MODE_LABEL, MOBILE_MOTION_LABEL, MOBILE_NOTIFICATION_LABEL, MOBILE_PHONE_ACTION_LABEL, MOBILE_SLIDE_ICON_LABEL } from '@/lib/mobile';
import { ENROLLMENT_LABEL } from '@/lib/sequences';
import { visitorLanguage } from '@/stores/regional';
import { ACTION_LABELS, CONDITION_FIELDS, EMAIL_TEMPLATES, OP_LABELS, TEMPLATES } from '@/app/app/automation/workflow-model';
import { en } from './messages/en';
import { PHRASE_TABLES, PHRASES } from './phrases';
import { allCatalogues } from './foreign';
import { loadCatalogue, translate, translateData, translatePlural } from './translate';

const CATALOGUES = allCatalogues();

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const PLURAL = /_(zero|one|two|few|many|other)$/;

// translate() reads the other languages from the chunk loaded on demand; the tests load them all first.
beforeAll(async () => {
  for (const l of LANGUAGES) await loadCatalogue(l.code);
});

describe('message catalogues', () => {
  it('has a catalogue for every language the API accepts', () => {
    expect(Object.keys(CATALOGUES).sort()).toEqual(LANGUAGES.map((l) => l.code).sort());
  });

  for (const [lang, messages] of Object.entries(CATALOGUES)) {
    it(`${lang}: translates every key, with the same placeholders and no unknown keys`, () => {
      const known = new Set([...Object.keys(en), ...Object.keys(PHRASES)]);
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        const text = messages[key];
        expect(text, `${lang} ${key}`).toBeTruthy();
        // A plural form may drop {count} ("one day ago"), but may never introduce a placeholder the source lacks.
        if (PLURAL.test(key)) for (const p of placeholders(text)) expect(placeholders(en[key]), `${lang} ${key}`).toContain(p);
        else expect(placeholders(text), `${lang} ${key}`).toEqual(placeholders(en[key]));
      }
      for (const key of Object.keys(messages)) {
        if (!known.has(key)) expect(PLURAL.test(key) && known.has(`${key.replace(PLURAL, '')}_other`), `${lang} has unknown key ${key}`).toBe(true);
      }
    });

    it(`${lang}: has every plural form the language uses`, () => {
      const forms = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      const bases = Object.keys(en).filter((k) => k.endsWith('_other')).map((k) => k.replace(/_other$/, ''));
      for (const base of bases) for (const form of forms) expect((messages as Record<string, string>)[`${base}_${form}`], `${lang} ${base}_${form}`).toBeTruthy();
    });
  }

  it('names every sidebar module and group', () => {
    for (const m of MODULES) expect(en).toHaveProperty([moduleKey(m)]);
    for (const g of new Set(MODULES.map((m) => m.group))) expect(en).toHaveProperty([`nav.group.${g}`]);
  });
});

const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

describe('page phrases', () => {
  it('keeps each phrase in one table', () => {
    const seen = new Map<string, string>();
    for (const [table, rows] of Object.entries(PHRASE_TABLES))
      for (const key of Object.keys(rows)) {
        expect(seen.get(key), `"${key}" is in both ${seen.get(key)} and ${table}`).toBeUndefined();
        seen.set(key, table);
      }
  });

  it('translates every phrase into every language with the same placeholders', () => {
    for (const [key, row] of Object.entries(PHRASES)) {
      expect(row, key).toHaveLength(4);
      for (const text of row) {
        expect(text.trim(), key).not.toBe('');
        expect(placeholders(text), `${key} -> ${text}`).toEqual(placeholders(key));
      }
    }
  });

  // Labels that reach the pages as data and are shown through t.maybe(): each must have a phrase, or it would
  // silently stay in English.
  const dataLabels: [string, string[]][] = [
    ['shared type labels', [...Object.values(DEAL_RISK_LABELS), ...Object.values(EMAIL_STATUS_LABELS), ...Object.values(TIMELINE_KIND_LABELS), ...Object.values(INBOX_STATUS_LABELS), ...Object.values(ENROLL_SKIP_LABELS), ...Object.values(NEXT_ACTION_LABELS)]],
    ['statuses, priorities and activity types', [...LEAD_STATUSES, 'OPEN', 'WON', 'LOST', ...DEAL_PRIORITIES, ...ACTIVITY_TYPES].map(titleCase)],
    ['activity log buttons', ACTIVITY_TYPES.map((a) => `Log ${a.toLowerCase()}`)],
    [
      'record names in sentences',
      Object.values(ENTITY_LABEL).flatMap(({ one, many }) => {
        const o = one.toLowerCase();
        const m = many.toLowerCase();
        return [many, `New ${o}`, `Edit ${o}`, `Create ${o}`, `Delete ${o}`, `Delete this ${o}?`, `You have an unsaved ${o} from {when}.`, `No ${m} yet.`, o, m];
      }),
    ],
    // Sent by the API: KPI names and onboarding steps (dashboard), buying signals and flags (record intelligence),
    // deal health risk signals (scoring). Read from the API source so a new label fails here until it is translated.
    ['dashboard API labels', [...source('../../../../api/src/dashboard/dashboard.service.ts').matchAll(/label: '([^']+)'/g)].map((m) => m[1]!)],
    // The API now writes these with tr() in the reader's language; the page keeps the same rows for stored responses.
    ['record intelligence API labels', [...source('../../../../api/src/intelligence/record-intelligence.service.ts').matchAll(/label: tr\('([^']+)'\)/g)].map((m) => m[1]!)],
    ['deal health signals', [...source('../../../../api/src/ai/scoring.ts').matchAll(/risk\('\w+', '([^']+)'/g)].map((m) => m[1]!)],
    // Email Insights (ADR 0115): statuses, their help, event names, certainty, sources and uncertain reasons.
    ['email insights labels', [...Object.values(EMAIL_INSIGHT_STATUS_LABELS), ...Object.values(EMAIL_INSIGHT_STATUS_HELP), ...Object.values(TRACKED_EVENT_LABELS), ...Object.values(EVENT_CERTAINTY_LABELS), ...Object.values(EVENT_SOURCE_LABELS), ...Object.values(TRACKED_EMAIL_SOURCE_LABELS), ...Object.values(UNCERTAIN_REASON_LABELS), ...Object.values(DELIVERY_EVIDENCE_LABELS), ...Object.values(PROBLEM_STOPPED_BY_LABELS), ...Object.values(SUPPRESSION_REASON_LABELS)]],
    ['fixed forecast columns', ['Overdue', 'Later', 'No close date']],
    // Mobile Configuration Center (ADR 0072): module, field and dashboard card names from the shared mobile config.
    // Company auto-fill (ADR 0076): field and source names, the confidence chips, and why a look-up found nothing.
    ['company auto-fill labels', [...Object.values(ENRICH_FIELD_LABELS), ...Object.values(FIELD_SOURCE_LABELS), ...OPERATING_STATUSES, ...[...source('../../components/crm/company-autofill.tsx').matchAll(/label: '([^']+)'/g)].map((m) => m[1]!)]],
    // AI sales email assistant (ADR 0077): purposes, recipients, calls to action, personalisation and length.
    ['company email labels', [...Object.values(COMPANY_EMAIL_PURPOSE_LABELS), ...Object.values(COMPANY_EMAIL_RECIPIENT_LABELS), ...Object.values(COMPANY_EMAIL_CTA_LABELS), ...Object.values(PERSONALISATION_LABELS), 'Short', 'Medium', 'Long']],
    ['company auto-fill run errors', [...source('../../../../api/src/crm/company-enrichment.service.ts').matchAll(/(?:error: |error = |error \?\? |'FAILED', \[\], [^,]+, )'([^']+)'/g)].map((m) => m[1]!)],
    ['mobile configuration labels', [...MOBILE_MODULE_DEFS.flatMap((m) => [m.label, m.description]), ...Object.values(MOBILE_FIELDS).flatMap((fs) => fs.map((f) => f.label)), ...Object.values(MOBILE_DASHBOARD_CARD_DEFS).flatMap((c) => [c.label, c.description]), ...Object.values(MOBILE_LEVEL_LABEL), ...Object.values(MOBILE_NOTIFICATION_LABEL), ...Object.values(MOBILE_PHONE_ACTION_LABEL)]],
    // The app's look, sounds, welcome and quick actions (ADR 0122).
    ['mobile experience labels', [...Object.values(MOBILE_PALETTE_DEFS).map((p) => p.label), ...Object.values(MOBILE_SOUND_LABELS), ...Object.values(MOBILE_SOUND_CATEGORY_LABELS), ...Object.values(MOBILE_QUICK_ACTION_DEFS).map((q) => q.label), ...Object.values(MOBILE_MODE_LABEL), ...Object.values(MOBILE_MOTION_LABEL), ...Object.values(MOBILE_BANNER_TONE_LABEL), ...Object.values(MOBILE_SLIDE_ICON_LABEL)]],
    // Sound effects (ADR 0143): the library's sounds, each kind of event with its examples, and the own-action list.
    ['sound effect labels', [...Object.values(SOUND_EFFECT_LABELS), ...Object.values(SOUND_EVENT_INFO).flatMap((i) => [i.label, i.examples]), ...OWN_ACTION_SOUNDS.map((a) => a.what)]],
    // Company-centric CRM (ADR 0060): the starter statuses, designations and departments a workspace gets, shown with
    // t.maybe() until someone renames them, and the CRM configuration checks.
    ['company CRM defaults', [...DEFAULT_STATUSES.COMPANY, ...DEFAULT_STATUSES.EMPLOYEE].map((s) => s.name).concat(DEFAULT_DESIGNATIONS.map((d) => d.name), DEFAULT_DEPARTMENTS)],
    ['CRM configuration validation messages', [...source('../../../../../packages/types/src/company-crm.ts').matchAll(/(?:min|regex)\([^,]+, '([^']+)'\)/g)].map((m) => m[1]!)],
    // Sign-in errors and the validation messages of the shared auth schemas, shown through t.maybe() on the auth pages.
    ['single sign-on errors', Object.values(SSO_ERRORS)],
    // Theme descriptions and the readability check labels come from the shared appearance module.
    ['theme descriptions', THEMES.map((th) => th.description)],
    ['contrast check labels', [...source('../../../../../packages/types/src/appearance.ts').matchAll(/\['([^']+)', '[\w-]+', '[\w-]+', [\d.]+\]/g)].map((m) => m[1]!)],
    ['custom field validation messages', [...source('../../../../../packages/types/src/custom-fields.ts').matchAll(/(?:regex\([^,]+, |message: )'([^']+)'/g)].map((x) => x[1]!)],
    ['CRM administration validation messages', [...source('../../../../../packages/types/src/crm-admin.ts').matchAll(/(?:regex\([^,]+, |min\(1, |message: )'([^']+)'/g)].map((x) => x[1]!)],
    ['territory validation messages', [...source('../../../../../packages/types/src/territories.ts').matchAll(/(?:min|regex)\([^,]+, '([^']+)'\)|refine\([^,]+, '([^']+)'\)/g)].map((m) => (m[1] ?? m[2])!)],
    // Email sequences: shared labels, sequence statuses, the template designer's checks, and AI availability reasons.
    ['email sequence labels', [...Object.values(MERGE_FIELDS), ...Object.values(RULE_ACTION_LABELS), ...Object.values(ENROLLMENT_LABEL), ...Object.values(EMAIL_TONE_LABELS), ...Object.values(EMAIL_BLOCK_LABELS), 'Draft', 'Active', 'Paused', 'Archived']],
    ['sequence analytics template names', [...source('../../../../api/src/sequences/analytics.service.ts').matchAll(/name: id === 'none' \? '([^']+)' : \(templates\.get\(id\) \?\? '([^']+)'\)/g)].flatMap((m) => [m[1]!, m[2]!])],
    ['email design validation messages', [...source('../../../../../packages/types/src/email-design.ts').matchAll(/(?:regex|refine|max|min)\([^,']*, '([^']+)'\)|message: '([^']+)'/g)].map((m) => (m[1] ?? m[2])!)],
    // Inbox and meetings: shared labels, meeting-note stages, and the compose and meeting analysis checks.
    ['inbox and meeting labels', [...Object.values(INBOX_CATEGORY_LABELS), ...Object.values(EMAIL_INTENT_LABELS), ...Object.values(EMAIL_NEXT_ACTION_LABELS), ...Object.values(MEETING_PLATFORM_LABELS)]],
    ['meeting note stages', [...source('../../components/meetings/record-meetings.tsx').matchAll(/label: '([^']+)'/g)].map((m) => m[1]!)],
    ['compose and meeting analysis checks', [...source('../../../../../packages/types/src/meetings.ts').matchAll(/min\(1, '([^']+)'\)|message: '([^']+)'/g), ...source('../../../../../packages/types/src/automation.ts').matchAll(/(?:subject|body): z\.string\(\)(?:\.trim\(\))?\.min\(1, '([^']+)'\)/g)].map((m) => (m[1] ?? m[2])!)],
    ['AI availability reasons', [...source('../../../../api/src/ai/gateway.service.ts').matchAll(/\? '([^']+\.)'/g)].map((m) => m[1]!).filter((r) => !r.startsWith('An API key'))],
    // Quotes, contracts, approvals and billing: statuses from lib/revenue and lib/billing, bid and proposal templates,
    // plan audiences, the screens' own label maps, and the Quick Bid Studio's checks.
    ['revenue and billing statuses', (source('../revenue.ts') + source('../billing.ts')).match(/label: '[^']+'/g)!.map((m) => m.slice(8, -1))],
    ['bid and proposal templates', [...BID_TEMPLATES.flatMap((b) => [b.name, b.category, b.description]), ...PROPOSAL_TEMPLATES.map((p) => p.name)]],
    ['plan audiences', PLAN_CATALOG.map((p) => p.audience)],
    [
      'commercial screen labels',
      [
        ['../../app/app/quotes/[id]/proposal-panel.tsx', /label: '([^']+)', tone/g],
        ['../../components/revenue/esignature.tsx', /label: '([^']+)', tone/g],
        ['../../app/app/contracts/[id]/contract-detail.tsx', /(?:wet_ink|email_confirmation|external_esign|docusign): '([^']+)'/g],
        ['../../app/app/billing/billing-workspace.tsx', /OFFLINE: '([^']+)'/g], // Stripe and Razorpay are names.
        ['../../app/app/quotes/quick/quick-bid-studio.tsx', /\] = '([^']+)';/g],
        ['../../app/app/quotes/quick/quick-bid-studio.tsx', /const STEPS = \[([^\]]+)\]/g],
      ].flatMap(([file, re]) => [...source(file as string).matchAll(re as RegExp)].flatMap((m) => m[1]!.split(/', '/).map((x) => x.replace(/^'|'$/g, '')))),
    ],
    ['approval statuses', ['Pending', 'Approved', 'Rejected', 'Expired', 'Canceled']],
    // Recurring tasks, target measures and performance ranking (ADR 0096).
    [
      'recurring task, target and ranking labels',
      [
        ...Object.values(TARGET_METRIC_LABEL), ...Object.values(METRIC_RULE), ...Object.values(TASK_CADENCE_LABEL), ...Object.values(TASK_PLAN_DURATION_LABEL),
        ...Object.values(TASK_PLAN_STATUS_LABEL), ...Object.values(TASK_STATUS_LABEL), ...Object.values(WEEKDAY_SHORT), ...Object.values(RANKING_METRIC_LABEL), ...Object.values(SUPER_TASK_NOTICES_LABEL),
      ],
    ],
    // Calls (ADR 0088): outcomes, the good-time-to-call check and its weekdays, call states, dialer presets and placeholders.
    ['website enquiry labels', [...Object.values(ENQUIRY_TYPE_LABELS), ...Object.values(ENQUIRY_CATEGORY_LABELS), ...Object.values(ENQUIRY_STATUS_LABELS)]],
    // The universal dialer (ADR 0101): providers (not their brand names), what they can do, sign-in kinds, call states,
    // outcome actions, recording sources and the connection-test steps the server reports.
    [
      'call labels',
      [
        ...Object.values(CALL_OUTCOME_LABELS),
        ...Object.values(CALL_WINDOW_LABELS),
        ...DIALER_PRESETS.flatMap((p) => [p.name, p.description]),
        ...Object.values(DIALER_PLACEHOLDERS),
        'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun',
        ...DIALER_PROVIDERS.flatMap((p) => [p.description, ...(p.setupHelp ? [p.setupHelp] : []), ...Object.values(p.labels ?? {}).filter((l) => !/^API ID$/.test(l!))]) as string[],
        ...Object.values(DIALER_CAPABILITIES),
        ...Object.values(DIALER_CATEGORY_LABELS),
        ...Object.values(DIALER_AUTH_LABELS),
        ...Object.values(CALL_STATUS_LABELS),
        ...Object.values(OUTCOME_ACTION_LABELS),
        ...Object.values(RECORDING_SOURCE_LABELS),
        'The call request is complete', 'The keys are saved', 'The provider accepted the keys', 'Signed in to the provider', 'The webhook answered', 'The link is complete',
      ],
    ],
    // My Organization (ADR 0100): document categories and audiences, credential kinds, shared sections, history and completeness.
    ['my organization labels', [...Object.values(ORG_DOCUMENT_CATEGORY_LABELS), ...Object.values(ORG_DOCUMENT_VISIBILITY_LABELS), ...Object.values(ORG_CREDENTIAL_KIND_LABELS), ...Object.values(ORG_CREDENTIAL_ACCESS_LABELS), ...Object.values(ORG_SHARE_SECTION_LABELS), ...Object.values(ORG_ACTIVITY_LABELS), ...ORG_COMPLETENESS_FIELDS.map((f) => f[1])]],
    // Client Workspace and the My Organization showcase (ADR 0134): sections, states, activity, reactions, chat, meetings,
    // calendar sync, notifications, client access levels, document statuses and showcase kinds.
    [
      'client workspace labels',
      [
        ...[CLIENT_SECTION_LABELS, CLIENT_ACCOUNT_STATE_LABELS, CLIENT_ACTIVITY_LABELS, CLIENT_REACTION_LABELS, CLIENT_CHAT_STATUS_LABELS, CLIENT_CHAT_PRIORITY_LABELS, CLIENT_MEETING_TYPE_LABELS, CLIENT_MEETING_STATUS_LABELS, CLIENT_CALENDAR_SYNC_LABELS, CLIENT_NOTIFY_LABELS].flatMap((m) => Object.values(m) as string[]),
        ...[ORG_CLIENT_ACCESS_LABELS, ORG_CLIENT_ACCESS_HELP, ORG_DOCUMENT_STATUS_LABELS, ORG_MEDIA_TYPE_LABELS, ORG_SHOWCASE_ITEM_LABELS, ORG_SHOWCASE_KIND_LABELS].flatMap((m) => Object.values(m) as string[]),
        CLIENT_SESSION_HEADER_NOTE,
      ],
    ],
    // Reports, forecasting, revenue and customer success: the report catalogue and the labels the reports API builds
    // from it, the editor's option maps, the explorers' label maps, forecast and churn labels, health signals and the
    // retention plan's cadences and steps.
    [
      'report catalogue labels',
      Object.values(REPORT_CATALOG).flatMap((e) => [
        e.label,
        `Number of ${e.label.toLowerCase().replace(/ \(.*\)$/, '')}`,
        ...e.fields.flatMap((f) => [
          f.label,
          ...(f.kind === 'date' ? DATE_BUCKETS.map((b) => `${f.label} (${b})`) : []),
          ...(f.kind === 'number' || f.kind === 'money' ? ['Total', 'Average', 'Lowest', 'Highest'].map((fn) => `${fn} ${f.label.toLowerCase()}`) : []),
          ...(f.options ?? []).map((o) => o.charAt(0) + o.slice(1).toLowerCase().replace(/_/g, ' ')),
        ]),
      ]),
    ],
    ['report templates and buckets', [...REPORT_TEMPLATES.map((r) => r.name), ...DATE_BUCKETS.map((b) => b.charAt(0).toUpperCase() + b.slice(1)), 'All', '(none)', 'Other']],
    ['report definition checks', [...source('../../../../../packages/types/src/reports.ts').matchAll(/issue\(\[[^\]]*\], '([^']+)'\)/g)].map((m) => m[1]!)],
    [
      'report and forecast screen labels',
      [
        // [file, the part of it that holds the labels, the label pattern]
        ['../../app/app/reports/report-editor.tsx', /const METRIC_LABEL[\s\S]*?\n\};\n\n/, /: '([^']+)'/g],
        ['../../app/app/reports/reports-nav.tsx', /const LINKS[\s\S]*?\];/, /label: '([^']+)'/g],
        ['../../app/app/reports/dashboards/dashboard-board.tsx', /const SIZE_LABEL.*/, /: '([^']+)'/g],
        ['../../app/app/reports/galaxy/galaxy-explorer.tsx', /const KIND_LABEL[\s\S]*?const KIND_ONE.*/, /: '([^']+)'/g],
        ['../../app/app/reports/galaxy/galaxy-explorer.tsx', /const items.*/, /'chart-\d', '([^']+)'/g],
        ['../../app/app/reports/globe/globe-explorer.tsx', /const METRICS[\s\S]*?\} as const;/, /: '([^']+)'/g],
        ['../../app/app/forecasting/forecast-workspace.tsx', /const CATEGORY[\s\S]*?\} as const;/, /label: '([^']+)'/g],
        ['../../app/app/forecasting/forecast-workspace.tsx', /const CHANGE_LABEL[\s\S]*?\};/, /: '([^']+)'/g],
        ['../../app/app/forecasting/forecast-workspace.tsx', /const GRANULARITY_LABEL.*/, /: '([^']+)'/g],
        ['../../app/app/forecasting/forecast-plan.tsx', /const TARGET_SOURCE[\s\S]*?\};/, /: '([^']+)'/g],
        ['../../components/revenue/churn.tsx', /const SERIES[\s\S]*?\] as const;/, /label: '([^']+)'/g],
        ['../motion.ts', /[\s\S]*/, /reason: '([^']+)'/g],
      ].flatMap(([file, part, re]) => [...source(file as string).match(part as RegExp)![0].matchAll(re as RegExp)].map((m) => m[1]!)),
    ],
    [
      'churn and retention labels',
      [
        ...Object.values(CHURN_RISK).map((c) => c.label),
        ...[...source('../../../../../packages/types/src/revenue.ts').matchAll(/signals\.push\(\{ key: '\w+', label: '([^']+)'|^\s+label: '([^']+)',$|everyDays: \d+, touches: \d+, label: '([^']+)'|title: '([^']+)'/gm)].map((m) => m.slice(1).find(Boolean)!),
        'No calls, emails, meetings or notes recorded.',
        ...['Low', 'Medium', 'High', 'Critical'],
      ],
    ],
    [
      'automation labels',
      [
        ...Object.values(TRIGGER_EVENTS).map((e) => e.label),
        ...Object.values(ACTION_LABELS),
        ...Object.values(OP_LABELS),
        ...Object.values(CONDITION_FIELDS).flatMap((f) => f.map((x) => x.label)),
        ...[...TEMPLATES, ...EMAIL_TEMPLATES].flatMap((x) => [x.name, x.description]),
        ...[...source('../../../../../packages/types/src/automation.ts').matchAll(/(?:regex\([^\n]*?|refine\([^\n]*?|min\(1|message): '([^'$]+)'/g)].map((m) => m[1]!),
        'Enter a name', 'Choose at least one event', 'Use a number other than 0', 'Use the template name as it appears in WhatsApp Manager', 'Use record.<field> or event.<field>', 'Start step does not exist', 'Steps must not loop back',
      ],
    ],
    [
      'API & Integrations labels (ADR 0104)',
      [...Object.values(INTEGRATION_CATEGORY_LABELS), ...Object.values(INTEGRATION_STATUS_LABELS), ...Object.values(INTEGRATION_AVAILABILITY_LABELS), ...Object.values(ORG_INTEGRATION_STATE_LABELS)],
    ],
    [
      'administration and integration labels',
      [
        // [file, the part of it that holds the labels, the label pattern]
        ['../../lib/automation.ts', /export const EXECUTION_LABEL[\s\S]*?\} as const;/, /: '([^']+)'/g],
        ['../../app/app/automation/workflow-workspace.tsx', /const TABS[\s\S]*?\];/, /label: '([^']+)'/g],
        ['../../app/app/automation/workflow-workspace.tsx', /const SEARCH_PLACEHOLDER[\s\S]*?const STEP_STATUS.*/, /: '([^']+)'/g],
        ['../../app/app/automation/workflow-editor.tsx', /const TITLES.*/, /: '([^']+)'/g],
        ['../../app/app/automation/workflow-editor.tsx', /const FIELD_LABEL.*/, /: '([^']+)'/g],
        ['../../components/audit/audit-log-view.tsx', /const ACTOR_LABEL.*/, /: '([^']+)'/g],
        ['../../components/audit/audit-log-view.tsx', /const LEVEL_LABEL.*/, /: '([^']+)'/g],
        ['../../components/audit/audit-log-view.tsx', /const ACTION_LABEL[\s\S]*?\n\};/, /: '([^']+)'/g],
        ['../../components/audit/audit-log-view.tsx', /const RECORD_LABEL[\s\S]*?\n\};/, /: '([^']+)'/g],
        ['../../app/app/integrations/api-keys.tsx', /const SCOPE_LABEL[\s\S]*?\};/, /: '([^']+)'/g],
        ['../../app/app/integrations/integrations-board.tsx', /const OUTCOME[\s\S]*?\};/, /: '([^']+)'/g],
        ['../../app/app/integrations/workspace-apps.tsx', /const OUTCOME[\s\S]*?\n\};/, /: '([^']+)'/g],
        ['../../app/app/integrations/workspace-apps.tsx', /const STATE[\s\S]*?\n\};/, /label: '([^']+)'/g],
        ['../../app/app/integrations/workspace-apps.tsx', /const OAUTH_COPY[\s\S]*?\n\};/, /(?:blurb|credentials|privacy|disconnect): '([^']+)'/g],
        ['../../app/app/integrations/workspace-apps.tsx', /const PAYMENT_EVENTS[\s\S]*?\n\};/, /(?:keyHelp|hookHelp): '([^']+)'/g],
        ['../../../../api/src/apps/apps.service.ts', /const META[\s\S]*?\n\};/, /description: '([^']+)'/g],
        ['../../../../api/src/apps/apps.service.ts', /warnings: [\s\S]*?: \[\],/, /\['([^']+)'\]/g],
      ].flatMap(([file, part, re]) => [...source(file as string).match(part as RegExp)![0].matchAll(re as RegExp)].map((m) => m[1]!)),
    ],
    [
      'growth and engagement labels',
      [
        ...Object.values(AI_AGENTS).flatMap((a) => [a.name, a.purpose, titleCase(a.tier), ...(a.withoutModel ? [a.withoutModel] : []), ...a.can, ...a.cannot]),
        ...['Succeeded', 'Failed', 'Blocked', 'Running', 'Queued'],
        ...CAMPAIGN_CHANNELS.map((c) => titleCase(c.replace(/_/g, ' '))),
        ...['Planned', 'Active', 'Completed'],
        ...Object.values(DOMAIN_SOURCE_LABELS),
        ...Object.values(FINDER_STATUS_LABELS),
        ...Object.values(SEGMENT_OP_LABELS),
        ...Object.values(SEGMENT_FIELDS).flatMap((f) => Object.values(f).flatMap((d) => [d.label, ...(d.options ?? []).map((o) => o.replace(/_/g, ' ').toLowerCase())])),
        ...Object.values(FORM_FIELD_LABELS),
        ...Object.values(PORTAL_REQUEST_STATUS_LABELS),
        ...Object.values(PORTAL_REQUEST_CATEGORY_LABELS),
        ...Object.values(PORTAL_ROLE_LABELS),
        ...Object.values(PROSPECT_SOURCE_LABELS),
        ...Object.values(PROSPECT_IMPORT_FIELD_LABELS),
        ...Object.values(EMAIL_STATUS_LABELS),
        ...Object.values(COMPETITION_METRIC_LABELS),
        ...Object.values(BADGE_METRIC_LABELS),
        ...Object.values(SCORING_RULE_LABELS).flatMap((r) => [r.label, r.unit]),
        ...MODULES.filter((m) => m.status === 'planned').flatMap((m) => [m.label, m.summary, ...m.capabilities]),
        ...[
          // [file, the part of it that holds the labels, the label pattern]
          ['../../app/app/portal/portal-workspace.tsx', /const TOGGLES[\s\S]*?\];/, /(?:label|hint): '([^']+)'/g],
          ['../../components/prospects/prospects.tsx', /const MODE_LABEL.*/, /: '([^']+)'/g],
          ['../../components/prospects/prospects.tsx', /const FIELDS[\s\S]*?\];/, /\['\w+', '([^']+)'/g],
          ['../../app/app/settings/pipelines/pipelines-manager.tsx', /const NEW_PIPELINE[\s\S]*?\};/, /name: '([^']+)'/g],
          ['../../../../api/src/finder/finder.service.ts', /[\s\S]*/, /notes\.push\('([^']+)'\)/g],
          ['../../../../api/src/prospects/prospects.service.ts', /[\s\S]*/, /(?:detail: |notice: |\? )'([A-Z][^']{20,})'/g],
        ].flatMap(([file, part, re]) => [...source(file as string).match(part as RegExp)![0].matchAll(re as RegExp)].map((m) => m[1]!)),
      ],
    ],
    ['administration statuses', ['Card payments', 'Pending', 'Succeeded', 'Failed', 'Accepted', 'Revoked', 'Expired', 'Green', 'Yellow', 'Red', 'Unknown']],
    ['auth validation messages', [...[...source('../../../../../packages/types/src/auth.ts').matchAll(/(?:min|regex)\([^,]+, '([^']+)'\)/g)].map((m) => m[1]!), 'Invalid email']],
  ];
  for (const [name, labels] of dataLabels)
    it(`has a phrase for every ${name}`, () => {
      expect(labels.length).toBeGreaterThan(0);
      expect(labels.filter((l) => !(l in PHRASES))).toEqual([]);
    });

  // Plan features (ADR 0057): their names, descriptions and groups come from the shared catalogue and are translated
  // by the server text table `features` (the API puts the names into its refusals), which t.maybe() falls back to.
  it('translates every plan feature name, description and group', () => {
    const serverKeys = new Set(SERVER_TEXT.keys());
    const texts = [...FEATURES.flatMap((f) => [f.label, f.description]), ...FEATURE_GROUPS];
    expect(texts.filter((x) => !(x in PHRASES) && !serverKeys.has(x))).toEqual([]);
    expect(translateData('de', 'Email sequences')).not.toBe('Email sequences');
  });
});

describe('translate', () => {
  it('fills placeholders and writes numbers in the format locale', () => {
    expect(translate('de', 'nav.removeFavourite', { label: 'Acme' })).toBe('Acme aus den Favoriten entfernen');
    expect(translate('en', 'regional.formatsAuto', { locale: 'en-GB' })).toBe('Match the language (en-GB)');
    expect(translatePlural('en', 'regional.days', 1234, undefined, 'de-DE')).toBe('1.234 days ago');
  });

  it('looks up page phrases by their English text, and leaves unknown text as it came', () => {
    expect(translate('en', 'Owner')).toBe('Owner');
    expect(translate('es', 'Owner')).toBe('Responsable');
    expect(translate('de', 'Page {page} of {pages}', { page: 2, pages: 1200 }, 'de-DE')).toBe('Seite 2 von 1.200');
    expect(translate('fr', 'Acme pipeline' as never)).toBe('Acme pipeline');
    expect(translatePlural('ar', 'count.deals', 2)).toBe('صفقتان');
  });

  it('picks plural forms with the language’s rules', () => {
    expect(translatePlural('en', 'regional.days', 1)).toBe('1 day ago');
    expect(translatePlural('fr', 'regional.days', 2)).toBe('il y a 2 jours');
    expect(translatePlural('ar', 'regional.days', 0)).toBe('اليوم');
    expect(translatePlural('ar', 'regional.days', 2)).toBe('قبل يومين');
    expect(translatePlural('ar', 'regional.days', 5, undefined, 'en')).toBe('قبل 5 أيام');
    expect(translatePlural('ar', 'regional.days', 11, undefined, 'en')).toBe('قبل 11 يومًا');
  });
});

describe('visitor language', () => {
  it('picks the first supported language from the browser list, on the primary subtag', () => {
    expect(visitorLanguage(['de-AT', 'en-US'])).toBe('de');
    expect(visitorLanguage(['pt-BR', 'fr-CA', 'es'])).toBe('fr');
    expect(visitorLanguage(['AR'])).toBe('ar');
    expect(visitorLanguage(['ja-JP', 'zh'])).toBeNull();
    expect(visitorLanguage([])).toBeNull();
  });
});

describe('the server text catalogue as a fallback', () => {
  it('agrees with the page tables wherever both have a phrase', () => {
    for (const key of SERVER_TEXT.keys()) {
      const page = (PHRASES as Record<string, readonly string[]>)[key];
      if (page) expect(SERVER_TEXT.row(key), key).toEqual(page);
    }
  });

  it('translates API messages and validation text that reach a page as data', () => {
    expect(translateData('de', 'Deal not found.')).toBe('Verkaufschance nicht gefunden.');
    expect(translateData('es', 'Import up to 50,000 rows at a time.')).toBe('Importa hasta 50.000 filas a la vez.');
    expect(translateData('fr', 'Text nobody wrote down.')).toBe('Text nobody wrote down.');
    expect(translateData('en', 'Deal not found.')).toBe('Deal not found.');
  });

  it('translates a field name carried inside a server sentence when the page tables know it', () => {
    const owner = (PHRASES as Record<string, readonly string[]>)['Owner']![2]!;
    expect(translateData('de', 'Enter a value for Owner')).toBe(`Geben Sie einen Wert für ${owner} ein`);
  });
});
