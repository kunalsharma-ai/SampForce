'use client';

import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import {
  buildLocalPart,
  EMAIL_PATTERN_LABELS,
  EMAIL_PATTERNS,
  type EmailPattern,
  type EmailPatternApplyResult,
  type EmailPatternEmployee,
  type EmailPatternPlan,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, CheckCircle2, Lightbulb, Sparkles, Wand2 } from 'lucide-react';
import * as React from 'react';
import { api } from '@/lib/api';
import { refreshEmailStatuses } from '@/lib/email-status';
import { type MessageKey, useT } from '@/lib/i18n';
import { EmailStatusIcon } from './email-status-icon';

const STATE_LABEL: Record<EmailPatternEmployee['state'], MessageKey> = {
  ok: 'Ready',
  has_email: 'Has an email',
  missing_name: 'Needs a last name',
  taken: 'Already used',
  hidden: 'Details hidden',
};

/** first.last, f.last...: the pattern written the way people read it. */
const readable = (p: EmailPattern) => p.replace('{first}', 'first').replace('{last}', 'last').replace('{f}', 'f').replace('{l}', 'l');

/**
 * The email pattern builder (ADR 0110) on a company's Employees / POCs section. SampForce reads the addresses the
 * company's employees already have, works out the pattern (first.last, flast, first...), and proposes an address in
 * the same pattern for every employee without one. Nothing is saved until the person approves; saved addresses are
 * marked as built from a pattern and can go straight to the Email Verifier.
 */
