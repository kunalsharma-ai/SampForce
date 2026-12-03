'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@dealflow/ui';
import type { CommOverview } from '@dealflow/types';
import { AlertTriangle, ArrowRight, Building2, CheckCircle2, Inbox, KeyRound, Mailbox, Plus, Send, ServerCrash, ShieldCheck, Users, UserRound, Wrench } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, ChartCard, tooltipStyle } from '@/components/command-center/chart-card';
import { useMyEmailAccounts } from '@/lib/communication-settings';
import { formatKpi } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { usePreferences } from '@/stores/preferences';
import type { CommTab } from './communication-settings';
import { Empty, HealthChip, PermissionChips, StatTile, WorkspaceChip } from './parts';

const num = (v: number) => formatKpi(v, 'number', 'USD');

export function OverviewTab({ overview, onAdd, onOpen }: { overview: CommOverview; onAdd: (() => void) | null; onOpen: (tab: CommTab) => void }) {
  const t = useT();
  const caps = overview.capabilities;
  const o = overview.totals;
  const manages = caps.isSuper || caps.rights.length > 0;
  return (
    <div className="space-y-6">
      {manages && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile icon={Mailbox} label={t('Email accounts')} value={num(o.accounts)} hint={t('{count} active', { count: num(o.active) })} />
            <StatTile icon={Send} label={t('SMTP connections')} value={num(o.smtp)} hint={t('Sending')} />
            <StatTile icon={Inbox} label={t('IMAP connections')} value={num(o.imap)} hint={t('Receiving')} />
            <StatTile icon={o.failed ? ServerCrash : CheckCircle2} tone={o.failed ? 'bad' : 'good'} label={t('Failing connections')} value={num(o.failed)} hint={o.failed ? t('Open Health to fix') : t('Everything works')} />
            <StatTile icon={Users} label={t('Manager accounts')} value={num(o.managerAccounts)} hint={t('Managed by Manager Workspaces')} />
            <StatTile icon={UserRound} label={t('Executive accounts')} value={num(o.executiveAccounts)} hint={t('Used by executives')} />
            <StatTile icon={Building2} label={t('Workspace allocations')} value={num(o.allocations)} hint={t('{count} people with access', { count: num(o.people) })} />
            <StatTile icon={o.inactive ? AlertTriangle : ShieldCheck} tone={o.inactive ? 'warn' : 'default'} label={t('Inactive or suspended')} value={num(o.inactive)} hint={t('Switched off for everyone')} />
          </div>

          {o.accounts === 0 && onAdd && (
            <Card className="overflow-hidden border-primary/30 bg-gradient-to-br from-primary/10 via-transparent to-accent/10">
              <CardContent className="flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-lg font-semibold">{t('Connect your first shared mailbox')}</p>
                  <p className="text-sm text-muted-foreground">{t('Add it once here; then give your teams access without sharing the password.')}</p>
                </div>
                <Button onClick={onAdd}>
                  <Plus className="size-4" aria-hidden /> {t('Add email account')}
                </Button>
              </CardContent>
            </Card>
          )}

          {overview.attention.length > 0 && (
            <Card className="border-critical/30">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <AlertTriangle className="size-4 text-critical" aria-hidden /> {t('Needs attention')}
                  </CardTitle>
                  <CardDescription>{t('Connections that failed their last test, send or sync, with what to do.')}</CardDescription>
                </div>
                {caps.canSeeHealth && (
                  <Button variant="outline" size="sm" onClick={() => onOpen('health')}>
                    {t('Open Health')} <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden />
                  </Button>
                )}
              </CardHeader>
              <CardContent className="divide-y divide-border p-0">
                {overview.attention.slice(0, 6).map((a) => (
                  <div key={`${a.kind}-${a.id}`} className="flex flex-col gap-1 px-6 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        <span className="me-2 rounded bg-critical/10 px-1.5 py-0.5 text-[11px] font-semibold text-critical">{a.kind === 'ACCOUNT' ? t('Account') : a.kind}</span>
                        {a.name} <span className="text-muted-foreground">· {a.address}</span>
                      </p>
                      <p className="mt-0.5 break-words text-xs text-critical">{t.maybe(a.problem)}</p>
                    </div>
                    {a.fix && (
                      <p className="flex max-w-md items-start gap-1.5 text-xs text-muted-foreground">
                        <Wrench className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t.maybe(a.fix)}
                      </p>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3">
              <DailyChart overview={overview} />
            </div>
            <div className="lg:col-span-2">
              <WorkspaceBreakdown overview={overview} />
            </div>
          </div>
        </>
      )}
      <MyAccounts />
    </div>
  );
}

function DailyChart({ overview }: { overview: CommOverview }) {
  const t = useT();
  const animate = usePreferences((s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal');
  const rows = overview.daily.map((d) => ({ ...d, label: new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }));
  const sent = rows.reduce((s, r) => s + r.sent, 0);
  const failed = rows.reduce((s, r) => s + r.failed, 0);
  const synced = rows.reduce((s, r) => s + r.synced, 0);
  return (
    <ChartCard
      title={t('Email activity, last 14 days')}
      description={t('Emails sent, sends that failed, and mailbox syncs, per day.')}
      summary={t('Bar chart over 14 days: {sent} sent, {failed} failed, {synced} syncs.', { sent: num(sent), failed: num(failed), synced: num(synced) })}
      filename="email-activity.csv"
      empty={sent + failed + synced === 0 ? t('Nothing sent or synced in the last 14 days yet.') : null}
      table={{
        caption: t('Email activity per day'),
        header: [t('Day'), t('Sent'), t('Failed'), t('Syncs')],
        rows: rows.map((r) => [r.day, r.sent, r.failed, r.synced]),
        display: rows.map((r) => [r.label, num(r.sent), num(r.failed), num(r.synced)]),
        numeric: [1, 2, 3],
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} minTickGap={12} />
          <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} width={36} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'hsl(var(--muted) / 0.5)' }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="sent" name={t('Sent')} stackId="a" fill="hsl(var(--chart-1))" radius={[0, 0, 0, 0]} isAnimationActive={animate} />
          <Bar dataKey="failed" name={t('Failed')} stackId="a" fill="hsl(var(--chart-5))" radius={[4, 4, 0, 0]} isAnimationActive={animate} />
          <Bar dataKey="synced" name={t('Syncs')} fill="hsl(var(--chart-3))" radius={[4, 4, 0, 0]} isAnimationActive={animate} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

function WorkspaceBreakdown({ overview }: { overview: CommOverview }) {
  const t = useT();
  const rows = [...overview.byWorkspace].sort((a, b) => b.accounts - a.accounts || b.people - a.people);
  const max = Math.max(1, ...rows.map((r) => r.accounts));
  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <CardTitle>{t('By workspace')}</CardTitle>
        <CardDescription>{t('Email accounts each workspace manages or was given, and the people using them.')}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 space-y-3 overflow-y-auto" style={{ maxHeight: 320 }}>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t('No workspaces have email accounts yet.')}</p>}
        {rows.map((r) => (
          <div key={r.workspace.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-sm">
              <WorkspaceChip ws={r.workspace} />
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {t('{accounts} accounts · {people} people', { accounts: num(r.accounts), people: num(r.people) })}
                {r.failed > 0 && <span className="ms-1 text-critical">· {t('{count} failing', { count: num(r.failed) })}</span>}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-gradient-to-r from-primary to-accent transition-[width] duration-700" style={{ width: `${Math.max(4, (r.accounts / max) * 100)}%` }} />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** The accounts the signed-in person may use, and what they may do in each. */
function MyAccounts() {
  const t = useT();
  const mine = useMyEmailAccounts();
  const rows = mine.data ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="size-4 text-primary" aria-hidden /> {t('Your email accounts')}
        </CardTitle>
        <CardDescription>{t('The email accounts you may use in Mail, and exactly what you may do in each.')}</CardDescription>
      </CardHeader>
      <CardContent>
        {mine.isLoading ? (
          <p className="text-sm text-muted-foreground">{t('Loading…')}</p>
        ) : rows.length === 0 ? (
          <Empty title={t('No email accounts yet')}>{t('Connect your own mailbox under Mail, or ask your administrator to share an email account with you.')}</Empty>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {rows.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {a.name}
                      {a.personal && <span className="ms-2 text-xs font-normal text-muted-foreground">{t('Your own mailbox')}</span>}
                      {a.isDefault && !a.personal && <span className="ms-2 text-xs font-normal text-primary">{t('Default')}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{a.address}</p>
                  </div>
                  <HealthChip state={a.health} />
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <span className={a.canRead ? 'text-success' : 'text-muted-foreground'}>{a.canRead ? t('Can read') : t('Cannot read')}</span>
                  <span className={a.canSend ? 'text-success' : 'text-muted-foreground'}>{a.canSend ? t('Can send') : t('Cannot send')}</span>
                </div>
                <div className="mt-2">
                  <PermissionChips permissions={a.permissions} max={8} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
