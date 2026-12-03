'use client';

import { Badge, cn } from '@dealflow/ui';
import {
  COMM_PROVIDER_INFO,
  type CommConnectionStatus,
  type CommHealth,
  type CommProvider,
  type CommWorkspaceRef,
  EMAIL_PERMISSION_INFO,
  EMAIL_PRESET_LABELS,
  type EmailPermission,
  type EmailPermissionPreset,
} from '@dealflow/types';
import { Building2, Crown, UserRound, Users } from 'lucide-react';
import { HEALTH_LOOK } from '@/lib/communication-settings';
import { useT } from '@/lib/i18n';

/** A coloured dot and the state in words (never colour alone). */
export function HealthChip({ state, className }: { state: CommHealth['state']; className?: string }) {
  const t = useT();
  const look = HEALTH_LOOK[state];
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', look.text, className)}>
      <span className={cn('size-2 shrink-0 rounded-full', look.dot, state === 'error' && 'animate-pulse')} aria-hidden />
      {t(look.label)}
    </span>
  );
}

export function StatusChip({ status }: { status: CommConnectionStatus | 'ACTIVE' | 'INACTIVE' | 'SUSPENDED' }) {
  const t = useT();
  const label = { ACTIVE: t('Active'), INACTIVE: t('Inactive'), SUSPENDED: t('Suspended'), ERROR: t('Error') }[status];
  const tone = ({ ACTIVE: 'success', INACTIVE: 'neutral', SUSPENDED: 'warning', ERROR: 'critical' } as const)[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const LEVEL_ICON = { SUPER: Crown, MANAGER: Users, EXECUTIVE: UserRound } as const;

export function WorkspaceChip({ ws }: { ws: CommWorkspaceRef }) {
  const t = useT();
  const Icon = LEVEL_ICON[ws.level] ?? Building2;
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{ws.id === 'super' ? t('Super Workspace') : ws.name}</span>
    </span>
  );
}

export function providerName(p: CommProvider): string {
  return COMM_PROVIDER_INFO[p]?.name ?? p;
}

/** First letters of the provider, on a colour of its own: a quick visual cue in long lists. */
const PROVIDER_TONE: Record<CommProvider, string> = {
  gmail: 'bg-[hsl(4_80%_55%/0.15)] text-[hsl(4_70%_45%)]',
  microsoft365: 'bg-[hsl(206_90%_50%/0.15)] text-[hsl(206_80%_40%)]',
  outlook: 'bg-[hsl(206_90%_50%/0.15)] text-[hsl(206_80%_40%)]',
  zoho: 'bg-[hsl(40_95%_50%/0.18)] text-[hsl(30_80%_35%)]',
  yahoo: 'bg-[hsl(270_70%_55%/0.15)] text-[hsl(270_60%_45%)]',
  icloud: 'bg-[hsl(210_15%_55%/0.15)] text-[hsl(210_15%_40%)]',
  custom: 'bg-primary/10 text-primary',
};
const PROVIDER_MARK: Record<CommProvider, string> = { gmail: 'G', microsoft365: 'M', outlook: 'O', zoho: 'Z', yahoo: 'Y', icloud: 'i', custom: '@' };

export function ProviderMark({ provider, className }: { provider: CommProvider; className?: string }) {
  return (
    <span aria-hidden className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold', PROVIDER_TONE[provider] ?? PROVIDER_TONE.custom, className)}>
      {PROVIDER_MARK[provider] ?? '@'}
    </span>
  );
}

export function PresetLabel({ preset }: { preset: EmailPermissionPreset | null }) {
  const t = useT();
  return <>{preset ? t.maybe(EMAIL_PRESET_LABELS[preset]) : t('Custom permissions')}</>;
}

/** Permission chips: what someone may do, in words. */
export function PermissionChips({ permissions, max = 6 }: { permissions: EmailPermission[]; max?: number }) {
  const t = useT();
  if (!permissions.length) return <span className="text-xs text-muted-foreground">{t('No access')}</span>;
  const shown = permissions.slice(0, max);
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((p) => (
        <span key={p} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {t.maybe(EMAIL_PERMISSION_INFO[p].label)}
        </span>
      ))}
      {permissions.length > max && <span className="text-[11px] text-muted-foreground">+{permissions.length - max}</span>}
    </span>
  );
}

/** A number tile on the dashboard. */
export function StatTile({ label, value, hint, tone = 'default', icon: Icon }: { label: string; value: number | string; hint?: string; tone?: 'default' | 'good' | 'bad' | 'warn'; icon: React.ComponentType<{ className?: string }> }) {
  const ring = { default: 'from-primary/15 text-primary', good: 'from-success/15 text-success', bad: 'from-critical/15 text-critical', warn: 'from-warning/15 text-warning' }[tone];
  return (
    <div className="relative overflow-hidden rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className={cn('pointer-events-none absolute -end-6 -top-6 size-24 rounded-full bg-gradient-to-br to-transparent', ring)} aria-hidden />
      <div className="relative flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
        </div>
        <Icon className={cn('size-5 shrink-0', ring.split(' ').pop())} />
      </div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}
