'use client';

import { Button, cn, Input, Popover, PopoverContent, PopoverTrigger } from '@dealflow/ui';
import { EMAIL_CHECK_REASON_LABELS, EMAIL_PATTERN_LABELS, type EmailChangeResult, type EmailStatus, type EmailStatusInfo, type EmailVerifierRow } from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BadgeCheck, CircleDashed, CircleHelp, Globe2, Inbox, Loader2, MailX, Pencil, ShieldAlert, Sparkles, XCircle } from 'lucide-react';
import Link from 'next/link';
import { type ComponentType, useState } from 'react';
import { api } from '@/lib/api';
import { EMAIL_STATUS_KEY, primeEmailStatuses, refreshEmailStatuses, useEmailStatus } from '@/lib/email-status';
import { relativeTime } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';

/** States an address is shown in: the verifier's statuses, plus Not checked, Checking and Domain OK. */
export type EmailState = EmailStatus | 'unchecked' | 'queued' | 'domain_ok';

/**
 * How each state looks wherever an address is shown (ADR 0110, redesigned in ADR 0125). Colour is never the only
 * signal: each state has its own shape and name. `disc` is the solid circle behind the icon, `chip` the pill.
 */
export const EMAIL_STATE_LOOK: Record<EmailState, { icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; label: MessageKey; tone: string; chip: string; disc: string }> = {
  valid: { icon: BadgeCheck, label: 'Valid', tone: 'text-success', chip: 'bg-success/10 text-success ring-success/40', disc: 'bg-success text-white dark:text-background' },
  invalid: { icon: XCircle, label: 'Invalid', tone: 'text-critical', chip: 'bg-critical/10 text-critical ring-critical/40', disc: 'bg-critical text-critical-foreground' },
  bounced: { icon: MailX, label: 'Bounced', tone: 'text-critical', chip: 'bg-critical text-critical-foreground ring-critical', disc: 'bg-critical-foreground text-critical' },
  catch_all: { icon: Inbox, label: 'Accepts all', tone: 'text-info', chip: 'bg-info/10 text-info ring-info/40', disc: 'bg-info text-white dark:text-background' },
  domain_ok: { icon: Globe2, label: 'Domain OK', tone: 'text-primary', chip: 'bg-primary/10 text-primary ring-primary/40', disc: 'bg-primary text-primary-foreground' },
  unknown: { icon: CircleHelp, label: 'Unknown', tone: 'text-muted-foreground', chip: 'bg-muted text-muted-foreground ring-border', disc: 'bg-muted-foreground text-background' },
  risky: { icon: AlertTriangle, label: 'Risky', tone: 'text-warning', chip: 'bg-warning/10 text-warning ring-warning/40', disc: 'bg-warning text-white dark:text-background' },
  needs_verification: { icon: ShieldAlert, label: 'Check before emailing', tone: 'text-warning', chip: 'bg-warning/10 text-warning ring-warning/40', disc: 'bg-warning text-white dark:text-background' },
  unchecked: { icon: CircleDashed, label: 'Not checked', tone: 'text-muted-foreground', chip: 'bg-transparent text-muted-foreground ring-border', disc: 'bg-transparent text-muted-foreground' },
  queued: { icon: Loader2, label: 'Checking…', tone: 'text-accent', chip: 'bg-accent/10 text-foreground ring-accent/40', disc: 'bg-accent text-accent-foreground' },
};

/** Unknown only because this server could not ask the mail server: the domain itself is real and receives email. */
const DOMAIN_ONLY = new Set(['smtp_blocked', 'smtp_unreachable', 'smtp_off']);

export const stateOf = (s: Pick<EmailStatusInfo, 'status' | 'queued'> & { reason?: EmailStatusInfo['reason'] } | undefined): EmailState => {
  if (s?.queued) return 'queued';
  if (s?.status === 'unknown' && s.reason && DOMAIN_ONLY.has(s.reason)) return 'domain_ok';
  return s?.status ?? 'unchecked';
};

/** The state's icon on its coloured circle; it spins while the address is being checked. */
function StateDisc({ state, className }: { state: EmailState; className?: string }) {
  const look = EMAIL_STATE_LOOK[state];
  const Icon = look.icon;
  return (
    <span aria-hidden className={cn('inline-flex size-4 shrink-0 items-center justify-center rounded-full', look.disc, className)}>
      <Icon aria-hidden className={cn('size-3', state === 'queued' && 'motion-safe:animate-spin', state === 'unchecked' && 'size-4')} />
    </span>
  );
}

