'use client';

import { Button, cn, Popover, PopoverContent, PopoverTrigger } from '@dealflow/ui';
import { EMAIL_CHECK_REASON_LABELS, EMAIL_PATTERN_LABELS, type EmailStatus, type EmailStatusInfo, type EmailVerifierRow } from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BadgeCheck, CircleDashed, CircleHelp, Hourglass, MailQuestion, MailX, ShieldAlert, Sparkles, XCircle } from 'lucide-react';
import Link from 'next/link';
import type { ComponentType } from 'react';
import { api } from '@/lib/api';
import { refreshEmailStatuses, useEmailStatus } from '@/lib/email-status';
import { relativeTime } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';

/** How each state looks wherever an address is shown (ADR 0110). Colour is never the only signal: each has its own shape. */
export const EMAIL_STATE_LOOK: Record<EmailStatus | 'unchecked' | 'queued', { icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; label: MessageKey; tone: string; chip: string }> = {
  valid: { icon: BadgeCheck, label: 'Valid', tone: 'text-success', chip: 'bg-success/10 text-success ring-success/30' },
  invalid: { icon: XCircle, label: 'Invalid', tone: 'text-critical', chip: 'bg-critical/10 text-critical ring-critical/30' },
  bounced: { icon: MailX, label: 'Bounced', tone: 'text-critical', chip: 'bg-critical/10 text-critical ring-critical/30' },
  catch_all: { icon: MailQuestion, label: 'Accept-all', tone: 'text-info', chip: 'bg-info/10 text-info ring-info/30' },
  unknown: { icon: CircleHelp, label: 'Unknown', tone: 'text-muted-foreground', chip: 'bg-muted text-muted-foreground ring-border' },
  risky: { icon: AlertTriangle, label: 'Risky', tone: 'text-warning', chip: 'bg-warning/10 text-warning ring-warning/30' },
  needs_verification: { icon: ShieldAlert, label: 'Check before emailing', tone: 'text-warning', chip: 'bg-warning/10 text-warning ring-warning/30' },
  unchecked: { icon: CircleDashed, label: 'Not checked', tone: 'text-muted-foreground/70', chip: 'bg-muted/60 text-muted-foreground ring-border' },
  queued: { icon: Hourglass, label: 'Checking…', tone: 'text-primary', chip: 'bg-primary/10 text-primary ring-primary/30' },
};

export const stateOf = (s: Pick<EmailStatusInfo, 'status' | 'queued'> | undefined): keyof typeof EMAIL_STATE_LOOK => (s?.queued && !s.status ? 'queued' : (s?.status ?? 'unchecked'));

/** A small pill with the state's icon and name, for tables and lists that have room. */
export function EmailStateChip({ info, className }: { info: Pick<EmailStatusInfo, 'status' | 'queued'>; className?: string }) {
  const t = useT();
  const look = EMAIL_STATE_LOOK[stateOf(info)];
  const Icon = look.icon;
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', look.chip, className)}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {t(look.label)}
    </span>
  );
}

/** The details shown when the icon is pressed. */
function StatusDetails({ email, info }: { email: string; info: EmailStatusInfo }) {
  const t = useT();
  const qc = useQueryClient();
  const canCheck = useCan('contacts:write');
  const check = useMutation({
    mutationFn: () => api<EmailVerifierRow>('/email-verifier/check', { method: 'POST', json: { email } }),
    onSettled: () => {
      void refreshEmailStatuses(qc);
      void qc.invalidateQueries({ queryKey: ['email-verifier'] });
    },
  });
  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-all font-medium">{email}</p>
        <EmailStateChip info={info} />
      </div>
      {info.reason && <p className="text-xs text-muted-foreground">{t.maybe(EMAIL_CHECK_REASON_LABELS[info.reason])}</p>}
      {!info.status && !info.queued && <p className="text-xs text-muted-foreground">{t('This address has not been checked yet.')}</p>}
      {info.queued && <p className="text-xs text-muted-foreground">{t('Waiting in the Email Verifier queue.')}</p>}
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
        <Link href={`/app/email-verifier?search=${encodeURIComponent(email)}`} className="text-xs font-medium text-primary hover:underline">
          {t('Open Email Verifier')}
        </Link>
      </div>
    </div>
  );
}

/**
 * The status icon for an address. Press it for the details and a Verify now button. Renders nothing for an empty
 * address; shows "Not checked" until the Email Verifier has looked at it.
 */
export function EmailStatusIcon({ email, className, info: given }: { email: string | null | undefined; className?: string; info?: EmailStatusInfo }) {
  const t = useT();
  const q = useEmailStatus(given ? null : email);
  const info = given ?? q.data;
  if (!email || !email.includes('@')) return null;
  const state = stateOf(info);
  const look = EMAIL_STATE_LOOK[state];
  const Icon = look.icon;
  const label = t('Email status: {status}', { status: t(look.label) });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-email-status={state}
          // Inside a clickable table row the icon opens its details, not the row.
          onClick={(e) => e.stopPropagation()}
          aria-label={label}
          title={info?.reason ? `${t(look.label)}: ${t.maybe(EMAIL_CHECK_REASON_LABELS[info.reason])}` : t(look.label)}
          className={cn('relative inline-flex size-5 shrink-0 items-center justify-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring', look.tone, className)}
        >
          <Icon aria-hidden className="size-4" />
          {info?.guessed && <span aria-hidden className="absolute -end-0.5 -top-0.5 size-1.5 rounded-full bg-accent ring-1 ring-background" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <StatusDetails email={email.trim().toLowerCase()} info={info ?? { status: null, reason: null, checkedAt: null, queued: false, guessed: false, guessPattern: null, guessFrom: null, role: false, disposable: false, free: false }} />
      </PopoverContent>
    </Popover>
  );
}

/** An address with its status icon in front, as a mailto link. Long addresses wrap instead of overlapping. */
export function EmailWithStatus({ email, className, linkClassName, children }: { email: string; className?: string; linkClassName?: string; children?: React.ReactNode }) {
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
      <EmailStatusIcon email={email} info={q.data} className="size-6" />
    </span>
  );
}
