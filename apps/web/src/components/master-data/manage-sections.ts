import type { MasterKind } from '@dealflow/types';
import {
  Briefcase,
  Building,
  Building2,
  CircleDot,
  Clock,
  Factory,
  Flag,
  type LucideIcon,
  Mail,
  Map,
  MapPin,
  Ruler,
  SlidersHorizontal,
  Tag,
  UserCog,
  Users,
} from 'lucide-react';
import type { MessageKey } from '@/lib/i18n';

/**
 * The sections of Master Data > Manage lists (ADR 0128). A `kind` section is one of our own lists; a `href` section
 * links to a list another screen owns (company statuses, custom fields...). Other features add their link here.
 */
export type ManageSection =
  | { slug: string; kind: MasterKind; label: MessageKey; description: MessageKey; icon: LucideIcon; group: MessageKey }
  | { slug: string; href: string; label: MessageKey; description: MessageKey; icon: LucideIcon; group: MessageKey };

export const MASTER_PANEL_LINKS: ManageSection[] = [
  { slug: 'countries', kind: 'COUNTRY', group: 'Geography', icon: Flag, label: 'Countries', description: 'Every country with its flag, code and dialling code is built in. Add a place the list does not have.' },
  { slug: 'states', kind: 'STATE', group: 'Geography', icon: Map, label: 'States & provinces', description: 'States and provinces of every country are built in. Add the ones a country is missing.' },
  { slug: 'cities', kind: 'CITY', group: 'Geography', icon: MapPin, label: 'Cities', description: 'Cities of 1,000 people or more are built in. Add towns, areas and new cities here.' },
  { slug: 'time-zones', href: '/app/master-data/manage?section=time-zones', group: 'Geography', icon: Clock, label: 'Time zones', description: 'Every IANA time zone, with daylight saving handled automatically.' },
  { slug: 'industries', kind: 'INDUSTRY', group: 'Companies', icon: Factory, label: 'Industries', description: 'A company can have several industries. The first one is its main industry.' },
  { slug: 'business-categories', kind: 'BUSINESS_CATEGORY', group: 'Companies', icon: Tag, label: 'Business categories', description: 'B2B, B2C, manufacturer, agency and the like. A company can have several.' },
  { slug: 'company-types', kind: 'COMPANY_TYPE', group: 'Companies', icon: Building, label: 'Company types', description: 'The legal or organisational form of a company.' },
  { slug: 'company-sizes', kind: 'COMPANY_SIZE', group: 'Companies', icon: Ruler, label: 'Company sizes', description: 'Employee-size ranges. A known head count picks its range by itself.' },
  { slug: 'company-statuses', href: '/app/settings/crm?section=company', group: 'Companies', icon: CircleDot, label: 'Company statuses', description: 'Colours, order and on/off of company statuses, in CRM configuration.' },
  { slug: 'company-owners', href: '/app/settings/workspaces', group: 'Companies', icon: UserCog, label: 'Company owners', description: 'Owners are the people of your workspaces. Invite someone to make them an owner.' },
  { slug: 'departments', kind: 'DEPARTMENT', group: 'Contacts', icon: Building2, label: 'Departments', description: 'Departments of the people at your client companies.' },
  { slug: 'designations', kind: 'DESIGNATION', group: 'Contacts', icon: Briefcase, label: 'Designations', description: 'Standard designations, each linked to one or more departments. Picking one fills the department.' },
  { slug: 'job-titles', kind: 'JOB_TITLE', group: 'Contacts', icon: Users, label: 'Job titles', description: 'Titles as people write them (BDM, VP Sales) and the designation each means. Used to sort contacts automatically.' },
  { slug: 'email-patterns', kind: 'EMAIL_PATTERN', group: 'Contacts', icon: Mail, label: 'Email patterns', description: 'How companies build addresses, like {first}.{last}. Add the ones your companies use.' },
  // WorkPulse owns its activity categories (ADR 0126); Master Data links to them.
  { slug: 'workpulse-categories', href: '/app/workpulse?tab=settings#categories', group: 'Other', icon: Tag, label: 'Work activity categories', description: 'The categories people pick for each activity. Hidden ones stay on old reports.' },
  { slug: 'custom-fields', href: '/app/settings/crm?section=fields', group: 'Other', icon: SlidersHorizontal, label: 'Custom fields', description: 'Your own fields on companies and contacts: text, number, dropdown, date, year and more.' },
];

export const sectionBySlug = (slug: string | null) => MASTER_PANEL_LINKS.find((s) => s.slug === slug) ?? MASTER_PANEL_LINKS.find((s) => s.slug === 'industries')!;