/** A pill with the state's icon and name, for tables, lists and the details of an address. */
export function EmailStateChip({ info, className, size = 'sm' }: { info: Pick<EmailStatusInfo, 'status' | 'queued'> & { reason?: EmailStatusInfo['reason'] }; className?: string; size?: 'sm' | 'lg' }) {
  const t = useT();
  const state = stateOf(info);
  const look = EMAIL_STATE_LOOK[state];
  return (
    <span
      data-email-state={state}
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-semibold ring-1 ring-inset',
        size === 'lg' ? 'py-1 pe-3 ps-1 text-sm' : 'py-0.5 pe-2.5 ps-0.5 text-xs',
        state === 'unchecked' && 'border border-dashed border-border ring-0',
        look.chip,
        className,
      )}
    >
      <StateDisc state={state} className={size === 'lg' ? 'size-5' : undefined} />
      {t(look.label)}
    </span>
  );
}

/** What the state means in one line, for people who do not know how mail servers work. */
const STATE_HINT: Partial<Record<EmailState, MessageKey>> = {
  valid: 'Safe to email: the mailbox exists.',
  invalid: 'Do not email: this address cannot receive email.',
  bounced: 'Do not email: an email to this address came back.',
  catch_all: 'The company accepts every address, so this one cannot be confirmed. Email with care.',
  domain_ok: 'The company domain is real and receives email. The mailbox itself could not be checked from your server.',
  risky: 'Email with care: this address may not reach a person.',
  unknown: 'The mail server would not say. Email with care.',
};

/** Changes an address on every record that has it, then shows the new address's check. */
export function EditAddress({ email, onDone }: { email: string; onDone: (next: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [value, setValue] = useState(email);
  const change = useMutation({
    mutationFn: (to: string) => api<EmailChangeResult>('/email-verifier/change', { method: 'POST', json: { from: email, to } }),
    onSuccess: (r) => {
      primeEmailStatuses(qc, [r.row]);
      void refreshEmailStatuses(qc);
      // Pages that show the records read them again, so the new address appears everywhere.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== EMAIL_STATUS_KEY });
      onDone(r.row.email);
    },
  });
  const to = value.trim().toLowerCase();
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (to && to !== email) change.mutate(to);
      }}
    >
      <label className="block text-xs font-medium" htmlFor={`edit-${email}`}>
        {t('Correct this address')}
      </label>
      <Input id={`edit-${email}`} type="email" autoFocus value={value} onChange={(e) => setValue(e.target.value)} className="h-9" />
      <p className="text-xs text-muted-foreground">{t('It changes on every employee, company and inbound contact that has it, and is checked again at once.')}</p>
      {change.isError && (
        <p role="alert" className="text-xs text-critical">
          {change.error instanceof Error ? t.maybe(change.error.message) : t('Could not change this address.')}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={change.isPending || !to.includes('@') || to === email}>
          {change.isPending ? t('Saving and checking…') : t('Save and check')}
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => onDone(email)}>
          {t('Cancel')}
        </Button>
      </div>
    </form>
  );
}

