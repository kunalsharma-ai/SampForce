'use client';

import type { SampbidxClientDashboard, SampbidxCompanyCompletion, SampbidxCompanyPreview, SampbidxCompanySendResult, SampbidxContactRole, SampbidxPreviewContact, SampbidxPreviewValue, SampbidxTransferRow } from '@dealflow/types';
import { SAMPBIDX_ATTACHMENT_MAX_BYTES, SAMPBIDX_PASTED_EMAIL_MAX_CHARS, SAMPBIDX_PASTED_MAX_FILES } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import { Textarea } from '@/components/crm/select';
import { ArrowLeft, ArrowRight, Award, Briefcase, Building2, Check, CircleCheck, ExternalLink, FileText, FileUp, Globe, Info, LayoutDashboard, ListChecks, Loader2, Mail, MapPin, Paperclip, Phone, Receipt, RotateCw, Send, Star, TriangleAlert, UserRound, Users, X } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { CompanyLogo } from '@/components/crm/company-logo';
import { CountryFlag, StatusChip } from '@/components/crm/status-chip';
import { ContributorBadge, StageChip } from '@/components/crm/stage-chip';
import { CountrySelect, TimeZoneSelect } from '@/components/forms/inputs';
import { countryName } from '@/components/forms/locale-data';
import { formatDate } from '@/lib/crm';
import { useRetrySampbidx, useSampbidxCompanyPreview, useSendCompanyToSampbidx } from '@/lib/employee-stages';
import { type MessageKey, useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';
import { type SampbidxUploadedFile, useSampbidxAttachments } from '@/lib/sampbidx';
import { formatBytes } from '@/components/forms/upload-zone';
import { useSampbidxEnabled } from './sampbidx';

/*
 * "Send to SampBidx" on a company (ADR 0080). Three steps: pick the employee who shared the RFQ and the RFQ; review
 * what SampBidx will get, in four sections, completing anything it requires; then the real answer from SampBidx,
 * with its reference, or the reason it failed and a retry. Nothing says "sent" before SampBidx confirms it.
 */

type Step = 'choose' | 'review' | 'result';
type ContactRole = SampbidxContactRole;
type ContactFix = NonNullable<SampbidxCompanyCompletion['contacts']>[string];

const SERVICE_CATEGORY: Record<string, MessageKey> = { QUANTITATIVE: 'Quantitative', QUALITATIVE: 'Qualitative' };

export function SendCompanyToSampbidx({ company, open, onOpenChange, initialContactId }: { company: { id: string; name: string }; open: boolean; onOpenChange: (o: boolean) => void; initialContactId?: string | null }) {
  const t = useT();
  const [step, setStep] = React.useState<Step>('choose');
  // contactId is the employee who shared the RFQ: always a primary contact (ADR 0137).
  const [contactId, setContactId] = React.useState<string | null>(initialContactId ?? null);
  const [rfqId, setRfqId] = React.useState<string | null>(null);
  const [primary, setPrimary] = React.useState<string[]>(initialContactId ? [initialContactId] : []);
  const [cc, setCc] = React.useState<string[]>([]);
  const [fixCompany, setFixCompany] = React.useState<NonNullable<SampbidxCompanyCompletion['company']>>({});
  const [fixContacts, setFixContacts] = React.useState<Record<string, ContactFix>>({});
  const [mayReceiveQuotes, setMayReceiveQuotes] = React.useState(true);
  const [note, setNote] = React.useState('');
  const [resend, setResend] = React.useState(false);
  const [result, setResult] = React.useState<SampbidxCompanySendResult | null>(null);
  // The client's RFQ email itself, with its documents (ADR 0137).
  const [mail, setMail] = React.useState<RfqMail>({ subject: '', text: '', files: [] });
  const extra = primary.filter((x) => x !== contactId);
  const preview = useSampbidxCompanyPreview(company.id, { contactId, rfqId, extra, cc }, open);
  const send = useSendCompanyToSampbidx();
  React.useEffect(() => {
    if (!open) return;
    setStep('choose');
    setResult(null);
    setContactId(initialContactId ?? null);
    setRfqId(null);
    setPrimary(initialContactId ? [initialContactId] : []);
    setCc([]);
    setFixCompany({});
    setFixContacts({});
    setNote('');
    setResend(false);
    setMail({ subject: '', text: '', files: [] });
    send.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialContactId]);
  const p = preview.data;
  /** Marks an employee PRIMARY, CC or not sent. The sharer moves to the next primary person when taken off. */
  const setRole = React.useCallback(
    (id: string, role: ContactRole | null) => {
      const nextPrimary = role === 'PRIMARY' ? (primary.includes(id) ? primary : [...primary, id]) : primary.filter((x) => x !== id);
      setPrimary(nextPrimary);
      setCc((c) => (role === 'CC' ? (c.includes(id) ? c : [...c, id]) : c.filter((x) => x !== id)));
      if (role === 'PRIMARY' && !contactId) setContactId(id);
      else if (role !== 'PRIMARY' && contactId === id) setContactId(nextPrimary[0] ?? null);
    },
    [primary, contactId],
  );
  const markSharer = (id: string) => {
    if (!primary.includes(id)) setPrimary((x) => [...x, id]);
    setCc((c) => c.filter((x) => x !== id));
    setContactId(id);
  };
  // The first employee who shares RFQs is the likely sender, never simply the company's primary contact.
  const autoPicked = React.useRef(false);
  React.useEffect(() => {
    if (!open) autoPicked.current = false;
    else if (!autoPicked.current && !contactId && !primary.length && p?.employees.length && p.employees[0]!.contributor !== 'NONE') {
      autoPicked.current = true;
      setPrimary([p.employees[0]!.id]);
      setContactId(p.employees[0]!.id);
    }
  }, [open, contactId, primary.length, p?.employees]);

  const contactValue = (c: SampbidxPreviewContact, k: 'email' | 'jobTitle' | 'phone' | 'country' | 'timeZone') => fixContacts[c.id]?.[k] ?? (c[k].value as string | null);
  const localBlockers: string[] = [];
  if (p) {
    if (!p.connected) localBlockers.push(t('SampBidx is not connected. A workspace admin connects it in Integrations.'));
    if (!contactId) localBlockers.push(t('Mark at least one primary contact: a person who sends you RFQs.'));
    for (const c of p.contacts) {
      for (const k of ['email', 'country', 'timeZone'] as const) {
        if (!contactValue(c, k)) localBlockers.push(t('{name}: {field} is required by SampBidx.', { name: String(c.name.value ?? ''), field: t(k === 'email' ? 'Email' : k === 'country' ? 'Country' : 'Time zone') }));
      }
    }
    const hasMail = !!(mail.subject.trim() || mail.text.trim() || mail.files.length);
    if (hasMail && !mail.subject.trim()) localBlockers.push(t('Enter the RFQ subject line.'));
    if (hasMail && mail.text.trim().length < 20) localBlockers.push(t('Paste the whole RFQ email.'));
    if (p.rfq?.missing.length) localBlockers.push(t('{number} is missing required RFQ details. Fill them in on the RFQ.', { number: p.rfq.number }));
    const chosenRfq = p.rfqs.find((r) => r.id === rfqId);
    if (chosenRfq?.alreadySent && !resend) localBlockers.push(t('{number} is already with SampBidx. Tick “Send a second copy” only if SampBidx should get it again.', { number: chosenRfq.number }));
  }

  const submit = () => {
    if (!contactId) return;
    const completion: SampbidxCompanyCompletion = {
      company: Object.fromEntries(Object.entries(fixCompany).filter(([, v]) => v)),
      contacts: Object.fromEntries(Object.entries(fixContacts).map(([id, v]) => [id, Object.fromEntries(Object.entries(v).filter(([, x]) => x))])),
    };
    send.mutate(
      { companyId: company.id, contactId, primaryContactIds: extra, ccContactIds: cc.filter((x) => !primary.includes(x)), rfqId, mayReceiveQuotes, completion, note: note.trim() || null, resend,
        rfqEmail: mail.subject.trim() || mail.text.trim() || mail.files.length ? { subject: mail.subject.trim(), text: mail.text.trim(), attachmentIds: mail.files.map((f) => f.id) } : null },
      {
        onSuccess: (r) => {
          setResult(r);
          setStep('result');
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[4%] flex max-h-[92vh] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <div className="relative overflow-hidden border-b border-border px-5 py-4 pe-12">
          <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-teal-500/15 via-sky-500/10 to-violet-500/10" />
          <div className="relative flex items-start gap-3">
            <span aria-hidden className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-sky-600 text-white shadow-md">
              <Send className="size-5" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="break-words text-lg font-semibold">{t('Send {company} to SampBidx', { company: company.name })}</DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">{t('The whole company dashboard goes to SampBidx as a client, with only the primary and CC people you mark, and the RFQ if you pick one.')}</DialogDescription>
            </div>
          </div>
          <ol className="relative mt-4 flex flex-wrap items-center gap-2 text-xs font-medium" aria-label={t('Steps')}>
            {(
              [
                ['choose', 'Contacts and RFQ'],
                ['review', 'Review'],
                ['result', 'Result'],
              ] as [Step, MessageKey][]
            ).map(([s, label], i) => {
              const at = ['choose', 'review', 'result'].indexOf(step);
              const done = i < at;
              return (
                <li key={s} className="flex items-center gap-2" aria-current={step === s ? 'step' : undefined}>
                  <span className={cn('flex size-6 items-center justify-center rounded-full border text-[11px] transition-colors', step === s ? 'border-primary bg-primary text-primary-foreground' : done ? 'border-success bg-success text-white' : 'border-border bg-surface text-muted-foreground')}>
                    {done ? <Check aria-hidden className="size-3.5" /> : i + 1}
                  </span>
                  <span className={cn(step === s ? 'text-foreground' : 'text-muted-foreground')}>{t(label)}</span>
                  {i < 2 && <span aria-hidden className="h-px w-6 bg-border" />}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {preview.isPending && !p ? (
            <Skeleton className="h-64" />
          ) : preview.error && !p ? (
            <p role="alert" className="text-sm text-critical">{preview.error.message}</p>
          ) : !p ? null : step === 'choose' ? (
            <ChooseStep p={p} contactId={contactId} primary={primary} cc={cc} setRole={setRole} markSharer={markSharer} rfqId={rfqId} setRfqId={setRfqId} resend={resend} setResend={setResend} mail={mail} setMail={setMail} />
          ) : step === 'review' ? (
            <ReviewStep
              p={p}
              fixCompany={fixCompany}
              setFixCompany={setFixCompany}
              fixContacts={fixContacts}
              setFixContact={(id, v) => setFixContacts((m) => ({ ...m, [id]: { ...m[id], ...v } }))}
              contactValue={contactValue}
              blockers={localBlockers}
              mayReceiveQuotes={mayReceiveQuotes}
              setMayReceiveQuotes={setMayReceiveQuotes}
              note={note}
              setNote={setNote}
              mail={mail}
            />
          ) : result ? (
            <ResultStep result={result} onRetried={(r) => setResult((x) => (x ? { client: x.client.id === r.id ? r : x.client, rfq: x.rfq?.id === r.id ? r : x.rfq, email: x.email?.id === r.id ? r : (x.email ?? null) } : x))} />
          ) : null}
          {send.error && (
            <p role="alert" className="mt-3 rounded-lg border border-critical/40 bg-critical/5 px-3 py-2 text-sm text-critical">
              {send.error.message}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-5 py-3">
          {step === 'review' ? (
            <Button variant="ghost" onClick={() => setStep('choose')}>
              <ArrowLeft aria-hidden className="rtl:-scale-x-100" /> {t('Back')}
            </Button>
          ) : (
            <span />
          )}
          {step === 'choose' && (
            <Button disabled={!contactId || !p} onClick={() => setStep('review')}>
              {t('Review what SampBidx gets')} <ArrowRight aria-hidden className="rtl:-scale-x-100" />
            </Button>
          )}
          {step === 'review' && (
            <Button disabled={!!localBlockers.length || send.isPending || preview.isFetching} onClick={submit} className="bg-gradient-to-r from-teal-600 to-sky-600 text-white hover:from-teal-700 hover:to-sky-700">
              <Send aria-hidden /> {send.isPending ? t('Waiting for SampBidx…') : rfqId || mail.text.trim() ? t('Send client and RFQ') : t('Send client')}
            </Button>
          )}
          {step === 'result' && <Button onClick={() => onOpenChange(false)}>{t('Done')}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ChooseStep({
  p,
  contactId,
  primary,
  cc,
  setRole,
  markSharer,
  rfqId,
  setRfqId,
  resend,
  setResend,
  mail,
  setMail,
}: {
  mail: RfqMail;
  setMail: React.Dispatch<React.SetStateAction<RfqMail>>;
  p: SampbidxCompanyPreview;
  contactId: string | null;
  primary: string[];
  cc: string[];
  setRole: (id: string, role: ContactRole | null) => void;
  markSharer: (id: string) => void;
  rfqId: string | null;
  setRfqId: (id: string | null) => void;
  resend: boolean;
  setResend: (v: boolean) => void;
}) {
  const t = useT();
  const [q, setQ] = React.useState('');
  const needle = q.trim().toLowerCase();
  const people = p.employees.filter((e) => !needle || [e.name, e.jobTitle, e.email, e.phone].some((x) => x?.toLowerCase().includes(needle)));
  const chosen = p.employees.find((e) => e.id === contactId);
  const chosenRfq = p.rfqs.find((r) => r.id === rfqId);
  const roleOf = (id: string): ContactRole | null => (primary.includes(id) ? 'PRIMARY' : cc.includes(id) ? 'CC' : null);
  const nameOf = (id: string) => p.employees.find((e) => e.id === id)?.name ?? '';
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <section aria-labelledby="client-contacts" className="min-w-0 space-y-3">
        <div>
          <h3 id="client-contacts" className="text-sm font-semibold">
            {t('Client contacts for SampBidx')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('Mark everyone who sends you RFQs as Primary, and anyone to copy as CC. Only the people you mark go to SampBidx, with their email and phone.')}</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2" data-testid="role-summary">
          <RoleBox role="PRIMARY" ids={primary} nameOf={nameOf} sharer={contactId} />
          <RoleBox role="CC" ids={cc.filter((x) => !primary.includes(x))} nameOf={nameOf} sharer={null} />
        </div>
        {p.employees.length > 6 && <Input aria-label={t('Search employees')} placeholder={t('Search employees')} className="h-9" value={q} onChange={(e) => setQ(e.target.value)} />}
        {!p.employees.length ? (
          <p className="text-sm text-muted-foreground">{t('Add the employee who shared the RFQ to this company first.')}</p>
        ) : (
          <ul aria-labelledby="client-contacts" className="max-h-[26rem] space-y-1.5 overflow-y-auto pe-1">
            {people.map((e) => {
              const role = roleOf(e.id);
              const sharer = e.id === contactId;
              return (
                <li
                  key={e.id}
                  data-employee={e.name}
                  className={cn(
                    'rounded-xl border px-3 py-2 transition-colors',
                    role === 'PRIMARY' ? 'border-primary/60 bg-primary/[0.06] shadow-sm' : role === 'CC' ? 'border-sky-400/60 bg-sky-500/[0.06]' : 'border-border bg-surface',
                  )}
                >
                  <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                    <div className="min-w-[11rem] flex-1 space-y-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 break-words font-medium">{e.name}</span>
                        <ContributorBadge status={e.contributor} />
                      </span>
                      {e.jobTitle && <span className="block truncate text-xs text-muted-foreground" title={e.jobTitle}>{e.jobTitle}</span>}
                      <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <Mail aria-hidden className="size-3 shrink-0" />
                          <span className="truncate" title={e.email ?? undefined}>{e.email ?? t('No email')}</span>
                        </span>
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <Phone aria-hidden className="size-3 shrink-0" />
                          <span className="truncate" title={e.phone ?? undefined}>{e.phone ?? t('No phone')}</span>
                        </span>
                      </span>
                      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {e.stage && <StageChip stage={{ ...e.stage, key: e.stage.key as never, phase: e.stage.phase as never }} />}
                        <span>{t('{n} RFQs', { n: String(e.rfqCount) })}</span>
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <div role="group" aria-label={t('Role of {name}', { name: e.name })} className="inline-flex rounded-lg border border-border bg-background p-0.5 shadow-sm">
                        {(
                          [
                            ['PRIMARY', 'Primary'],
                            ['CC', 'CC'],
                            [null, 'Not sent'],
                          ] as [ContactRole | null, MessageKey][]
                        ).map(([r, label]) => {
                          const on = role === r;
                          return (
                            <button
                              key={label}
                              type="button"
                              aria-pressed={on}
                              onClick={() => setRole(e.id, r)}
                              className={cn(
                                'min-h-7 rounded-md px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                on ? (r === 'PRIMARY' ? 'bg-primary text-primary-foreground' : r === 'CC' ? 'bg-sky-700 text-white' : 'bg-muted text-foreground') : 'text-muted-foreground hover:bg-muted/60',
                              )}
                            >
                              {t(label)}
                            </button>
                          );
                        })}
                      </div>
                      {role === 'PRIMARY' && (
                        <button
                          type="button"
                          aria-pressed={sharer}
                          onClick={() => markSharer(e.id)}
                          className={cn('inline-flex min-h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', sharer ? 'bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200' : 'text-muted-foreground hover:bg-muted/60')}
                        >
                          <Star aria-hidden className={cn('size-3.5', sharer && 'fill-current')} /> {sharer ? t('Shared this RFQ') : t('Mark as the one who shared the RFQ')}
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{t('Only the employees you tick go to SampBidx. Internal notes and other records never do.')}</p>
      </section>

      <section aria-labelledby="which-rfq" className="min-w-0 space-y-2">
        <h3 id="which-rfq" className="text-sm font-semibold">
          {t('Which RFQ?')}
        </h3>
        <div role="radiogroup" aria-labelledby="which-rfq" className="max-h-96 space-y-1.5 overflow-y-auto pe-1">
          <div>
            <RfqOption on={!rfqId} onClick={() => setRfqId(null)} title={t('Client details only')} sub={t('Create or update the client in SampBidx without an RFQ.')} />
          </div>
          {p.rfqs.map((r) => (
            <div key={r.id}>
              <RfqOption
                on={r.id === rfqId}
                onClick={() => setRfqId(r.id)}
                title={`${r.number} · ${r.projectName}`}
                sub={[formatDate(r.receivedAt), r.contact ? t('from {name}', { name: r.contact.name }) : t('No employee linked')].join(' · ')}
                badge={r.alreadySent ? t('Already in SampBidx') : r.contact?.id === contactId ? t('From this employee') : null}
                badgeTone={r.alreadySent ? 'teal' : 'primary'}
              />
            </div>
          ))}
        </div>
        {!p.rfqs.length && <p className="text-xs text-muted-foreground">{t('This company has no RFQs yet. Record the RFQ first, or send the client details only.')}</p>}
        {chosenRfq?.alreadySent && (
          <label className="flex min-h-7 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={resend} onChange={(e) => setResend(e.target.checked)} />
            {t('Send a second copy')}
          </label>
        )}
        {chosenRfq && chosen && chosenRfq.contact && chosenRfq.contact.id !== chosen.id && (
          <p className="flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">
            <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {t('This RFQ is linked to {other}. Sending it records {name} as the employee who shared it.', { other: chosenRfq.contact.name, name: chosen.name })}
          </p>
        )}
      </section>

      <RfqEmailBox mail={mail} setMail={setMail} />

      {p.transfers.length > 0 && (
        <section aria-labelledby="earlier-sends" className="space-y-2 lg:col-span-2">
          <h3 id="earlier-sends" className="text-sm font-semibold">
            {t('Earlier sends')}
          </h3>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {p.transfers.slice(0, 6).map((x) => (
              <TransferLine key={x.id} x={x} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type RfqMail = { subject: string; text: string; files: SampbidxUploadedFile[] };

/** The client's RFQ email: subject line, the email itself and its documents, uploaded as they are added (ADR 0137). */
function RfqEmailBox({ mail, setMail }: { mail: RfqMail; setMail: React.Dispatch<React.SetStateAction<RfqMail>> }) {
  const t = useT();
  const id = React.useId();
  const files = useSampbidxAttachments();
  const input = React.useRef<HTMLInputElement>(null);
  const [error, setError] = React.useState<string | null>(null);
  const add = async (list: FileList | null) => {
    setError(null);
    let count = mail.files.length;
    for (const f of Array.from(list ?? [])) {
      if (count >= SAMPBIDX_PASTED_MAX_FILES) {
        setError(t('Add at most {count} files.', { count: SAMPBIDX_PASTED_MAX_FILES }));
        break;
      }
      if (f.size > SAMPBIDX_ATTACHMENT_MAX_BYTES) {
        setError(t('{name} is over 20 MB.', { name: f.name }));
        continue;
      }
      try {
        const row = await files.add.mutateAsync(f);
        count++;
        setMail((m) => ({ ...m, files: [...m.files, row] }));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }
    if (input.current) input.current.value = '';
  };
  const remove = (f: SampbidxUploadedFile) => {
    setMail((m) => ({ ...m, files: m.files.filter((x) => x.id !== f.id) }));
    files.remove.mutate(f.id);
  };
  return (
    <section aria-labelledby={`${id}-h`} className="min-w-0 space-y-2.5 rounded-xl border border-indigo-300/60 bg-indigo-500/[0.04] p-4 lg:col-span-2" data-testid="rfq-email-box">
      <div>
        <h3 id={`${id}-h`} className="flex items-center gap-2 text-sm font-semibold">
          <Mail aria-hidden className="size-4 text-indigo-600 dark:text-indigo-300" /> {t('RFQ email and documents (optional)')}
        </h3>
        <p className="text-xs text-muted-foreground">{t('Paste the client’s RFQ email with its subject line and add its documents. SampBidx gets them with the company, sent to the primary people with the CC people copied.')}</p>
      </div>
      <div className="grid gap-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <label className="block min-w-0 space-y-1 text-sm">
          <span className="font-medium">{t('RFQ subject line')}</span>
          <Input value={mail.subject} maxLength={300} onChange={(e) => setMail((m) => ({ ...m, subject: e.target.value }))} placeholder={t('e.g. RFQ: Oncologists, India, n=150')} />
        </label>
        <label className="block min-w-0 space-y-1 text-sm md:row-span-2">
          <span className="font-medium">{t('RFQ email')}</span>
          <Textarea value={mail.text} rows={6} maxLength={SAMPBIDX_PASTED_EMAIL_MAX_CHARS} onChange={(e) => setMail((m) => ({ ...m, text: e.target.value }))} placeholder={t('Paste the whole email here, as the client sent it.')} />
        </label>
        <div className="min-w-0 space-y-2">
          <input ref={input} id={`${id}-files`} type="file" multiple tabIndex={-1} aria-label={t('Add RFQ documents')} className="sr-only" onChange={(e) => void add(e.target.files)} />
          <Button type="button" size="sm" variant="outline" disabled={files.add.isPending} onClick={() => input.current?.click()}>
            {files.add.isPending ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <FileUp aria-hidden />} {t('Add RFQ documents')}
          </Button>
          <p className="text-xs text-muted-foreground">{t('Up to {count} files, 20 MB each.', { count: SAMPBIDX_PASTED_MAX_FILES })}</p>
          {mail.files.length > 0 && (
            <ul className="space-y-1" aria-label={t('RFQ documents')}>
              {mail.files.map((f) => (
                <li key={f.id} className="flex min-w-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2 py-1 text-xs">
                  <Paperclip aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span>
                  <span className="shrink-0 text-muted-foreground">{formatBytes(f.sizeBytes)}</span>
                  <button type="button" className="grid size-6 shrink-0 place-items-center rounded-full hover:bg-muted" aria-label={t('Remove {name}', { name: f.name })} onClick={() => remove(f)}>
                    <X aria-hidden className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p role="alert" className="text-xs text-critical">{error}</p>}
        </div>
      </div>
    </section>
  );
}

function RoleBadge({ role }: { role: ContactRole }) {
  const t = useT();
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide', role === 'PRIMARY' ? 'bg-primary text-primary-foreground' : 'bg-sky-700 text-white')}>
      {role === 'PRIMARY' ? t('Primary') : t('CC')}
    </span>
  );
}

/** The people marked for one role, as chips; the one who shared the RFQ has a star. */
function RoleBox({ role, ids, nameOf, sharer }: { role: ContactRole; ids: string[]; nameOf: (id: string) => string; sharer: string | null }) {
  const t = useT();
  return (
    <div className={cn('min-w-0 rounded-xl border px-3 py-2', role === 'PRIMARY' ? 'border-primary/40 bg-primary/[0.04]' : 'border-sky-400/50 bg-sky-500/[0.04]')}>
      <p className="flex items-center gap-2 text-xs font-semibold">
        <RoleBadge role={role} />
        <span className="text-muted-foreground">{role === 'PRIMARY' ? t('Send RFQs, get the quote ({n})', { n: String(ids.length) }) : t('Copied on RFQs and quotes ({n})', { n: String(ids.length) })}</span>
      </p>
      {ids.length ? (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {ids.map((id) => (
            <li key={id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium">
              {id === sharer && <Star aria-label={t('Shared this RFQ')} className="size-3 shrink-0 fill-amber-400 text-amber-500" />}
              <span className="truncate">{nameOf(id)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-xs text-muted-foreground">{role === 'PRIMARY' ? t('Nobody yet. Mark at least one.') : t('Nobody. That is fine.')}</p>
      )}
    </div>
  );
}

const PERFORMANCE: [keyof SampbidxClientDashboard['performance'], MessageKey, string][] = [
  ['employees', 'Employees', '#6366f1'],
  ['rfqsReceived', 'RFQs received', '#0d9488'],
  ['rfqsSubmitted', 'RFQs submitted', '#0284c7'],
  ['rfqsWon', 'RFQs won', '#16a34a'],
  ['rfqsLost', 'RFQs lost', '#e11d48'],
  ['openOpportunities', 'Open opportunities', '#d97706'],
  ['wonOpportunities', 'Won opportunities', '#7c3aed'],
];

function Chips({ items, tone = 'bg-muted text-foreground' }: { items: string[]; tone?: string }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((x) => (
        <li key={x} className={cn('max-w-full break-words rounded-full px-2.5 py-0.5 text-xs font-medium', tone)}>
          {x}
        </li>
      ))}
    </ul>
  );
}

function Card({ icon: Icon, title, children, testId }: { icon: typeof Building2; title: string; children: React.ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} className="min-w-0 rounded-xl border border-border bg-surface p-4 shadow-sm">
      <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <span aria-hidden className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="size-4" />
        </span>
        {title}
      </h4>
      <div className="space-y-3 text-sm">{children}</div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-0.5 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/**
 * What SampBidx's client dashboard will show (ADR 0137): the company header with logo, the counts, offices and
 * branches, business information, links and extra details, and the primary and CC people. Built from the same data
 * that is sent, so what you see here is what SampBidx gets.
 */
function DashboardPreview({ companyId, d, contacts }: { companyId: string; d: SampbidxClientDashboard; contacts: SampbidxPreviewContact[] }) {
  const t = useT();
  const pr = d.profile;
  const loc = d.location;
  const where = [loc.city, loc.country ? countryName(loc.country, t.formatLocale) : null].filter(Boolean).join(', ');
  const facts = [
    pr.foundedYear ? t('Founded {year}', { year: String(pr.foundedYear) }) : null,
    pr.employeeCount ? t('{n} employees', { n: pr.employeeCount.toLocaleString(t.formatLocale) }) : pr.companySize ? t('{n} employees', { n: pr.companySize }) : null,
    pr.companyType,
    pr.operatingStatus,
  ].filter((x): x is string => !!x);
  const cd = d.contactDetails;
  const primary = contacts.filter((c) => c.role === 'PRIMARY');
  const cc = contacts.filter((c) => c.role === 'CC');
  const hasBusiness = d.business.services.length || d.business.products.length || d.business.industriesServed.length || pr.certifications.length;
  const hasPeople = pr.ceo || pr.founders.length || pr.leadership.length || pr.parentCompany || pr.ownership;
  return (
    <section aria-labelledby="dashboard-preview" className="space-y-3" data-testid="dashboard-preview">
      <h3 id="dashboard-preview" className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        <LayoutDashboard aria-hidden className="size-4 text-primary" /> {t('Company dashboard SampBidx gets')}
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{t('Internal remarks, owners and money stay in SampForce')}</span>
      </h3>

      <div className="relative overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
        <div aria-hidden className="absolute inset-x-0 top-0 h-20 bg-gradient-to-r from-teal-500/25 via-sky-500/20 to-violet-500/25" />
        <div className="relative flex flex-wrap items-start gap-4 px-5 pb-4 pt-6">
          <CompanyLogo company={{ name: pr.name, logo: d.logo ? { url: `/api/v1/companies/${companyId}/logo?v=${d.logo.sha256.slice(0, 10)}`, source: 'UPLOAD', status: 'FOUND', width: d.logo.width } : null }} size="xl" className="ring-4 ring-surface" />
          <div className="min-w-[12rem] flex-1 space-y-1.5 pt-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="break-words text-xl font-bold leading-tight">{pr.name}</span>
              {pr.leadNumber && <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">{pr.leadNumber}</span>}
              {pr.status && <StatusChip status={pr.status} />}
              {pr.wonAt && <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">{t('Client since {date}', { date: formatDate(pr.wonAt) })}</span>}
            </p>
            {pr.legalName && pr.legalName !== pr.name && <p className="break-words text-sm text-muted-foreground">{pr.legalName}</p>}
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              {pr.industry && (
                <span className="inline-flex items-center gap-1">
                  <Briefcase aria-hidden className="size-3.5" /> {pr.industry}
                </span>
              )}
              {where && (
                <span className="inline-flex items-center gap-1">
                  {loc.country ? <CountryFlag code={loc.country} decorative /> : <MapPin aria-hidden className="size-3.5" />} {where}
                </span>
              )}
              {loc.timeZone && <span>{loc.timeZone}</span>}
            </p>
            {facts.length > 0 && <Chips items={facts} tone="bg-background/80 text-foreground ring-1 ring-border" />}
          </div>
        </div>
        {(pr.overview || pr.aiSummary) && <p className="relative border-t border-border px-5 py-3 text-sm leading-relaxed">{pr.overview ?? pr.aiSummary}</p>}
        <ul className="relative grid grid-cols-2 gap-px border-t border-border bg-border sm:grid-cols-4 lg:grid-cols-7">
          {PERFORMANCE.map(([k, label, color]) => (
            <li key={k} className="min-w-0 bg-surface px-3 py-2.5">
              <span className="block truncate text-[11px] font-semibold text-muted-foreground" title={t(label)}>{t(label)}</span>
              <span className="block text-xl font-extrabold tabular-nums" style={{ color }}>{d.performance[k].toLocaleString(t.formatLocale)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card icon={Building2} title={t('Offices and branches ({n})', { n: String(d.offices.length) })} testId="dashboard-offices">
          {d.offices.length ? (
            <ul className="space-y-2">
              {d.offices.map((o, i) => (
                <li key={`${o.kind}-${o.externalId ?? i}`} className="min-w-0 rounded-lg border border-border bg-background/60 px-3 py-2">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {o.country && <CountryFlag code={o.country} decorative />}
                    <span className="min-w-0 break-words">{o.label}</span>
                    <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', o.kind === 'HEAD_OFFICE' ? 'bg-primary/10 text-primary' : o.kind === 'BRANCH' ? 'bg-violet-500/10 text-violet-700 dark:text-violet-300' : 'bg-muted text-muted-foreground')}>
                      {o.kind === 'HEAD_OFFICE' ? t('Head office') : o.kind === 'BRANCH' ? t('Branch') : t('Office')}
                    </span>
                  </p>
                  <p className="break-words text-xs text-muted-foreground">{[o.address, o.city, o.state, o.postalCode, o.country ? countryName(o.country, t.formatLocale) : null].filter(Boolean).join(', ') || '—'}</p>
                  {(o.email || o.phone || o.contactPerson) && (
                    <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                      {o.contactPerson && <span className="inline-flex items-center gap-1"><UserRound aria-hidden className="size-3" /> {o.contactPerson}</span>}
                      {o.email && <span className="inline-flex min-w-0 items-center gap-1 break-all"><Mail aria-hidden className="size-3 shrink-0" /> {o.email}</span>}
                      {o.phone && <span className="inline-flex items-center gap-1"><Phone aria-hidden className="size-3" /> {o.phone}</span>}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t('No address recorded.')}</p>
          )}
        </Card>

        <Card icon={Users} title={t('People SampBidx gets ({n})', { n: String(contacts.length) })} testId="dashboard-people">
          {[
            ['PRIMARY', primary],
            ['CC', cc],
          ].map(([role, list]) =>
            (list as SampbidxPreviewContact[]).length ? (
              <div key={role as string} className="space-y-1.5">
                <RoleBadge role={role as ContactRole} />
                <ul className="space-y-1.5">
                  {(list as SampbidxPreviewContact[]).map((c) => (
                    <li key={c.id} className="min-w-0 rounded-lg border border-border bg-background/60 px-3 py-1.5">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        <span className="min-w-0 break-words">{String(c.name.value ?? '')}</span>
                        {c.sharedRfq && <Star aria-label={t('Shared the RFQ')} className="size-3.5 fill-amber-400 text-amber-500" />}
                        {c.jobTitle.value && <span className="text-xs font-normal text-muted-foreground">{String(c.jobTitle.value)}</span>}
                      </p>
                      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        <span className="inline-flex min-w-0 items-center gap-1 break-all"><Mail aria-hidden className="size-3 shrink-0" /> {String(c.email.value ?? '—')}</span>
                        <span className="inline-flex items-center gap-1"><Phone aria-hidden className="size-3" /> {String(c.phone.value ?? '—')}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
          {!contacts.length && <p className="text-muted-foreground">{t('Nobody marked yet.')}</p>}
        </Card>

        {hasBusiness ? (
          <Card icon={Award} title={t('Business information')} testId="dashboard-business">
            {d.business.services.length > 0 && <div className="space-y-1"><p className="text-xs font-medium text-muted-foreground">{t('Services')}</p><Chips items={d.business.services} tone="bg-teal-500/10 text-teal-900 dark:text-teal-200" /></div>}
            {d.business.products.length > 0 && <div className="space-y-1"><p className="text-xs font-medium text-muted-foreground">{t('Products')}</p><Chips items={d.business.products} tone="bg-sky-500/10 text-sky-900 dark:text-sky-200" /></div>}
            {d.business.industriesServed.length > 0 && <div className="space-y-1"><p className="text-xs font-medium text-muted-foreground">{t('Industries served')}</p><Chips items={d.business.industriesServed} tone="bg-violet-500/10 text-violet-900 dark:text-violet-200" /></div>}
            {pr.certifications.length > 0 && <div className="space-y-1"><p className="text-xs font-medium text-muted-foreground">{t('Certifications')}</p><Chips items={pr.certifications} tone="bg-amber-500/10 text-amber-900 dark:text-amber-200" /></div>}
          </Card>
        ) : null}

        <Card icon={Globe} title={t('Website, emails and social profiles')} testId="dashboard-links">
          <dl className="space-y-2">
            {cd.websites.length > 0 && <Fact label={t('Website')}>{cd.websites.join(', ')}</Fact>}
            {(cd.primaryEmail || cd.emails.length > 0) && <Fact label={t('Emails')}>{[...new Set([cd.primaryEmail, ...cd.emails.map((e) => (e.label ? `${e.value} (${e.label})` : e.value))].filter(Boolean))].join(', ')}</Fact>}
            {(cd.primaryPhone || cd.phones.length > 0) && <Fact label={t('Phones')}>{[...new Set([cd.primaryPhone, ...cd.phones.map((e) => e.value)].filter(Boolean))].join(', ')}</Fact>}
            {cd.contactPageUrl && <Fact label={t('Contact page')}>{cd.contactPageUrl}</Fact>}
          </dl>
          {d.socialLinks.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {d.socialLinks.map((l) => (
                <li key={l.url} className="max-w-full">
                  <a href={l.url} target="_blank" rel="noopener noreferrer" title={l.url} className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-full border border-border bg-background px-2.5 text-xs font-medium hover:border-primary/50">
                    <span className="truncate">{l.label}</span> <ExternalLink aria-hidden className="size-3 shrink-0" />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            !cd.websites.length && !cd.primaryEmail && <p className="text-muted-foreground">{t('No links recorded.')}</p>
          )}
        </Card>

        {hasPeople ? (
          <Card icon={UserRound} title={t('Leadership and ownership')} testId="dashboard-leadership">
            <dl className="space-y-2">
              {pr.ceo && <Fact label={t('CEO')}>{pr.ceo}</Fact>}
              {pr.founders.length > 0 && <Fact label={t('Founders')}>{pr.founders.join(', ')}</Fact>}
              {pr.leadership.length > 0 && <Fact label={t('Leadership')}>{pr.leadership.map((l) => (l.title ? `${l.name} (${l.title})` : l.name)).join(', ')}</Fact>}
              {pr.parentCompany && <Fact label={t('Parent company')}>{pr.parentCompany}</Fact>}
              {pr.ownership && <Fact label={t('Ownership')}>{pr.ownership}</Fact>}
            </dl>
          </Card>
        ) : null}

        {d.moreDetails.length + d.customFields.length > 0 || pr.specialties || pr.businessCategory ? (
          <Card icon={ListChecks} title={t('More details')} testId="dashboard-more">
            <dl className="space-y-2">
              {pr.businessCategory && <Fact label={t('Business category')}>{pr.businessCategory}</Fact>}
              {pr.specialties && <Fact label={t('Specialties')}>{pr.specialties}</Fact>}
              {d.moreDetails.map((m, i) => (
                <Fact key={`m-${i}`} label={m.label}>{m.value}</Fact>
              ))}
              {d.customFields.map((f) => (
                <Fact key={f.key} label={f.label}>{f.value}</Fact>
              ))}
            </dl>
          </Card>
        ) : null}
      </div>
    </section>
  );
}

function RfqOption({ on, onClick, title, sub, badge, badgeTone }: { on: boolean; onClick: () => void; title: string; sub: string; badge?: string | null; badgeTone?: 'teal' | 'primary' }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn('flex w-full items-start gap-3 rounded-xl border px-3 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'border-primary bg-primary/[0.07] shadow-sm' : 'border-border bg-surface hover:border-primary/40')}
    >
      <span aria-hidden className={cn('mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border-2', on ? 'border-primary' : 'border-muted-foreground/50')}>
        {on && <span className="size-2 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words text-sm font-medium">{title}</span>
          {badge && (
            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', badgeTone === 'teal' ? 'bg-teal-100 text-teal-900 dark:bg-teal-400/15 dark:text-teal-200' : 'bg-primary/10 text-primary')}>{badge}</span>
          )}
        </span>
        <span className="block truncate text-xs text-muted-foreground" title={sub}>
          {sub}
        </span>
      </span>
    </button>
  );
}

/** A labelled value: shown as read, or as an input when SampBidx needs it and SampForce has none. */
function FieldRow({ label, v, required, children, from, done }: { label: string; v: React.ReactNode; required?: boolean; children?: React.ReactNode; from?: SampbidxPreviewValue['from'] | null; done?: boolean }) {
  const t = useT();
  return (
    <div className={cn('grid min-w-0 gap-1 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-center sm:gap-3', children && required && !done && 'rounded-lg bg-critical/[0.06] p-1.5 ring-1 ring-critical/40')}>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
        {required && <span className="text-critical"> *</span>}
      </dt>
      <dd className="min-w-0 text-sm">
        {children ?? (
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="min-w-0 break-words">{v ?? <span className="text-muted-foreground">{t('Not in SampForce')}</span>}</span>
            {from === 'company' && <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{t('from the company')}</span>}
          </span>
        )}
      </dd>
    </div>
  );
}

function Section({ n, icon: Icon, title, children, tone }: { n: number; icon: typeof Building2; title: string; children: React.ReactNode; tone: string }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      <h3 className={cn('flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm font-semibold', tone)}>
        <span className="flex size-6 items-center justify-center rounded-full bg-background/80 text-xs font-bold text-foreground shadow-sm">{n}</span>
        <Icon aria-hidden className="size-4" />
        <span className="text-foreground">{title}</span>
      </h3>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

function ReviewStep({
  p,
  fixCompany,
  setFixCompany,
  setFixContact,
  contactValue,
  blockers,
  mayReceiveQuotes,
  setMayReceiveQuotes,
  note,
  setNote,
  mail,
}: {
  mail: RfqMail;
  p: SampbidxCompanyPreview;
  fixCompany: NonNullable<SampbidxCompanyCompletion['company']>;
  setFixCompany: React.Dispatch<React.SetStateAction<NonNullable<SampbidxCompanyCompletion['company']>>>;
  fixContacts: Record<string, ContactFix>;
  setFixContact: (id: string, v: ContactFix) => void;
  contactValue: (c: SampbidxPreviewContact, k: 'email' | 'jobTitle' | 'phone' | 'country' | 'timeZone') => string | null;
  blockers: string[];
  mayReceiveQuotes: boolean;
  setMayReceiveQuotes: (v: boolean) => void;
  note: string;
  setNote: (v: string) => void;
}) {
  const t = useT();
  const c = p.company;
  const show = (v: SampbidxPreviewValue) => (v.value === null || v.value === '' ? null : String(v.value));
  return (
    <div className="space-y-4">
      {blockers.length > 0 ? (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-100">
          <p className="flex items-center gap-1.5 font-semibold">
            <TriangleAlert aria-hidden className="size-4" /> {t('Complete these before sending')}
          </p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="flex items-center gap-1.5 rounded-xl border border-success/40 bg-success/[0.07] px-4 py-2.5 text-sm font-medium text-success">
          <CircleCheck aria-hidden className="size-4" /> {t('Everything SampBidx requires is filled in.')}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t('Details you type here are saved to the SampForce records too, so you type them once.')}</p>
      <DashboardPreview companyId={p.company.id} d={p.dashboard} contacts={p.contacts} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section n={1} icon={Building2} title={t('Company information')} tone="bg-sky-500/10">
          <dl className="space-y-2.5">
            <FieldRow label={t('Company name')} v={show(c.name)} required />
            <FieldRow label={t('Website')} v={show(c.website)}>
              {!c.website.value ? <Input aria-label={t('Website')} className="h-8" placeholder="https://" value={fixCompany.website ?? ''} onChange={(e) => setFixCompany((f) => ({ ...f, website: e.target.value }))} /> : undefined}
            </FieldRow>
            <FieldRow label={t('Industry')} v={show(c.industry)}>
              {!c.industry.value ? <Input aria-label={t('Industry')} className="h-8" value={fixCompany.industry ?? ''} onChange={(e) => setFixCompany((f) => ({ ...f, industry: e.target.value }))} /> : undefined}
            </FieldRow>
            <FieldRow
              label={t('Head office')}
              v={
                c.office.country.value || c.office.city.value ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {c.office.country.value && <CountryFlag code={String(c.office.country.value)} decorative />}
                    {[c.office.city.value, c.office.country.value ? countryName(String(c.office.country.value), t.formatLocale) : null].filter(Boolean).join(', ')}
                  </span>
                ) : null
              }
            >
              {!c.office.country.value ? <CountrySelect aria-label={t('Head office country')} value={fixCompany.country ?? ''} onChange={(v) => setFixCompany((f) => ({ ...f, country: v || undefined }))} /> : undefined}
            </FieldRow>
            {c.leadNumber && <FieldRow label={t('Company number')} v={<span className="font-mono">{c.leadNumber}</span>} />}
            {p.client?.remoteId && (
              <FieldRow
                label={t('In SampBidx')}
                v={
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    <span className="font-mono">{p.client.remoteId}</span>
                    <span className="text-xs text-muted-foreground">{t('updated, not created again')}</span>
                  </span>
                }
              />
            )}
          </dl>
        </Section>

        <Section n={2} icon={UserRound} title={t('Client contact information')} tone="bg-violet-500/10">
          {p.contacts.map((pc, i) => (
            <div key={pc.id} className={cn('space-y-2.5', i > 0 && 'border-t border-border pt-3')}>
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <span className="min-w-0 break-words">{String(pc.name.value ?? '')}</span>
                <RoleBadge role={pc.role} />
                {pc.sharedRfq && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">
                    <Star aria-hidden className="size-3 fill-current" /> {t('Shared the RFQ')}
                  </span>
                )}
                {pc.remoteId && <span className="font-mono text-[11px] text-muted-foreground">{pc.remoteId}</span>}
              </p>
              <dl className="space-y-2">
                <FieldRow label={t('Email')} v={contactValue(pc, 'email')} required done={!!contactValue(pc, 'email')}>
                  {!pc.email.value ? <Input aria-label={t('Email of {name}', { name: String(pc.name.value ?? '') })} type="email" className="h-8" value={contactValue(pc, 'email') ?? ''} onChange={(e) => setFixContact(pc.id, { email: e.target.value })} /> : undefined}
                </FieldRow>
                <FieldRow label={t('Designation')} v={contactValue(pc, 'jobTitle')}>
                  {!pc.jobTitle.value ? <Input aria-label={t('Designation of {name}', { name: String(pc.name.value ?? '') })} className="h-8" value={contactValue(pc, 'jobTitle') ?? ''} onChange={(e) => setFixContact(pc.id, { jobTitle: e.target.value })} /> : undefined}
                </FieldRow>
                <FieldRow label={t('Phone')} v={contactValue(pc, 'phone')}>
                  {!pc.phone.value ? <Input aria-label={t('Phone of {name}', { name: String(pc.name.value ?? '') })} className="h-8" value={contactValue(pc, 'phone') ?? ''} onChange={(e) => setFixContact(pc.id, { phone: e.target.value })} /> : undefined}
                </FieldRow>
                <FieldRow label={t('Country')} v={pc.country.value ? <span className="inline-flex items-center gap-1.5"><CountryFlag code={String(pc.country.value)} decorative />{countryName(String(pc.country.value), t.formatLocale)}</span> : null} required from={pc.country.from} done={!!contactValue(pc, 'country')}>
                  {!pc.country.value ? <CountrySelect aria-label={t('Country of {name}', { name: String(pc.name.value ?? '') })} value={contactValue(pc, 'country') ?? ''} onChange={(v) => setFixContact(pc.id, { country: v || undefined })} /> : undefined}
                </FieldRow>
                <FieldRow label={t('Time zone')} v={pc.timeZone.value ? String(pc.timeZone.value) : null} required from={pc.timeZone.from} done={!!contactValue(pc, 'timeZone')}>
                  {!pc.timeZone.value ? <TimeZoneSelect aria-label={t('Time zone of {name}', { name: String(pc.name.value ?? '') })} value={contactValue(pc, 'timeZone') ?? ''} onChange={(v) => setFixContact(pc.id, { timeZone: v || undefined })} /> : undefined}
                </FieldRow>
                <FieldRow label={t('Marketing consent')} v={pc.marketingConsent ? t('Given') : t('Not recorded')} />
              </dl>
            </div>
          ))}
          <label className="flex items-start gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4" checked={mayReceiveQuotes} onChange={(e) => setMayReceiveQuotes(e.target.checked)} />
            <span>
              {t('May receive quotes SampBidx sends in reply to their request')}
              <span className="block text-xs text-muted-foreground">{t('Untick if this person asked not to be emailed.')}</span>
            </span>
          </label>
        </Section>

        <Section n={3} icon={FileText} title={t('RFQ and bid information')} tone="bg-teal-500/10">
          {!p.rfq ? (
            <p className="text-sm text-muted-foreground">{t('No RFQ: only the client details go to SampBidx.')}</p>
          ) : (
            <>
              <dl className="space-y-2.5">
                <FieldRow label={t('Reference')} v={<span className="font-mono">{p.rfq.number}</span>} />
                <FieldRow label={t('Project name')} v={p.rfq.projectName} required />
                <FieldRow label={t('Service category')} v={p.rfq.serviceCategory ? t(SERVICE_CATEGORY[p.rfq.serviceCategory] ?? 'Quantitative') : null} />
                <FieldRow label={t('Service')} v={p.rfq.service ? p.rfq.service.replace('_', ' ') : null} />
                <FieldRow label={t('Methodology')} v={p.rfq.methodology} required />
                <FieldRow label={t('Received')} v={formatDate(p.rfq.receivedAt)} />
                <FieldRow label={t('Submission deadline')} v={p.rfq.deadlineAt ? formatDate(p.rfq.deadlineAt) : null} required />
                {p.rfq.description && <FieldRow label={t('Project description')} v={<span className="line-clamp-4 whitespace-pre-line">{p.rfq.description}</span>} />}
                <FieldRow label={t('Attachments')} v={p.rfq.files.length ? p.rfq.files.map((f) => f.name).join(', ') : null} />
              </dl>
              {p.rfq.missing.length > 0 && (
                <Link href={`/app/rfqs?open=${p.rfq.id}`} className="inline-flex min-h-6 items-center gap-1 text-sm font-medium text-critical hover:underline">
                  <ExternalLink aria-hidden className="size-3.5" /> {t('Open the RFQ to fill in the missing details')}
                </Link>
              )}
            </>
          )}
        </Section>

        <Section n={4} icon={Receipt} title={t('Pricing and commercial information')} tone="bg-amber-500/10">
          {!p.rfq ? (
            <p className="text-sm text-muted-foreground">{t('No RFQ: no pricing goes to SampBidx.')}</p>
          ) : (
            <dl className="space-y-2.5">
              <FieldRow label={t('Currency')} v={p.rfq.currency} />
              <FieldRow label={t('Total quoted to the client')} v={p.rfq.totalQuotation !== null ? `${p.rfq.currency} ${p.rfq.totalQuotation.toLocaleString(t.formatLocale)}` : null} />
            </dl>
          )}
          <div className="rounded-lg border border-dashed border-border bg-background/60 px-3 py-2">
            <p className="text-xs font-semibold">{t('Set by the bid manager in SampBidx')}</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {(['Taxes', 'Project minimum fee (PMF)', 'Project setup fee (PSF)', 'Discount', 'Prepayment', 'Bidding validity', 'Terms and conditions'] as MessageKey[]).map((x) => (
                <li key={x} className="rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-muted-foreground">
                  {t(x)}
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs text-muted-foreground">{t('SampForce never fills these in: it has no such values from the client.')}</p>
          </div>
        </Section>
      </div>

      {p.rfq && (
        <section aria-labelledby="rfq-rows" className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
          <h3 id="rfq-rows" className="border-b border-border bg-muted/40 px-4 py-2.5 text-sm font-semibold">
            {t('{category} – {service}: one row per country and target group', { category: p.rfq.serviceCategory ? t(SERVICE_CATEGORY[p.rfq.serviceCategory] ?? 'Quantitative') : t('Service'), service: p.rfq.service?.replace('_', ' ') ?? '—' })}
          </h3>
          {p.rfq.lines.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="px-4 py-2 text-start font-medium">{t('Country')}</th>
                    <th scope="col" className="px-2 py-2 text-start font-medium">{t('Target group')}</th>
                    <th scope="col" className="px-2 py-2 text-end font-medium">{t('Quota')}</th>
                    <th scope="col" className="px-2 py-2 text-end font-medium">{t('LOI (min)')}</th>
                    <th scope="col" className="px-2 py-2 text-end font-medium">{t('IR %')}</th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">{t('CPI ({currency})', { currency: p.rfq.currency })}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {p.rfq.lines.map((l, i) => (
                    <tr key={`${l.country}-${i}`}>
                      <td className="px-4 py-2">
                        <span className="inline-flex items-center gap-1.5">
                          {/^[A-Z]{2}$/.test(l.country) && <CountryFlag code={l.country} decorative />}
                          {/^[A-Z]{2}$/.test(l.country) ? countryName(l.country, t.formatLocale) : l.country}
                        </span>
                      </td>
                      <td className="max-w-[16rem] px-2 py-2">
                        <span className="line-clamp-2 break-words">{l.targetGroup ?? '—'}</span>
                      </td>
                      <td className="px-2 py-2 text-end tabular-nums">{l.quota?.toLocaleString(t.formatLocale) ?? '—'}</td>
                      <td className="px-2 py-2 text-end tabular-nums">{l.loi ?? '—'}</td>
                      <td className="px-2 py-2 text-end tabular-nums">{l.ir ?? '—'}</td>
                      <td className="px-4 py-2 text-end tabular-nums">{l.cpi ?? <span className="text-muted-foreground">{t('to quote')}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-4 py-3 text-sm text-muted-foreground">{t('No country rows: SampBidx gets the RFQ’s market and sample size.')}</p>
          )}
        </section>
      )}

      {mail.text.trim() && (
        <section aria-labelledby="rfq-email-review" className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-sm" data-testid="rfq-email-review">
          <h3 id="rfq-email-review" className="flex items-center gap-2 border-b border-border bg-indigo-500/10 px-4 py-2.5 text-sm font-semibold">
            <Mail aria-hidden className="size-4" /> {t('RFQ email and documents')}
          </h3>
          <div className="space-y-3 p-4 text-sm">
            <p className="break-words text-base font-semibold">{mail.subject || '—'}</p>
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 text-sm">{mail.text}</p>
            {mail.files.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5">
                {mail.files.map((f) => (
                  <li key={f.id} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs">
                    <Paperclip aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 text-muted-foreground">({formatBytes(f.sizeBytes)})</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">{t('No documents added.')}</p>
            )}
            <p className="text-xs text-muted-foreground">{t('Goes to SampBidx after the client, addressed to the primary people with the CC people copied, and is logged in Interactions.')}</p>
          </div>
        </section>
      )}

      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t('Note for the bid team (optional)')}</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} className="w-full rounded-md border border-input bg-surface px-3 py-2 text-sm" />
      </label>
    </div>
  );
}

function ResultStep({ result, onRetried }: { result: SampbidxCompanySendResult; onRetried: (r: SampbidxTransferRow) => void }) {
  const t = useT();
  return (
    <div className="space-y-3" aria-live="polite">
      <ResultCard x={result.client} label={t('Client')} onRetried={onRetried} />
      {result.rfq ? (
        <ResultCard x={result.rfq} label={t('RFQ')} onRetried={onRetried} />
      ) : result.client.delivery !== 'SENT' && result.client.rfq ? (
        <p className="rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">{t('The RFQ waits until SampBidx has the client. Send again once the client is through.')}</p>
      ) : null}
      {result.email && <ResultCard x={result.email} label={t('RFQ email')} onRetried={onRetried} />}
      <p className="text-xs text-muted-foreground">{t('Sending to SampBidx does not mark the RFQ as won or accepted. Its status stays as it is.')}</p>
    </div>
  );
}

function ResultCard({ x, label, onRetried }: { x: SampbidxTransferRow; label: string; onRetried: (r: SampbidxTransferRow) => void }) {
  const t = useT();
  const retry = useRetrySampbidx();
  const ok = x.delivery === 'SENT';
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 duration-500 animate-in fade-in slide-in-from-bottom-2', ok ? 'border-success/40 bg-success/[0.07]' : 'border-critical/40 bg-critical/[0.06]')} data-result={x.kind}>
      <span aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm', ok ? 'bg-success duration-500 animate-in zoom-in-50' : 'bg-critical')}>
        {ok ? <Check className="size-5" /> : <TriangleAlert className="size-5" />}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-semibold">
          {label}: {ok ? (x.kind === 'CLIENT' ? t('SampBidx created or updated the client') : t('SampBidx accepted the RFQ')) : t('SampBidx did not accept it')}
        </p>
        <p className="break-words text-sm text-muted-foreground">{x.title}</p>
        {ok && x.remoteId && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span>{t('SampBidx reference')}</span>
            <span className="rounded-md bg-background px-1.5 py-0.5 font-mono text-xs font-semibold">{x.remoteId}</span>
            {x.remoteUrl && (
              <a href={x.remoteUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center gap-1 text-primary hover:underline">
                {t('Open in SampBidx')} <ExternalLink aria-hidden className="size-3.5" />
              </a>
            )}
          </p>
        )}
        {!ok && x.lastError && <p className="break-words text-sm text-critical">{x.lastError}</p>}
        {!ok && (
          <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(x.id, { onSuccess: onRetried })}>
            <RotateCw aria-hidden className={cn(retry.isPending && 'animate-spin')} /> {retry.isPending ? t('Trying again…') : t('Try again')}
          </Button>
        )}
        {retry.error && <p role="alert" className="text-sm text-critical">{retry.error.message}</p>}
      </div>
    </div>
  );
}

function TransferLine({ x }: { x: SampbidxTransferRow }) {
  const ok = x.delivery === 'SENT';
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
      <span className="flex min-w-0 items-center gap-2">
        {ok ? <CircleCheck aria-hidden className="size-4 shrink-0 text-success" /> : <TriangleAlert aria-hidden className="size-4 shrink-0 text-critical" />}
        <span className="min-w-0 truncate" title={x.title}>{x.title}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {x.remoteId && <span className="font-mono">{x.remoteId}</span>}
        <span>{formatDate(x.sentAt ?? x.createdAt)}</span>
        {x.sentBy && <span className="hidden sm:inline">· {x.sentBy}</span>}
      </span>
    </li>
  );
}

/** The "Send to SampBidx" button on the company profile; hidden when the plan has no SampBidx or the person cannot edit. */
export function SendCompanyButton({ company }: { company: { id: string; name: string } }) {
  const t = useT();
  const enabled = useSampbidxEnabled();
  const canSend = useCan('companies:write');
  const [open, setOpen] = React.useState(false);
  if (!enabled || !canSend) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Send className="size-4" aria-hidden /> {t('Send to SampBidx')}
      </Button>
      <SendCompanyToSampbidx company={company} open={open} onOpenChange={setOpen} />
    </>
  );
}