export function EmailPatternDialog({ company, open, onOpenChange }: { company: { id: string; name: string }; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [pattern, setPattern] = React.useState<EmailPattern | ''>('');
  const [domain, setDomain] = React.useState('');
  const [domainDraft, setDomainDraft] = React.useState('');
  const [example, setExample] = React.useState<{ email: string; firstName: string; lastName: string } | null>(null);
  const [draft, setDraft] = React.useState({ email: '', firstName: '', lastName: '' });
  const [showExample, setShowExample] = React.useState(false);
  const [chosen, setChosen] = React.useState<Set<string>>(new Set());
  const [verify, setVerify] = React.useState(true);
  const [result, setResult] = React.useState<EmailPatternApplyResult | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setPattern('');
    setDomain('');
    setDomainDraft('');
    setExample(null);
    setDraft({ email: '', firstName: '', lastName: '' });
    setShowExample(false);
    setResult(null);
  }, [open]);

  const body = { ...(pattern ? { pattern } : {}), ...(domain ? { domain } : {}), ...(example ? { example: { email: example.email, firstName: example.firstName, ...(example.lastName ? { lastName: example.lastName } : {}) } } : {}) };
  const plan = useQuery({
    enabled: open,
    queryKey: ['email-pattern', company.id, body],
    queryFn: () => api<EmailPatternPlan>(`/companies/${company.id}/email-pattern/preview`, { method: 'POST', json: body }),
    retry: false,
  });
  const p = plan.data;
  const ready = React.useMemo(() => (p?.employees ?? []).filter((e) => e.state === 'ok' && e.proposed), [p]);
  // Every ready employee is ticked whenever the proposal changes.
  React.useEffect(() => setChosen(new Set(ready.map((e) => e.contactId))), [ready]);
  React.useEffect(() => {
    if (p?.domain && !domainDraft) setDomainDraft(p.domain);
  }, [p?.domain]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () =>
      api<EmailPatternApplyResult>(`/companies/${company.id}/email-pattern/apply`, {
        method: 'POST',
        json: { pattern: p!.pattern, domain: p!.domain, contactIds: [...chosen], verify, ...(example ? { basedOn: example.email } : {}) },
      }),
    onSuccess: (r) => setResult(r),
    onSettled: async () => {
      await Promise.all([
        ...['company-employees', 'contacts', 'company-dashboard', 'email-verifier', 'email-pattern'].map((k) => qc.invalidateQueries({ queryKey: [k] })),
        refreshEmailStatuses(qc),
      ]);
    },
  });

  const best = p?.pattern ? p.examples.filter((e) => e.patterns.includes(p.pattern!)) : [];
  const withoutEmail = (p?.employees ?? []).filter((e) => e.state !== 'has_email').length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[5%] max-h-[90vh] max-w-3xl overflow-y-auto p-6">
        <DialogTitle className="flex items-center gap-2 pe-8 text-lg font-semibold">
          <Wand2 aria-hidden className="size-5 text-primary" /> {t('Build emails from a pattern')}
        </DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">
          {t('SampForce learns how {company} writes its email addresses from the ones you already have, and writes the same kind of address for employees without one. Nothing is saved until you approve. No AI is used.', { company: company.name })}
        </DialogDescription>

        {plan.isPending && (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-20" />
            <Skeleton className="h-40" />
          </div>
        )}
        {plan.isError && (
          <p role="alert" className="mb-3 text-sm text-critical">
            {plan.error instanceof Error ? t.maybe(plan.error.message) : t('Could not work out the pattern.')}
          </p>
        )}

        {p && (
          <div className="space-y-4">
            {/* What was learned */}
            <div className={cn('rounded-xl border p-4', p.pattern ? 'border-primary/30 bg-primary/5' : 'border-warning/40 bg-warning/10')}>
              {p.pattern && p.domain ? (
                <div className="space-y-2">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <Sparkles aria-hidden className="size-4 text-primary" />
                    <span>{p.patternSource === 'chosen' ? t('Pattern you chose:') : t('Pattern found:')}</span>
                    <code className="rounded-md bg-surface px-2 py-0.5 font-mono text-sm font-semibold text-foreground ring-1 ring-border">
                      {readable(p.pattern)}@{p.domain}
                    </code>
                    <span className="text-muted-foreground">({t.maybe(EMAIL_PATTERN_LABELS[p.pattern])})</span>
                  </p>
                  {ready[0]?.proposed && <p className="text-xs text-muted-foreground">{t('For example: {name} → {email}', { name: ready[0].name, email: ready[0].proposed })}</p>}
                  {best.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t('Learned from: {list}', { list: best.slice(0, 3).map((e) => `${e.email} (${e.name})`).join(', ') + (best.length > 3 ? ` +${best.length - 3}` : '') })}
                    </p>
                  )}
                  {p.candidates.length > 1 && (
                    <p className="text-xs text-muted-foreground">
                      {t('Other patterns at this company: {list}', { list: p.candidates.filter((c) => c.pattern !== p.pattern).map((c) => `${t.maybe(EMAIL_PATTERN_LABELS[c.pattern])} (${c.count})`).join(', ') })}
                    </p>
                  )}
                </div>
              ) : (
                <p className="flex items-start gap-2 text-sm">
                  <Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                  {p.domain
                    ? t('None of the employees’ addresses shows a pattern yet. Type one address you know below, or choose a pattern.')
                    : t('Add one employee’s email address, or the company website, so SampForce knows the domain. Or type an address you know below.')}
                </p>
              )}
            </div>

            {/* Adjust */}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span className="font-medium">{t('Pattern')}</span>
                <select aria-label={t('Pattern')} className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm" value={pattern || p.pattern || ''} onChange={(e) => setPattern(e.target.value as EmailPattern)}>
                  {!p.pattern && <option value="">{t('Choose a pattern')}</option>}
                  {EMAIL_PATTERNS.map((x) => (
                    <option key={x} value={x}>
                      {`${t.maybe(EMAIL_PATTERN_LABELS[x])} → ${buildLocalPart(x, 'Jane', 'Doe')}`}
                    </option>
                  ))}
                </select>
              </label>
              <form
                className="space-y-1 text-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  setDomain(domainDraft.trim());
                }}
              >
                <span className="font-medium">{t('Domain')}</span>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <AtSign aria-hidden className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input aria-label={t('Domain')} className="h-9 ps-8" placeholder="company.com" value={domainDraft} onChange={(e) => setDomainDraft(e.target.value)} />
                  </div>
                  <Button type="submit" size="sm" variant="outline" className="h-9" disabled={!domainDraft.trim() || domainDraft.trim() === (domain || p.domain)}>
                    {t('Use')}
                  </Button>
                </div>
              </form>
            </div>

            <div>
              <button type="button" className="text-sm font-medium text-primary hover:underline" aria-expanded={showExample} onClick={() => setShowExample((s) => !s)}>
                {t('Learn from an address you know')}
              </button>
              {showExample && (
                <form
                  className="mt-2 grid gap-2 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPattern('');
                    setDomain('');
                    setDomainDraft('');
                    setExample({ ...draft, email: draft.email.trim(), firstName: draft.firstName.trim(), lastName: draft.lastName.trim() });
                  }}
                >
                  <Input aria-label={t('Known email address')} placeholder="jane.doe@company.com" type="email" required value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
                  <Input aria-label={t('Their first name')} placeholder={t('First name')} required value={draft.firstName} onChange={(e) => setDraft({ ...draft, firstName: e.target.value })} />
                  <Input aria-label={t('Their last name')} placeholder={t('Last name')} value={draft.lastName} onChange={(e) => setDraft({ ...draft, lastName: e.target.value })} />
                  <Button type="submit" size="sm" className="h-9">
                    {t('Learn')}
                  </Button>
                </form>
              )}
            </div>

            {/* The proposal */}
            <div className="relative overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[560px] text-sm" aria-label={t('Proposed addresses')}>
                <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-8 px-3 py-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        aria-label={t('Select all ready employees')}
                        checked={ready.length > 0 && chosen.size === ready.length}
                        disabled={!ready.length}
                        onChange={() => setChosen(chosen.size === ready.length ? new Set() : new Set(ready.map((e) => e.contactId)))}
                      />
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">{t('Employee')}</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">{t('Email')}</th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">{t('Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {p.employees.map((e) => (
                    <tr key={e.contactId} className={cn('align-top', e.state === 'has_email' && 'text-muted-foreground')}>
                      <td className="px-3 py-2">
                        {e.state === 'ok' && e.proposed && (
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            aria-label={t('Select {name}', { name: e.name })}
                            checked={chosen.has(e.contactId)}
                            onChange={() =>
                              setChosen((s) => {
                                const n = new Set(s);
                                if (n.has(e.contactId)) n.delete(e.contactId);
                                else n.add(e.contactId);
                                return n;
                              })
                            }
                          />
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-medium text-foreground">{e.name}</span>
                        {e.jobTitle && <span className="block text-xs text-muted-foreground">{e.jobTitle}</span>}
                      </td>
                      <td className="px-3 py-2">
                        {e.email ? (
                          <span className="flex min-w-0 items-center gap-1.5">
                            <EmailStatusIcon email={e.email} />
                            <span className="break-all">{e.email}</span>
                          </span>
                        ) : e.proposed ? (
                          <span className="flex min-w-0 items-center gap-1.5">
                            <Sparkles aria-hidden className="size-3.5 shrink-0 text-primary" />
                            <span className={cn('break-all font-medium', e.state === 'taken' ? 'text-muted-foreground line-through' : 'text-foreground')}>{e.proposed}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={cn(
                            'inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
                            e.state === 'ok' ? 'bg-success/10 text-success' : e.state === 'has_email' ? 'bg-muted text-muted-foreground' : 'bg-warning/10 text-warning',
                          )}
                        >
                          {t(STATE_LABEL[e.state])}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {!p.employees.length && (
                    <tr>
                      <td colSpan={4} className="px-3 py-4 text-center text-sm text-muted-foreground">
                        {t('No employees at this company yet.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {result && (
              <p role="status" className="flex items-start gap-2 rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
                <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>
                  {t('Saved {count} addresses.', { count: result.saved.length })}{' '}
                  {result.queued > 0 && t('They are being checked in the Email Verifier now; the icons update by themselves.')}
                  {result.skipped.length > 0 && ` ${t('Skipped {count}.', { count: result.skipped.length })}`}
                </span>
              </p>
            )}
            {save.isError && (
              <p role="alert" className="text-sm text-critical">
                {save.error instanceof Error ? t.maybe(save.error.message) : t('Could not save.')}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={verify} onChange={(e) => setVerify(e.target.checked)} />
                {t('Verify the new addresses straight away')}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{t('{ready} of {total} employees without an email can get one', { ready: ready.length, total: withoutEmail })}</span>
                <Button onClick={() => save.mutate()} disabled={!chosen.size || !p.pattern || !p.domain || save.isPending}>
                  <Wand2 aria-hidden /> {save.isPending ? t('Saving…') : t('Save {count} addresses', { count: chosen.size })}
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