/** The details shown when the icon is pressed. */
function StatusDetails({ email: given, info: givenInfo }: { email: string; info: EmailStatusInfo }) {
  const t = useT();
  const qc = useQueryClient();
  const canCheck = useCan('contacts:write');
  const [email, setEmail] = useState(given);
  const [editing, setEditing] = useState(false);
  const live = useEmailStatus(email === given ? null : email);
  const info = email === given ? givenInfo : (live.data ?? givenInfo);
  const check = useMutation({
    mutationFn: () => api<EmailVerifierRow>('/email-verifier/check', { method: 'POST', json: { email } }),
    onSuccess: (row) => primeEmailStatuses(qc, [row]),
    onSettled: () => {
      void refreshEmailStatuses(qc);
      void qc.invalidateQueries({ queryKey: ['email-verifier'] });
    },
  });
  const state = check.isPending ? 'queued' : stateOf(info);
  const hint = STATE_HINT[state];
  if (editing) return <EditAddress email={email} onDone={(next) => { setEmail(next); setEditing(false); }} />;
  return (
    <div className="space-y-2.5">
      <EmailStateChip info={check.isPending ? { status: null, queued: true } : info} size="lg" />
      <p className="min-w-0 break-all font-medium">{email}</p>
      {hint && <p className="text-sm">{t(hint)}</p>}
      {info.reason && !check.isPending && <p className="text-xs text-muted-foreground">{t.maybe(EMAIL_CHECK_REASON_LABELS[info.reason])}</p>}
      {!info.status && !info.queued && !check.isPending && <p className="text-xs text-muted-foreground">{t('This address has not been checked yet.')}</p>}
      {(info.queued || check.isPending) && <p className="text-xs text-muted-foreground">{t('Checking now. This takes a few seconds.')}</p>}
      <div className="flex flex-wrap gap-1.5 text-xs">
        {info.guessed && (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-foreground">
            <Sparkles aria-hidden className="size-3" />
            {info.guessPattern ? t('Built from the pattern {pattern}', { pattern: t.maybe(EMAIL_PATTERN_LABELS[info.guessPattern]) }) : t('Built from a pattern')}
          </span>
        )}
        {info.role && <span className="rounded-full bg-muted px-2 py-0.5">{t('Shared mailbox')}</span>}
        {info.free && <span className="rounded-full bg-muted px-2 py-0.5">{t('Free email provider')}</span>}
      </div>
      {info.guessFrom && <p className="text-xs text-muted-foreground">{t('Learned from {email}', { email: info.guessFrom })}</p>}
      {info.checkedAt && <p className="text-xs text-muted-foreground">{t('Checked {when}', { when: relativeTime(info.checkedAt) })}</p>}
      {check.isError && (
        <p role="alert" className="text-xs text-critical">
          {check.error instanceof Error ? t.maybe(check.error.message) : t('Could not check this address.')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {canCheck && (
          <Button size="sm" onClick={() => check.mutate()} disabled={check.isPending}>
            <BadgeCheck aria-hidden /> {check.isPending ? t('Checking…') : info.status ? t('Check again') : t('Verify now')}
          </Button>
        )}
        {canCheck && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil aria-hidden /> {t('Edit address')}
          </Button>
        )}
        <Link href={`/app/email-verifier?search=${encodeURIComponent(email)}`} className="text-xs font-medium text-primary hover:underline">
          {t('Open Email Verifier')}
        </Link>
      </div>
    </div>
  );
}

const NO_INFO: EmailStatusInfo = { status: null, reason: null, checkedAt: null, queued: false, guessed: false, guessPattern: null, guessFrom: null, role: false, disposable: false, free: false };

/**
 * The status badge for an address: the state's icon on its own coloured circle. Press it for the details, Check
 * again and Edit address. Renders nothing for an empty address; shows "Not checked" until the verifier has looked.
 */
export function EmailStatusIcon({ email, className, info: given, labelled }: { email: string | null | undefined; className?: string; info?: EmailStatusInfo; labelled?: boolean }) {
  const t = useT();
  const q = useEmailStatus(given ? null : email);
  const info = given ?? q.data;
  if (!email || !email.includes('@')) return null;
  const state = stateOf(info);
  const look = EMAIL_STATE_LOOK[state];
  const label = t('Email status: {status}', { status: t(look.label) });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-email-status={state}
          // Inside a clickable table row the badge opens its details, not the row.
          onClick={(e) => e.stopPropagation()}
          aria-label={label}
          title={info?.reason ? `${t(look.label)}: ${t.maybe(EMAIL_CHECK_REASON_LABELS[info.reason])}` : t(look.label)}
          className={cn(
            'relative inline-flex shrink-0 items-center justify-center rounded-full outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring',
            labelled ? 'hover:brightness-110' : 'size-6 hover:scale-110',
            className,
          )}
        >
          {labelled ? <EmailStateChip info={info ?? NO_INFO} /> : <StateDisc state={state} className={cn('size-[1.125rem] shadow-sm', state === 'unchecked' && 'shadow-none')} />}
          {info?.guessed && <span aria-hidden className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-accent ring-2 ring-background" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <StatusDetails email={email.trim().toLowerCase()} info={info ?? NO_INFO} />
      </PopoverContent>
    </Popover>
  );
}

/** An address with its status icon in front, as a mailto link. Long addresses wrap instead of overlapping. */
export function EmailWithStatus({ email, className, linkClassName, children, labelled }: { email: string; className?: string; linkClassName?: string; children?: React.ReactNode; labelled?: boolean }) {
  if (labelled) {
    // The address, with its status named under it: Valid, Invalid, Accepts all... (ADR 0125).
    return (
      <span className={cn('inline-flex min-w-0 max-w-full flex-col items-start gap-1', className)}>
        <a href={`mailto:${email}`} className={cn('min-w-0 max-w-full break-all text-primary hover:underline', linkClassName)} title={email}>
          {children ?? email}
        </a>
        <EmailStatusIcon email={email} labelled />
      </span>
    );
  }
  return (
    <span className={cn('inline-flex min-w-0 max-w-full items-center gap-1', className)}>
      <EmailStatusIcon email={email} />
      <a href={`mailto:${email}`} className={cn('min-w-0 break-all text-primary hover:underline', linkClassName)} title={email}>
        {children ?? email}
      </a>
    </span>
  );
}

/** The address's current state as a chip, read live (the Email status row on contact and lead pages). */
export function LiveEmailState({ email }: { email: string }) {
  const q = useEmailStatus(email);
  return (
    <span className="inline-flex items-center gap-1.5">
      <EmailStateChip info={q.data ?? { status: null, queued: false }} />
      <EmailStatusIcon email={email} info={q.data} />
    </span>
  );
}
