import type { EmailActivityColor, EmailActivityIcon, EmailActivityRow, EmailTemplateLibrary } from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { Calculator, CalendarDays, ClipboardList, FileText, Handshake, Mail, Megaphone, Receipt, Repeat, Rocket, Star, Users, type LucideIcon } from 'lucide-react';
import { api } from '@/lib/api';
import { useHasFeature } from '@/lib/features';
import { useCan } from '@/lib/session';

/** Colours and icons of template library activities (ADR 0113). Gradients carry white icons, so they stay dark enough. */
export const ACTIVITY_TONE: Record<EmailActivityColor, { tile: string; soft: string; text: string; ring: string; bar: string }> = {
  amber: { tile: 'from-amber-500 to-orange-600', soft: 'bg-amber-500/10', text: 'text-amber-800 dark:text-amber-300', ring: 'ring-amber-500/40', bar: 'bg-amber-500' },
  blue: { tile: 'from-sky-500 to-indigo-600', soft: 'bg-sky-500/10', text: 'text-sky-800 dark:text-sky-300', ring: 'ring-sky-500/40', bar: 'bg-sky-500' },
  violet: { tile: 'from-violet-500 to-fuchsia-600', soft: 'bg-violet-500/10', text: 'text-violet-800 dark:text-violet-300', ring: 'ring-violet-500/40', bar: 'bg-violet-500' },
  emerald: { tile: 'from-emerald-500 to-teal-700', soft: 'bg-emerald-500/10', text: 'text-emerald-800 dark:text-emerald-300', ring: 'ring-emerald-500/40', bar: 'bg-emerald-500' },
  rose: { tile: 'from-rose-500 to-pink-700', soft: 'bg-rose-500/10', text: 'text-rose-800 dark:text-rose-300', ring: 'ring-rose-500/40', bar: 'bg-rose-500' },
  cyan: { tile: 'from-cyan-500 to-blue-700', soft: 'bg-cyan-500/10', text: 'text-cyan-800 dark:text-cyan-300', ring: 'ring-cyan-500/40', bar: 'bg-cyan-500' },
  orange: { tile: 'from-orange-500 to-red-600', soft: 'bg-orange-500/10', text: 'text-orange-800 dark:text-orange-300', ring: 'ring-orange-500/40', bar: 'bg-orange-500' },
  slate: { tile: 'from-slate-500 to-slate-800', soft: 'bg-slate-500/10', text: 'text-slate-800 dark:text-slate-300', ring: 'ring-slate-500/40', bar: 'bg-slate-500' },
};

export const ACTIVITY_ICON: Record<EmailActivityIcon, LucideIcon> = {
  calculator: Calculator,
  clipboard: ClipboardList,
  repeat: Repeat,
  handshake: Handshake,
  receipt: Receipt,
  rocket: Rocket,
  calendar: CalendarDays,
  megaphone: Megaphone,
  star: Star,
  users: Users,
  file: FileText,
  mail: Mail,
};

/** Templates with no activity are shown under "Other", in slate. */
export const OTHER_ACTIVITY: Pick<EmailActivityRow, 'color' | 'icon'> = { color: 'slate', icon: 'file' };

export function useTemplateLibrary(enabled = true) {
  return useQuery({ enabled, queryKey: ['email-templates', 'library'], queryFn: () => api<EmailTemplateLibrary>('/email-templates/library') });
}

/** Whether the person can pick templates while writing: the plan has email templates and their role reads them. */
export function useCanUseTemplates(): boolean {
  const feature = useHasFeature('email_templates');
  const can = useCan('sequences:read');
  return feature && can;
}
