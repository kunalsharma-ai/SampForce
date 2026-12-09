'use client';

import { cn } from '@dealflow/ui';
import { BarChart3, Bookmark, Building, Contact, Layers, LayoutDashboard, Megaphone, Settings2, Sparkles, Tag } from 'lucide-react';
import Link from 'next/link';
import { PageHelp } from '@/components/page-help';
import { usePathname, useSearchParams } from 'next/navigation';
import type * as React from 'react';
import { type MessageKey, useT } from '@/lib/i18n';

/** The nine MarketSphere sections (Kunal's spec, ADR 0136); explorers keep the current filter when switching. */
export const SPHERE_SECTIONS: { href: string; label: MessageKey; icon: React.ComponentType<{ className?: string }>; keep?: boolean }[] = [
  { href: '/app/market-sphere', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/app/market-sphere/industries', label: 'Industry Explorer', icon: Building, keep: true },
  { href: '/app/market-sphere/departments', label: 'Department Explorer', icon: Layers, keep: true },
  { href: '/app/market-sphere/titles', label: 'Job Title Explorer', icon: Tag, keep: true },
  { href: '/app/market-sphere/directory', label: 'Contact Directory', icon: Contact, keep: true },
  { href: '/app/market-sphere/segments', label: 'Saved Segments', icon: Bookmark },
  { href: '/app/market-sphere/targeting', label: 'Campaign Targeting', icon: Megaphone },
  { href: '/app/market-sphere/reports', label: 'Market Intelligence Reports', icon: BarChart3 },
  { href: '/app/market-sphere/settings', label: 'MarketSphere Settings', icon: Settings2 },
];

export function SphereShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  const path = usePathname();
  const params = useSearchParams();
  const keep = params.toString();
  return (
    <div className="max-w-7xl space-y-5">
      <header className="ms-hero relative overflow-hidden rounded-2xl border border-primary/25 p-5 sm:p-6">
        <div aria-hidden className="ms-grid pointer-events-none absolute inset-0" />
        <div aria-hidden className="ms-orbit pointer-events-none absolute -end-16 -top-20 hidden size-72 sm:block" />
        <div className="relative flex flex-wrap items-center gap-4 sm:pe-48">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/40">
            <Sparkles className="size-6" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">
              MarketSphere <span className="text-muted-foreground">·</span> <span className="text-lg font-medium text-muted-foreground">{t('Industry & Contact Intelligence')}</span> <PageHelp className="align-middle" />
            </h1>
            <p className="max-w-3xl text-sm text-muted-foreground">{t('Every contact in your CRM by industry, department and job title. Open a level, pick people, download them or start a campaign.')}</p>
          </div>
        </div>
      </header>
      <nav aria-label={t('MarketSphere sections')}>
        <ul className="flex flex-wrap gap-1">
          {SPHERE_SECTIONS.map((s) => {
            const on = s.href === '/app/market-sphere' ? path === s.href : path.startsWith(s.href);
            const Icon = s.icon;
            return (
              <li key={s.href}>
                <Link
                  href={s.keep && keep ? `${s.href}?${keep}` : s.href}
                  aria-current={on ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-sm transition-colors',
                    on ? 'border-primary/50 bg-primary/10 font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {t(s.label)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {children}
    </div>
  );
}
