'use client';

import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn, Input, Skeleton } from '@dealflow/ui';
import {
  SUPPRESSION_REASON_LABELS,
  SUPPRESSION_REASONS,
  type DnsCheck,
  type EmailDeliverability,
  type EmailTrackingSettingsRow,
  type InsightExportFormat,
  type InsightExportView,
  type InsightSuppressionRow,
  type SuppressionReason,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileText, HelpCircle, Info, RefreshCw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, downloadFile } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Kpi, num, pctText, useDateTime, useInsightParams } from './parts';

const STATE_ICON = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle, unknown: HelpCircle } as const;
const STATE_TONE = { pass: 'text-success', warn: 'text-warning', fail: 'text-critical', unknown: 'text-muted-foreground' } as const;
const ALERT_TONE = { good: 'border-success/40', warning: 'border-warning/50 bg-warning/5', bad: 'border-critical/40 bg-critical/5', info: 'border-border' } as const;

/** Sender domains (SPF, DKIM, DMARC, MX), sending accounts, rates against limits, and alerts. Never inbox placement. */
export function InsightsDeliverability() {
  const t = useT();
  const dt = useDateTime();
  const { query } = useInsightParams();
  const [fresh, setFresh] = useState(false);
  const q = query({ interval: 'day', ...(fresh ? { fresh: '1' } : {}) });
  const data = useQuery({ queryKey: ['email-insights', 'deliverability', q], queryFn: () => api<EmailDeliverability>(`/email-insights/deliverability?${q}`), staleTime: 60_000 });
  if (!data.data) return <Skeleton className="h-96" />;
  const d = data.data;
  const DnsRow = ({ label, c }: { label: string; c: DnsCheck }) => {
    const Icon = STATE_ICON[c.state];
    return (
      <li className="flex items-start gap-2 py-1.5">
        <Icon className={cn('mt-0.5 size-4 shrink-0', STATE_TONE[c.state])} aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{t.maybe(c.note)}</p>
          {c.record && <p className="truncate font-mono text-[11px] text-muted-foreground" title={c.record}>{c.record}</p>}
        </div>
      </li>
    );
  };
  return (
    <div className="space-y-4" data-testid="insight-deliverability">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label={t('Emails sent')} value={num(d.totals.sent)} />
        <Kpi label={t('Bounce rate')} value={pctText(d.rates.bounce)} tone={d.rates.bounce >= 2 ? 'bad' : 'default'} sub={t('Keep below 2%')} />
        <Kpi label={t('Rejection rate')} value={pctText(d.rates.rejected)} tone={d.rates.rejected > 0 ? 'warn' : 'default'} />
        <Kpi label={t('Spam complaint rate')} value={pctText(d.rates.spamComplaint)} tone={d.rates.spamComplaint >= 0.1 ? 'bad' : 'default'} sub={t('Keep below 0.1%')} />
        <Kpi label={t('Do-not-email list')} value={num(d.suppressed)} />
      </div>

      {d.alerts.length > 0 && (
        <ul className="space-y-2">
          {d.alerts.map((a) => (
            <li key={a.key} className={cn('rounded-lg border p-3', ALERT_TONE[a.tone])}>
              <p className="text-sm font-medium">{t.maybe(a.title)}</p>
              <p className="text-xs text-muted-foreground">{t.maybe(a.detail)}</p>
              {a.link && (
                <Link href={a.link} className="text-xs text-primary hover:underline">
                  {t('Show the emails')}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">{t('Sender domains')}</CardTitle>
              <CardDescription>{t('Checked in public DNS. Mailbox providers trust domains with SPF, DKIM and DMARC set up.')}</CardDescription>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setFresh(true)} disabled={data.isFetching}>
              <RefreshCw className={cn('size-4', data.isFetching && 'animate-spin')} aria-hidden /> {t('Check again')}
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {d.domains.length === 0 && <p className="text-sm text-muted-foreground">{t('No sending addresses yet.')}</p>}
            {d.domains.map((dm) => (
              <section key={dm.domain} className="rounded-lg border border-border p-3" data-testid="insight-domain">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-medium">{dm.domain}</h3>
                  <span className="text-xs text-muted-foreground">{t('Checked {when}', { when: dt.short(dm.checkedAt) })}</span>
                </div>
                <p className="text-xs text-muted-foreground">{dm.addresses.join(', ')}</p>
                <ul className="mt-2 divide-y divide-border">
                  <DnsRow label="SPF" c={dm.spf} />
                  <DnsRow label={dm.dkim.selectors.length ? `DKIM (${dm.dkim.selectors.join(', ')})` : 'DKIM'} c={dm.dkim} />
                  <DnsRow label="DMARC" c={dm.dmarc} />
                  <DnsRow label="MX" c={dm.mx} />
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  {t('{sent} sent · bounce {bounce} · rejected {rejected} · complaints {complaints}', { sent: num(dm.sent), bounce: pctText(dm.bounceRate), rejected: pctText(dm.rejectRate), complaints: pctText(dm.complaintRate) })}
                </p>
              </section>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Sending accounts')}</CardTitle>
            <CardDescription>{t('Bounces and replies can only be counted for accounts whose mailbox SampForce can read.')}</CardDescription>
          </CardHeader>
          <CardContent>
            {d.accounts.length === 0 && <p className="text-sm text-muted-foreground">{t('No sending accounts yet.')}</p>}
            <ul className="divide-y divide-border">
              {d.accounts.map((a) => (
                <li key={a.id} className="py-2.5" data-testid="insight-account">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{a.name}</span>
                    <Badge tone="neutral">{{ smtp: 'SMTP', google: 'Gmail', microsoft: 'Microsoft 365' }[a.kind]}</Badge>
                    {a.readsReplies ? <Badge tone="success">{t('Reads bounces and replies')}</Badge> : <Badge tone="warning">{t('Bounces and replies not read')}</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {a.address} · {a.status}
                    {a.lastSyncAt ? ` · ${t('Last checked {when}', { when: dt.short(a.lastSyncAt) })}` : ''}
                  </p>
                  {a.lastError && <p className="text-xs text-critical">{a.lastError}</p>}
                  {!a.readsReplies && (
                    <p className="mt-1 text-xs">
                      {t('Connect the mailbox of {address} as Outlook (Microsoft 365) or Gmail in Integrations, so its bounces and replies are counted.', { address: a.address })}{' '}
                      <Link href="/app/integrations" className="text-primary hover:underline">
                        {t('Open Integrations')}
                      </Link>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {d.recommendations.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Recommendations')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1 ps-5 text-sm">
              {d.recommendations.map((r) => (
                <li key={r}>{t.maybe(r)}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t('Whether an email landed in the inbox or the spam folder cannot be known from sending: no mailbox provider reports it. These checks show what helps mail reach the inbox.')}
      </p>
    </div>
  );
}

type SuppressionPage = { items: InsightSuppressionRow[]; total: number; counts: Record<SuppressionReason, number>; page: number; pageSize: number };

/** The do-not-email list: who, why, when, and the way to add or remove addresses. */
export function InsightsSuppression({ canManage }: { canManage: boolean }) {
  const t = useT();
  const dt = useDateTime();
  const qc = useQueryClient();
  const { set } = useInsightParams();
  const [reason, setReason] = useState<SuppressionReason | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState('');
  const [note, setNote] = useState('');
  const [removing, setRemoving] = useState<InsightSuppressionRow | null>(null);
  const [why, setWhy] = useState('');
  const params = new URLSearchParams({ page: String(page), pageSize: '50', ...(reason ? { reason } : {}), ...(q.trim() ? { q: q.trim() } : {}) }).toString();
  const list = useQuery({ queryKey: ['email-insights', 'suppressions', params], queryFn: () => api<SuppressionPage>(`/email-insights/suppressions?${params}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['email-insights'] });
  const add = useMutation({
    mutationFn: () => api<{ added: number }>('/email-insights/suppressions', { method: 'POST', json: { emails: adding.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean), note: note.trim() || undefined } }),
    onSuccess: () => {
      setAdding('');
      setNote('');
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (r: InsightSuppressionRow) => api(`/email-insights/suppressions/${encodeURIComponent(r.email)}/remove`, { method: 'POST', json: { reason: why.trim() || undefined } }),
    onSuccess: () => {
      setRemoving(null);
      setWhy('');
      refresh();
    },
  });
  const needsReason = removing && (removing.reason === 'UNSUBSCRIBED' || removing.reason === 'COMPLAINED');
  return (
    <div className="space-y-4" data-testid="insight-suppression">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {SUPPRESSION_REASONS.map((r) => (
          <Kpi key={r} label={t.maybe(SUPPRESSION_REASON_LABELS[r])} value={num(list.data?.counts[r] ?? 0)} />
        ))}
      </div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t('Nothing is sent to these addresses from campaigns, sequences or one-off emails. Hard bounces, spam complaints and unsubscribes are added automatically; soft bounces never are.')}
      </p>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('Add addresses')}</CardTitle>
            <CardDescription>{t('Paste one or more addresses, separated by commas or new lines.')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <textarea aria-label={t('Addresses')} className="min-h-20 w-full rounded-md border border-input bg-surface p-2 text-sm" value={adding} onChange={(e) => setAdding(e.target.value)} />
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label={t('Note (optional)')} placeholder={t('Note (optional)')} className="h-9 max-w-sm" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
              <Button disabled={!adding.trim() || add.isPending} onClick={() => add.mutate()}>
                {t('Add to the list')}
              </Button>
              {add.isSuccess && <span className="text-xs text-success">{t('{count} added.', { count: add.data.added })}</span>}
              {add.isError && <span className="text-xs text-critical">{t('Check the addresses and try again.')}</span>}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('Do-not-email list')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Input aria-label={t('Search addresses')} placeholder={t('Search addresses')} className="h-9 w-64" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
            <select aria-label={t('Reason')} className="h-9 rounded-md border border-input bg-surface px-2 text-sm" value={reason} onChange={(e) => (setReason(e.target.value as SuppressionReason | ''), setPage(1))}>
              <option value="">{t('Any reason')}</option>
              {SUPPRESSION_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t.maybe(SUPPRESSION_REASON_LABELS[r])}
                </option>
              ))}
            </select>
          </div>
          {!list.data ? (
            <Skeleton className="h-40" />
          ) : list.data.items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('No addresses on the list.')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    {[t('Address'), t('Company'), t('Reason'), t('Added'), t('By'), t('Note'), ''].map((h, i) => (
                      <th key={i} scope="col" className="py-2 pe-3 text-start font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((r) => (
                    <tr key={r.email} className="border-b border-border last:border-0">
                      <th scope="row" className="py-2 pe-3 text-start font-normal">
                        <button type="button" className="text-primary hover:underline" onClick={() => set({ person: r.email, email: r.emailId })}>
                          {r.email}
                        </button>
                      </th>
                      <td className="py-2 pe-3 text-muted-foreground">{r.companyName ?? '—'}</td>
                      <td className="py-2 pe-3">
                        <Badge tone={r.reason === 'COMPLAINED' ? 'critical' : r.reason === 'BOUNCED' ? 'warning' : 'neutral'}>{t.maybe(SUPPRESSION_REASON_LABELS[r.reason])}</Badge>
                      </td>
                      <td className="whitespace-nowrap py-2 pe-3 text-xs text-muted-foreground">{dt.short(r.createdAt)}</td>
                      <td className="py-2 pe-3 text-xs text-muted-foreground">{r.createdByName ?? t('Automatic')}</td>
                      <td className="max-w-[14rem] py-2 pe-3 text-xs text-muted-foreground">
                        <span className="line-clamp-2">{r.note ?? '—'}</span>
                      </td>
                      <td className="py-2 text-end">
                        {canManage && (
                          <Button size="sm" variant="ghost" onClick={() => (setRemoving(r), setWhy(''))}>
                            {t('Remove')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {list.data && list.data.total > list.data.pageSize && (
            <div className="flex justify-end gap-2 text-sm">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                {t('Previous page')}
              </Button>
              <Button size="sm" variant="ghost" disabled={page * list.data.pageSize >= list.data.total} onClick={() => setPage(page + 1)}>
                {t('Next page')}
              </Button>
            </div>
          )}
          {removing && (
            <div className="space-y-2 rounded-lg border border-warning/50 bg-warning/5 p-3" role="dialog" aria-label={t('Remove from the list')}>
              <p className="text-sm">{t('Let {address} receive email again?', { address: removing.email })}</p>
              {needsReason && <p className="text-xs text-warning">{t('This person unsubscribed or reported spam. Give the reason they asked to hear from you again; it is kept in the audit log.')}</p>}
              <Input aria-label={t('Reason')} placeholder={t('Reason')} value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} />
              {remove.isError && <p className="text-xs text-critical">{t('Could not remove. A reason is needed for unsubscribes and spam complaints.')}</p>}
              <div className="flex gap-2">
                <Button size="sm" disabled={remove.isPending || (!!needsReason && !why.trim())} onClick={() => remove.mutate(removing)}>
                  {t('Remove from the list')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>
                  {t('Cancel')}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** Downloads of the figures and records for the current filters. */
export function InsightsReports({ canExport }: { canExport: boolean }) {
  const t = useT();
  const { query } = useInsightParams();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const views: { key: InsightExportView; title: string; text: string }[] = [
    { key: 'summary', title: t('Summary report'), text: t('Every headline figure and rate for the period, with the comparison to the period before.') },
    { key: 'emails', title: t('Every email'), text: t('One row per recipient: status, opens, clicks, reply, bounce reason and campaign.') },
    { key: 'campaigns', title: t('Campaigns'), text: t('Each campaign, sequence and template with its rates.') },
    { key: 'companies', title: t('Companies'), text: t('Each company with emails sent, opens, replies and bounces.') },
    { key: 'bounces', title: t('Bounces and rejections'), text: t('Every email that did not arrive, with who stopped it, the code and what to do.') },
  ];
  const formats: { key: InsightExportFormat; label: string; icon: typeof Download }[] = [
    { key: 'xlsx', label: 'Excel', icon: FileSpreadsheet },
    { key: 'csv', label: 'CSV', icon: Download },
    { key: 'pdf', label: 'PDF', icon: FileText },
  ];
  const download = async (view: InsightExportView, format: InsightExportFormat) => {
    setBusy(`${view}.${format}`);
    setFailed(false);
    try {
      await downloadFile(`/email-insights/export?${query({ view, format })}`, `email-insights-${view}.${format}`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };
  if (!canExport) return <p className="py-10 text-center text-sm text-muted-foreground">{t('Ask an admin for permission to export reports.')}</p>;
  return (
    <div className="space-y-3" data-testid="insight-reports">
      <p className="text-sm text-muted-foreground">{t('Reports use the period, sender and filters chosen above. Every download is noted in the audit log.')}</p>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {views.map((v) => (
          <li key={v.key} className="flex flex-col rounded-lg border border-border bg-surface p-4">
            <span className="font-medium">{v.title}</span>
            <span className="mt-1 flex-1 text-xs text-muted-foreground">{v.text}</span>
            <div className="mt-3 flex gap-2">
              {formats.map((f) => (
                <Button key={f.key} size="sm" variant="outline" disabled={!!busy} onClick={() => download(v.key, f.key)} aria-label={`${v.title} ${f.label}`}>
                  <f.icon className={cn('size-4', busy === `${v.key}.${f.key}` && 'animate-pulse')} aria-hidden /> {f.label}
                </Button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {failed && <p className="text-sm text-critical">{t('Could not download. Try again.')}</p>}
    </div>
  );
}

/** Tracking and alert settings for the whole workspace. */
export function InsightsSettings({ canChange }: { canChange: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['email-insights', 'settings'], queryFn: () => api<EmailTrackingSettingsRow>('/email-insights/settings') });
  const [draft, setDraft] = useState<EmailTrackingSettingsRow | null>(null);
  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);
  const save = useMutation({
    mutationFn: ({ updatedAt: _u, ...body }: EmailTrackingSettingsRow) => api<EmailTrackingSettingsRow>('/email-insights/settings', { method: 'PUT', json: body }),
    onSuccess: (s) => qc.setQueryData(['email-insights', 'settings'], s),
  });
  type Flag = 'trackOpens' | 'trackClicks' | 'skipInternal' | 'alertReplies' | 'alertBounceRate' | 'alertComplaints' | 'alertFailures' | 'alertClicks';
  const tracking: { key: Flag; label: string; help: string }[] = [
    { key: 'trackOpens', label: t('Track opens'), help: t('Adds a tiny invisible image to emails sent from SampForce. Sequences have their own setting.') },
    { key: 'trackClicks', label: t('Track link clicks'), help: t('Links go through SampForce first, then straight on to the page.') },
    { key: 'skipInternal', label: t('Leave colleagues out'), help: t('Emails to your own company’s domain are not tracked or counted.') },
  ];
  const alerts: { key: Flag; label: string; help: string }[] = [
    { key: 'alertReplies', label: t('A client replies'), help: t('The sender is told when a reply arrives (not for campaign emails, which have their own follow-up list).') },
    { key: 'alertFailures', label: t('An email fails to send'), help: t('At most once a day per sender.') },
    { key: 'alertBounceRate', label: t('The bounce rate is too high'), help: t('Checked once at least 10 emails were sent in the last 24 hours.') },
    { key: 'alertComplaints', label: t('Someone reports an email as spam'), help: t('The sender and people who manage marketing are told at once.') },
    { key: 'alertClicks', label: t('A client clicks a link'), help: t('Off by default. There is never an alert for every open, which would be too noisy.') },
  ];
  if (!draft) return <Skeleton className="h-96" />;
  const Row = ({ r }: { r: { key: Flag; label: string; help: string } }) => (
    <li>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4" checked={draft[r.key]} disabled={!canChange} onChange={(e) => setDraft({ ...draft, [r.key]: e.target.checked })} />
        <span>
          <span className="block text-sm font-medium">{r.label}</span>
          <span className="block text-xs text-muted-foreground">{r.help}</span>
        </span>
      </label>
    </li>
  );
  return (
    <div className="grid gap-4 xl:grid-cols-2" data-testid="insight-settings">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('Tracking')}</CardTitle>
          <CardDescription>{t('Applies to everyone in this workspace.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {tracking.map((r) => (
              <Row key={r.key} r={r} />
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('Alerts')}</CardTitle>
          <CardDescription>{t('Sent as notifications in SampForce.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="space-y-3">
            {alerts.map((r) => (
              <Row key={r.key} r={r} />
            ))}
          </ul>
          <label className="flex items-center gap-2 text-sm">
            {t('Bounce rate limit (%)')}
            <Input type="number" min={1} max={50} step={0.5} className="h-9 w-24" value={draft.bounceThreshold} disabled={!canChange || !draft.alertBounceRate} onChange={(e) => setDraft({ ...draft, bounceThreshold: Math.min(50, Math.max(1, Number(e.target.value) || 5)) })} />
          </label>
        </CardContent>
      </Card>
      <div className="flex items-center gap-3 xl:col-span-2">
        {canChange ? (
          <Button disabled={save.isPending} onClick={() => save.mutate(draft)}>
            {t('Save')}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{t('Only people who manage marketing can change these.')}</p>
        )}
        {save.isSuccess && <span className="text-sm text-success">{t('Saved.')}</span>}
        {save.isError && <span className="text-sm text-critical">{t('Could not save. Try again.')}</span>}
      </div>
    </div>
  );
}
