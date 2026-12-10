'use client';

import { Button, Card, CardContent, CardHeader, CardTitle, cn, Input } from '@dealflow/ui';
import type { EmailCampaignDefaults, EmailCampaignRow, EmailCampaignStatus } from '@dealflow/types';
import { CheckCircle2, ExternalLink, Mail, Plus, Server, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';
import { useCampaignSenders, useCampaignSettings } from '@/lib/email-campaigns';
import { useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';
import { CampaignStatusBadge, ProgressBar, useWhen } from './parts';

/** All campaigns (or only some statuses), newest first. */
export function CampaignList({ campaigns, statuses, emptyText }: { campaigns: EmailCampaignRow[]; statuses?: EmailCampaignStatus[]; emptyText?: string }) {
  const t = useT();
  const when = useWhen();
  const rows = statuses ? campaigns.filter((c) => statuses.includes(c.status)) : campaigns;
  if (!rows.length) {
    return (
      <Card className="p-10 text-center text-sm text-muted-foreground">
        {emptyText ?? t('No campaigns yet.')}{' '}
        <Link href="/app/campaigns?view=create" className="text-primary underline">
          {t('Create campaign')}
        </Link>
      </Card>
    );
  }
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="campaign-list">
      {rows.map((c) => {
        const toSend = c.counts.total - c.counts.skipped;
        return (
          <Link key={c.id} href={`/app/campaigns/${c.id}`} className="group rounded-xl border border-border bg-surface p-4 shadow-sm transition hover:border-primary/50 hover:shadow-md" data-testid="campaign-card">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium group-hover:text-primary">{c.name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {c.method === 'SMTP' ? 'SMTP' : 'Outlook'} · {c.sender.address ?? '—'}
                </div>
              </div>
              <CampaignStatusBadge status={c.status} />
            </div>
            <div className="mt-3">
              <ProgressBar sent={c.counts.sent} failed={c.counts.failed} total={toSend} />
            </div>
            <div className="mt-2 grid grid-cols-4 gap-1 text-center text-xs">
              <div>
                <div className="font-semibold tabular-nums">{toSend}</div>
                <div className="text-muted-foreground">{t('People')}</div>
              </div>
              <div>
                <div className="font-semibold tabular-nums text-primary">{c.counts.sent}</div>
                <div className="text-muted-foreground">{t('Sent')}</div>
              </div>
              <div>
                <div className="font-semibold tabular-nums text-success">{c.counts.replied}</div>
                <div className="text-muted-foreground">{t('Replied')}</div>
              </div>
              <div>
                <div className={cn('font-semibold tabular-nums', c.counts.failed + c.counts.bounced > 0 && 'text-critical')}>{c.counts.failed + c.counts.bounced}</div>
                <div className="text-muted-foreground">{t('Problems')}</div>
              </div>
            </div>
            <div className="mt-2 text-xs text-muted-foreground">
              {c.status === 'DRAFT' ? t('Created {when}', { when: when.short(c.createdAt) }) : c.nextAt ? t('Next {when}', { when: when.short(c.nextAt) }) : c.completedAt ? t('Finished {when}', { when: when.short(c.completedAt) }) : ''}
              {c.owner ? ` · ${c.owner.name}` : ''}
            </div>
          </Link>
        );
      })}
    </div>
  );
}

/** Sending accounts: SMTP accounts this person may send from, and their own Outlook for one-click sending. */
export function SendersPanel() {
  const t = useT();
  const senders = useCampaignSenders();
  const list = senders.data ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="senders-panel">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Server className="size-4 text-primary" /> {t('SMTP accounts')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {list.filter((s) => s.kind === 'SMTP').map((s) => (
            <SenderRow key={s.id} label={s.label} address={s.address} ready={s.ready} problem={s.problem} limits={t('{name}: up to {day} a day, {hour} an hour', { name: s.limits.name, day: s.limits.perDay, hour: s.limits.perHour })} />
          ))}
          {!list.some((s) => s.kind === 'SMTP') && <p className="text-sm text-muted-foreground">{t('No SMTP account you may send from.')}</p>}
          <Link href="/app/communication-settings" className="inline-flex items-center gap-1 text-sm text-primary underline">
            {t('Manage SMTP accounts in Communication Settings')} <ExternalLink className="size-3" />
          </Link>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Mail className="size-4 text-primary" /> {t('Outlook (one click)')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {list.filter((s) => s.kind === 'MAILBOX').map((s) => (
            <SenderRow key={s.id} label={s.label} address={s.address} ready={s.ready} problem={s.problem} limits={t('{name}: up to {day} a day, {hour} an hour', { name: s.limits.name, day: s.limits.perDay, hour: s.limits.perHour })} />
          ))}
          {!list.some((s) => s.kind === 'MAILBOX') && <p className="text-sm text-muted-foreground">{t('Connect your Microsoft 365 account to send campaigns from your own Outlook. Each email then also appears in your Outlook Sent Items.')}</p>}
          <p className="text-xs text-muted-foreground">{t('Emails you send by hand from Outlook are found in Sent Items every 5 minutes and marked Sent via Outlook.')}</p>
          <Link href="/app/integrations" className="inline-flex items-center gap-1 text-sm text-primary underline">
            {t('Connect Outlook in Integrations')} <ExternalLink className="size-3" />
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}

function SenderRow({ label, address, ready, problem, limits }: { label: string; address: string; ready: boolean; problem: string | null; limits: string }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3" data-testid="sender-row">
      {ready ? <CheckCircle2 className="mt-0.5 size-4 text-success" /> : <XCircle className="mt-0.5 size-4 text-critical" />}
      <div className="min-w-0 text-sm">
        <div className="font-medium">{label}</div>
        <div className="text-xs text-muted-foreground">{address}</div>
        <div className="text-xs text-muted-foreground">{limits}</div>
        {problem && <div className="text-xs text-critical">{problem}</div>}
      </div>
    </div>
  );
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** Campaign Settings: the organisation's defaults and limits for every new campaign. */
export function CampaignSettingsPanel() {
  const t = useT();
  const { query, save } = useCampaignSettings();
  const senders = useCampaignSenders();
  const manage = useCan('marketing:manage');
  const [s, setS] = useState<EmailCampaignDefaults | null>(null);
  const [holidays, setHolidays] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (query.data) {
      setS(query.data);
      setHolidays(query.data.holidays.join(', '));
    }
  }, [query.data]);
  if (!s) return <Card className="p-6 text-sm text-muted-foreground">{t('Loading…')}</Card>;
  const up = (p: Partial<EmailCampaignDefaults>) => setS({ ...s, ...p });
  const numIn = (id: string, label: string, value: number, on: (n: number) => void, opts: { min?: number; step?: number; hint?: string } = {}) => (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input id={id} type="number" min={opts.min ?? 0} step={opts.step ?? 1} value={value} disabled={!manage} onChange={(e) => on(Number(e.target.value))} />
      {opts.hint && <p className="text-xs text-muted-foreground">{opts.hint}</p>}
    </div>
  );
  const check = (key: keyof EmailCampaignDefaults['notify'], label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" disabled={!manage} checked={s.notify[key]} onChange={(e) => up({ notify: { ...s.notify, [key]: e.target.checked } })} />
      {label}
    </label>
  );
  async function submit() {
    setMsg(null);
    try {
      const out = await save.mutateAsync({ ...s!, holidays: holidays.split(/[\s,]+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)) });
      setS(out);
      setMsg({ ok: true, text: t('Saved. New campaigns start from these settings.') });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : String(e) });
    }
  }
  return (
    <div className="space-y-4" data-testid="campaign-settings">
      {!manage && <p className="rounded-md border border-border bg-muted/40 p-3 text-sm">{t('Only people who manage marketing can change these settings.')}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Sending')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="cs-sender" className="text-sm font-medium">
                {t('Default sending account')}
              </label>
              <select id="cs-sender" disabled={!manage} className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm" value={s.emailAccountId ?? ''} onChange={(e) => up({ emailAccountId: e.target.value || null })}>
                <option value="">{t('Ask each time')}</option>
                {(senders.data ?? [])
                  .filter((x) => x.kind === 'SMTP')
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label} &lt;{x.address}&gt;
                    </option>
                  ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="cs-replyto" className="text-sm font-medium">
                {t('Default reply-to')}
              </label>
              <Input id="cs-replyto" type="email" disabled={!manage} value={s.replyTo ?? ''} onChange={(e) => up({ replyTo: e.target.value || null })} />
            </div>
            {numIn('cs-daily', t('Daily limit'), s.dailyLimit, (n) => up({ dailyLimit: Math.max(1, n) }), { min: 1 })}
            {numIn('cs-hourly', t('Hourly limit'), s.hourlyLimit, (n) => up({ hourlyLimit: Math.max(1, n) }), { min: 1 })}
            {numIn('cs-max', t('Most people in one campaign'), s.maxPerCampaign, (n) => up({ maxPerCampaign: Math.max(1, n) }), { min: 1 })}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Batches and gaps')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {numIn('cs-batch', t('People per batch'), s.batchSize, (n) => up({ batchSize: Math.max(1, n) }), { min: 1 })}
            {numIn('cs-gap', t('Minutes between two emails'), s.emailIntervalMin, (n) => up({ emailIntervalMin: n }), { min: 0.5, step: 0.5 })}
            {numIn('cs-batchgap', t('Minutes between two batches'), s.batchIntervalMin, (n) => up({ batchIntervalMin: Math.max(0, n) }))}
            {numIn('cs-min', t('Shortest gap anyone may choose (minutes)'), s.minIntervalMin, (n) => up({ minIntervalMin: n }), { min: 0.5, step: 0.5, hint: t('Protects your sending reputation: nobody can send faster than this.') })}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Scheduling')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="cs-tz" className="text-sm font-medium">
                {t('Time zone')}
              </label>
              <Input id="cs-tz" disabled={!manage} value={s.timezone} onChange={(e) => up({ timezone: e.target.value })} />
            </div>
            <div className="flex items-end gap-2">
              <div className="space-y-1">
                <label htmlFor="cs-from" className="text-sm font-medium">
                  {t('Sending hours')}
                </label>
                <Input id="cs-from" type="time" disabled={!manage || !s.window} value={s.window?.start ?? ''} onChange={(e) => up({ window: { start: e.target.value, end: s.window?.end ?? '18:30' } })} />
              </div>
              <Input aria-label={t('Until')} type="time" disabled={!manage || !s.window} value={s.window?.end ?? ''} onChange={(e) => up({ window: { start: s.window?.start ?? '09:30', end: e.target.value } })} />
              <label className="flex items-center gap-1 pb-2 text-xs">
                <input type="checkbox" disabled={!manage} checked={!s.window} onChange={(e) => up({ window: e.target.checked ? null : { start: '09:30', end: '18:30' } })} />
                {t('Any time')}
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d, i) => {
                const on = s.days.includes(i);
                return (
                  <button key={d} type="button" disabled={!manage} aria-pressed={on} onClick={() => up({ days: on ? s.days.filter((x) => x !== i) : [...s.days, i].sort() })} className={cn('w-12 rounded-md border py-1 text-sm', on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>
                    {t.maybe(d)}
                  </button>
                );
              })}
            </div>
            <div className="space-y-1">
              <label htmlFor="cs-holidays" className="text-sm font-medium">
                {t('Holidays (no sending)')}
              </label>
              <Input id="cs-holidays" disabled={!manage} placeholder="2026-12-25, 2027-01-01" value={holidays} onChange={(e) => setHolidays(e.target.value)} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Safety and notifications')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {numIn('cs-retries', t('Retries after a temporary failure'), s.safety.maxRetries, (n) => up({ safety: { ...s.safety, maxRetries: Math.max(0, Math.round(n)) } }))}
            {numIn('cs-retrydelay', t('Minutes before a retry'), s.safety.retryDelayMin, (n) => up({ safety: { ...s.safety, retryDelayMin: Math.max(1, Math.round(n)) } }), { min: 1 })}
            {numIn('cs-bounce', t('Pause when bounces reach (%)'), s.safety.bounceThresholdPct, (n) => up({ safety: { ...s.safety, bounceThresholdPct: n } }), { hint: t('0 means never. Counted after 5 emails.') })}
            {numIn('cs-fail', t('Pause when failures reach (%)'), s.safety.failureThresholdPct, (n) => up({ safety: { ...s.safety, failureThresholdPct: n } }))}
            <div className="grid grid-cols-2 gap-1 pt-1">
              {check('launched', t('Launched'))}
              {check('batchDone', t('Each batch done'))}
              {check('failed', t('An email failed'))}
              {check('paused', t('Paused'))}
              {check('completed', t('Completed'))}
              {check('replied', t('Someone replied'))}
            </div>
          </CardContent>
        </Card>
      </div>
      {manage && (
        <div className="flex items-center gap-3">
          <Button onClick={() => void submit()} disabled={save.isPending} data-testid="save-campaign-settings">
            {t('Save settings')}
          </Button>
          {msg && (
            <span role="status" className={cn('text-sm', msg.ok ? 'text-success' : 'text-critical')}>
              {msg.text}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function CreateButton() {
  const t = useT();
  return (
    <Link href="/app/campaigns?view=create" className="inline-flex h-control items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90" data-testid="create-campaign">
      <Plus className="size-4" /> {t('Create campaign')}
    </Link>
  );
}
