'use client';

import { CLIENT_SECTION_LABELS, type ClientDocument, type ClientPresentation, type ClientSection } from '@dealflow/types';
import { cn } from '@dealflow/ui';
import { BadgeCheck, Briefcase, Building2, CalendarClock, FolderOpen, Globe2, Landmark, Layers, Library, Play, Presentation, Share2, Trophy, Users, type LucideIcon } from 'lucide-react';
import * as React from 'react';
import { reportEvent } from '@/lib/client-workspace';
import type { useT } from '@/lib/i18n';
import type { Subject } from './feedback';

/** What every part of the client's page gets: the presentation and the dialogs it opens. */
export type Ctx = { p: ClientPresentation; onComment: (s: Subject) => void; onPreview: (d: ClientDocument) => void };

export const SECTION_ICON: Record<ClientSection, LucideIcon> = {
  overview: Building2,
  services: Briefcase,
  case_studies: Trophy,
  websites: Globe2,
  library: Library,
  legal: Landmark,
  credentials: BadgeCheck,
  presentations: Presentation,
  platforms: Layers,
  team: Users,
  media: Play,
  additional: FolderOpen,
  social: Share2,
  meetings: CalendarClock,
};

/** Each section's own colour, for its tile and its icon (the label always says what it is). */
export const SECTION_TONE: Record<ClientSection, string> = {
  overview: 'from-indigo-500 to-violet-600',
  services: 'from-sky-500 to-blue-600',
  case_studies: 'from-amber-400 to-orange-600',
  websites: 'from-sky-500 to-violet-600',
  library: 'from-indigo-500 to-blue-700',
  legal: 'from-slate-500 to-slate-700',
  credentials: 'from-emerald-500 to-teal-600',
  presentations: 'from-fuchsia-500 to-pink-600',
  platforms: 'from-violet-500 to-purple-700',
  team: 'from-cyan-500 to-sky-600',
  media: 'from-rose-500 to-red-600',
  additional: 'from-lime-500 to-green-600',
  social: 'from-pink-500 to-rose-600',
  meetings: 'from-teal-500 to-emerald-600',
};

/** A link that opens in a new tab and is recorded as "opened a link". */
export function ExtLink({ href, title, subject, className, children }: { href: string; title: string; subject: { subjectType: 'item' | 'document' | 'profile' | 'social'; subjectId?: string }; className?: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={cn('hover:underline', className)} onClick={() => reportEvent({ type: 'link_click', url: href.slice(0, 1000), title: title.slice(0, 200), ...subject })}>
      {children}
    </a>
  );
}


/** A section's name: the organisation's own name for Websites and the library when it set one. */
export function sectionTitle(p: ClientPresentation, s: ClientSection, t: ReturnType<typeof useT>): string {
  return (s === 'websites' ? p.sectionText.websitesTitle : s === 'library' ? p.sectionText.libraryTitle : null) ?? t.maybe(CLIENT_SECTION_LABELS[s]);
}
