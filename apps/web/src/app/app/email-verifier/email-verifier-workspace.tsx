'use client';

import { Button, Card, CardContent, cn, Input, Skeleton } from '@dealflow/ui';
import {
  EMAIL_CHECK_REASON_LABELS,
  EMAIL_PATTERN_LABELS,
  type EmailHolderType,
  type EmailVerifierFilter,
  type EmailVerifierPage,
  type EmailVerifierRow,
  type EmailVerifyQueued,
} from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Building2, ChevronLeft, ChevronRight, Info, Mail, RotateCcw, Search, ServerOff, Sparkles, UserRound, Users } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { EMAIL_STATE_LOOK, EmailStateChip, EmailStatusIcon } from '@/components/email/email-status-icon';
import { api } from '@/lib/api';
import { primeEmailStatuses, refreshEmailStatuses } from '@/lib/email-status';
import { relativeTime } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';
import { UsageLimitNote, useUsageLock } from '@/components/usage/usage-limit';

const TILES: { key: EmailVerifierFilter | 'all'; label: MessageKey }[] = [
  { key: 'all', label: 'All addresses' },
  { key: 'valid', label: 'Valid' },
  { key: 'invalid', label: 'Invalid' },
  { key: 'catch_all', label: 'Accept-all' },
  { key: 'unknown', label: 'Unknown' },
  { key: 'risky', label: 'Risky' },
  { key: 'bounced', label: 'Bounced' },
  { key: 'unchecked', label: 'Not checked' },
];

const SOURCES: { key: EmailHolderType | ''; label: MessageKey }[] = [
  { key: '', label: 'Everywhere' },
  { key: 'contact', label: 'Employees / contacts' },
  { key: 'company', label: 'Companies' },
  { key: 'lead', label: 'Inbound contacts' },
];

const HOLDER_ICON = { contact: UserRound, company: Building2, lead: Users } as const;
const holderHref = (h: EmailVerifierRow['holders'][number]) => (h.type === 'contact' ? `/app/contacts/${h.id}` : h.type === 'company' ? `/app/companies/${h.id}` : `/app/leads/${h.id}`);

export function EmailVerifierWorkspace() {
  const t = useT();
  const qc = useQueryClient();
  const params = useSearchParams();
  const canCheck = useCan('contacts:write');
  // Usage limits (ADR 0140): checking locks once the Console's limit is used up, until it resets.
  const usage = useUsageLock('email_verifications', canCheck);
  const locked = usage.locked;
  const [status, setStatus] = useState<EmailVerifierFilter | ''>((params.get('status') as EmailVerifierFilter) ?? '');
  const [source, setSource] = useState<EmailHolderType | ''>('');
  const [guessedOnly, setGuessedOnly] = useState(false);
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [typed, setTyped] = useState(search);
  const [page, setPage] = useState(1);
  const [single, setSingle] = useState('');
  const [note, setNote] = useState<string | null>(null);

  // Search as the person types, a moment after they stop.
  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(typed.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [typed]);

  const query = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (status) query.set('status', status);
  if (source) query.set('source', source);
  if (guessedOnly) query.set('guessed', 'true');
  if (search) query.set('search', search);
  const list = useQuery({
    queryKey: ['email-verifier', query.toString()],
    queryFn: () => api<EmailVerifierPage>(`/email-verifier?${query.toString()}`),
    placeholderData: keepPreviousData,
    // While checks are running the page follows them.
    refetchInterval: (q) => (q.state.data?.counts.queued ? 4000 : false),
  });
  const data = list.data;
  const queued = data?.counts.queued ?? 0;

  // Rows carry their status, so the icons on this page need no extra request; when checks finish, every other
  // page's icons refresh too.
  useEffect(() => {
    if (data) primeEmailStatuses(qc, data.rows);
  }, [data, qc]);
  const [wasQueued, setWasQueued] = useState(0);
  useEffect(() => {
    if (wasQueued > 0 && queued === 0) void refreshEmailStatuses(qc);
    setWasQueued(queued);
  }, [queued, wasQueued, qc]);

  const done = () => {
    void qc.invalidateQueries({ queryKey: ['email-verifier'] });
    void refreshEmailStatuses(qc);
  };
  const verify = useMutation({
    mutationFn: (body: object) => api<EmailVerifyQueued>('/email-verifier/verify', { method: 'POST', json: body }),
    onSuccess: (r) => setNote(r.queued ? t('Queued for checking: {count}', { count: r.queued }) : t('Nothing to check: every address here already has a result.')),
    onSettled: done,
  });
  const checkOne = useMutation({
    mutationFn: (email: string) => api<EmailVerifierRow>('/email-verifier/check', { method: 'POST', json: { email } }),
    onSettled: done,
  });

  return (
    <div className="space-y-5">
      {/* Counts by state: each tile filters the list. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8" role="group" aria-label={t('Addresses by status')}>
        {TILES.map((tile) => {
          const look = tile.key === 'all' ? null : EMAIL_STATE_LOOK[tile.key];
          const Icon = look?.icon ?? Mail;
          const count = data ? data.counts[tile.key] : null;
          const active = (status || 'all') === tile.key;
          return (
            <button
              key={tile.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setStatus(tile.key === 'all' ? '' : tile.key);
                setPage(1);
              }}
              className={cn(
                'flex min-h-[4.5rem] flex-col justify-between rounded-xl border bg-surface p-3 text-start transition hover:border-primary/50 hover:shadow-sm',
                active ? 'border-primary ring-2 ring-primary/30' : 'border-border',
              )}
            >
              <span className={cn('flex items-center gap-1.5 text-xs font-medium', look?.tone.replace('/70', '') ?? 'text-foreground')}>
                <Icon aria-hidden className="size-4 shrink-0" />
                <span className="truncate">{t(tile.label)}</span>
              </span>
              <span className="text-2xl font-semibold tabular-nums">{count ?? '–'}</span>
            </button>
          );
        })}
      </div>

      {/* Actions */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          {canCheck && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => verify.mutate({ scope: 'all' })} disabled={verify.isPending || locked || !data?.counts.all} data-usage-button="email_verifications">
                <BadgeCheck aria-hidden /> {t('Verify all')}
              </Button>
              <Button variant="outline" onClick={() => verify.mutate({ scope: 'unchecked' })} disabled={verify.isPending || locked || !data?.counts.unchecked}>
                {t('Verify not checked ({count})', { count: data?.counts.unchecked ?? 0 })}
              </Button>
              <Button variant="outline" onClick={() => verify.mutate({ scope: 'retry' })} disabled={verify.isPending || locked || !((data?.counts.unknown ?? 0) + (data?.counts.catch_all ?? 0))}>
                <RotateCcw aria-hidden /> {t('Check unknown again')}
              </Button>
            </div>
          )}
          {canCheck && (
            <form
              className="ms-auto flex w-full min-w-0 flex-wrap gap-2 sm:w-auto"
              onSubmit={(e) => {
                e.preventDefault();
                if (single.trim()) checkOne.mutate(single.trim());
              }}
            >
              <Input aria-label={t('Check any address')} placeholder={t('Check any address')} type="email" className="h-9 min-w-0 flex-1 sm:w-64" value={single} onChange={(e) => setSingle(e.target.value)} />
              <Button type="submit" variant="accent" size="sm" className="h-9" disabled={checkOne.isPending || locked || !single.trim()}>
                {checkOne.isPending ? t('Checking…') : t('Check')}
              </Button>
            </form>
          )}
          {canCheck && <UsageLimitNote meter="email_verifications" status={usage.status} className={usage.status?.blocked ? 'w-full space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-sm' : 'w-full text-xs text-muted-foreground'} />}
          {checkOne.data && (
            <div role="status" className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <EmailStateChip info={checkOne.data} />
              <span className="break-all font-medium">{checkOne.data.email}</span>
              {checkOne.data.reason && <span className="text-muted-foreground">{t.maybe(EMAIL_CHECK_REASON_LABELS[checkOne.data.reason])}</span>}
            </div>
          )}
          {checkOne.isError && (
            <p role="alert" className="w-full text-sm text-critical">
              {checkOne.error instanceof Error ? t.maybe(checkOne.error.message) : t('Could not check this address.')}
            </p>
          )}
          {note && !queued && (
            <p role="status" className="w-full text-sm text-muted-foreground">
              {note}
            </p>
          )}
          {queued > 0 && data && (
            <div role="status" className="w-full space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium">{t('Checking in the background, {count} left', { count: queued })}</span>
                <span className="text-xs text-muted-foreground">{t('This page updates by itself. You can leave it; checks continue in the background.')}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.max(4, Math.round(((data.counts.all - queued) / Math.max(1, data.counts.all)) * 100))}%` }} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {data && !data.smtp.enabled && (
        <Notice icon={Info}>{t('Mailbox checks are switched off on this server (EMAIL_VERIFIER_SMTP=false), so SampForce checks spelling, domains and mail servers only. Mailboxes show as Unknown.')}</Notice>
      )}
      {data && data.smtp.enabled && data.smtp.unreachable > 0 && (
        <Notice icon={ServerOff} tone="warning">
          {t('Addresses whose mail server could not be reached from this server: {count}.', { count: data.smtp.unreachable })}{' '}
          {t('Many hosting providers block outgoing port 25. Ask your host to open it for this server, or run SampForce on a server that allows it; these addresses then get a real answer on the next check.')}
        </Notice>
      )}
      <Notice icon={Info}>
        {t('Accept-all and Unknown are honest answers: some mail servers (often Google Workspace and Microsoft 365) accept every address or refuse to say, so a mailbox there cannot be confirmed without sending an email.')}
      </Notice>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search aria-hidden className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={t('Search addresses, people or companies')} placeholder={t('Search addresses, people or companies')} className="h-9 ps-8" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
        <select
          aria-label={t('Where the address is kept')}
          className="h-9 rounded-md border border-input bg-surface px-2 text-sm"
          value={source}
          onChange={(e) => {
            setSource(e.target.value as EmailHolderType | '');
            setPage(1);
          }}
        >
          {SOURCES.map((s) => (
            <option key={s.key} value={s.key}>
              {t(s.label)}
            </option>
          ))}
        </select>
        <label className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-surface px-3 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={guessedOnly}
            onChange={(e) => {
              setGuessedOnly(e.target.checked);
              setPage(1);
            }}
          />
          <Sparkles aria-hidden className="size-3.5 text-accent" />
          {t('Built from a pattern ({count})', { count: data?.counts.guessed ?? 0 })}
        </label>
      </div>

      {/* The list */}
      <Card>
        <CardContent className="p-0">
          {list.isPending ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : list.isError ? (
            <p role="alert" className="p-4 text-sm text-critical">
              {list.error instanceof Error ? t.maybe(list.error.message) : t('Could not load the addresses.')}
            </p>
          ) : !data?.rows.length ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
              <Mail aria-hidden className="size-8 opacity-60" />
              {data?.counts.all ? t('No addresses match these filters.') : t('No email addresses in your CRM yet. Addresses you add to employees, companies and inbound contacts appear here by themselves.')}
            </div>
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm" aria-label={t('Email addresses')}>
                <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium">{t('Status')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium">{t('Email')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium">{t('Belongs to')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium">{t('Result')}</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-medium">{t('Checked')}</th>
                    {canCheck && (
                      <th scope="col" className="px-3 py-2.5 text-end font-medium">
                        <span className="sr-only">{t('Actions')}</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.rows.map((r) => (
                    <tr key={r.email} className="align-top hover:bg-muted/30" data-email-row={r.email}>
                      <td className="px-3 py-2.5">
                        <EmailStateChip info={r} />
                      </td>
                      <td className="max-w-[18rem] px-3 py-2.5">
                        <span className="flex min-w-0 items-start gap-1.5">
                          <EmailStatusIcon email={r.email} info={r} className="mt-px" />
                          <a href={`mailto:${r.email}`} className="min-w-0 break-all font-medium text-foreground hover:text-primary hover:underline">
                            {r.email}
                          </a>
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1 ps-6">
                          {r.guessed && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-1.5 py-px text-[11px] text-foreground" title={r.guessPattern ? t.maybe(EMAIL_PATTERN_LABELS[r.guessPattern]) : undefined}>
                              <Sparkles aria-hidden className="size-3" /> {t('Built from pattern')}
                            </span>
                          )}
                          {r.role && <span className="rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground">{t('Shared mailbox')}</span>}
                          {r.free && <span className="rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground">{t('Free email provider')}</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <ul className="space-y-1">
                          {r.holders.slice(0, 3).map((h) => {
                            const Icon = HOLDER_ICON[h.type];
                            return (
                              <li key={`${h.type}-${h.id}`} className="flex min-w-0 items-start gap-1.5">
                                <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                                <span className="min-w-0">
                                  <Link href={holderHref(h)} className="font-medium text-primary hover:underline">
                                    {h.name}
                                  </Link>
                                  {h.type === 'contact' && h.companyName && <span className="block truncate text-xs text-muted-foreground">{h.companyName}</span>}
                                </span>
                              </li>
                            );
                          })}
                          {r.holders.length > 3 && <li className="text-xs text-muted-foreground">{t('and {count} more', { count: r.holders.length - 3 })}</li>}
                        </ul>
                      </td>
                      <td className="max-w-[20rem] px-3 py-2.5 text-xs text-muted-foreground">
                        {r.reason ? t.maybe(EMAIL_CHECK_REASON_LABELS[r.reason]) : r.queued ? t('Waiting in the Email Verifier queue.') : t('This address has not been checked yet.')}
                        {r.smtpCode && <span className="mt-0.5 block font-mono text-[11px] opacity-80">{`${r.smtpCode} ${r.smtpMessage ?? ''}`.slice(0, 120)}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground">{r.checkedAt ? relativeTime(r.checkedAt) : '—'}</td>
                      {canCheck && (
                        <td className="whitespace-nowrap px-3 py-2 text-end">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={t('Verify {email}', { email: r.email })}
                            disabled={locked || (checkOne.isPending && checkOne.variables === r.email)}
                            onClick={() => checkOne.mutate(r.email)}
                          >
                            <BadgeCheck aria-hidden /> {checkOne.isPending && checkOne.variables === r.email ? t('Checking…') : t('Verify')}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {data && data.total > data.pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{t('{from}–{to} of {total}', { from: (data.page - 1) * data.pageSize + 1, to: Math.min(data.total, data.page * data.pageSize), total: data.total })}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft aria-hidden className="rtl:rotate-180" /> {t('Previous')}
            </Button>
            <Button size="sm" variant="outline" disabled={page * data.pageSize >= data.total} onClick={() => setPage((p) => p + 1)}>
              {t('Next')} <ChevronRight aria-hidden className="rtl:rotate-180" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Notice({ icon: Icon, tone, children }: { icon: typeof Info; tone?: 'warning'; children: React.ReactNode }) {
  return (
    <div className={cn('flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm', tone === 'warning' ? 'border-warning/40 bg-warning/10' : 'border-border bg-muted/30 text-muted-foreground')}>
      <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone === 'warning' ? 'text-warning' : '')} />
      <p>{children}</p>
    </div>
  );
}
