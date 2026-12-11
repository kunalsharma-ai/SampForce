'use client';

import { Button, Card, CardContent, cn, Input } from '@dealflow/ui';
import type { MasterListResponse, EmailCampaignAudienceQuery, EmailCampaignDefaults, EmailCampaignDetail, EmailCampaignInput, EmailCampaignPlanInput, EmailCampaignSender, Page, Plan } from '@dealflow/types';
import { useQueries, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ArrowRight, Building2, Check, CheckCircle2, Clock, Layers, Mail, Rocket, Save, Search, Send, Users, X, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { MultiCombobox } from '@/components/forms/combobox';
import { useMasterValues } from '@/lib/master-data';
import { useCampaignActions, useCampaignAudience, useCampaignSenders, useCampaignSettings, usePlanPreview } from '@/lib/email-campaigns';
import { useT } from '@/lib/i18n';
import { useDuration, useSkipLabel, useWhen } from './parts';

const GAPS = [2, 3, 5, 10, 15, 20, 30];
const BATCH_GAPS = [0, 5, 10, 15, 30, 60, 120];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const STEPS = ['Details', 'Audience', 'Message', 'Batches & schedule', 'Review & launch'] as const;

/** "2026-12-10T09:30" in the browser's zone, for <input type="datetime-local">. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function nextStart(): string {
  const d = new Date(Date.now() + 10 * 60_000);
  d.setSeconds(0, 0);
  return localInput(d);
}

interface Draft {
  name: string;
  objective: string;
  category: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH';
  companyIds: { id: string; name: string }[];
  /** People handed over from another screen (MarketSphere), with its label. */
  handoff: { label: string; contactIds: string[] } | null;
  filters: Pick<EmailCampaignAudienceQuery, 'industries' | 'departments' | 'designations' | 'countries'>;
  removed: Set<string>;
  allowRepeat: boolean;
  senderId: string;
  replyTo: string;
  subject: string;
  body: string;
  plan: Omit<EmailCampaignPlanInput, 'startAt'> & { startLocal: string };
}

function initialDraft(d: EmailCampaignDefaults | undefined): Draft {
  return {
    name: '',
    objective: '',
    category: '',
    priority: 'NORMAL',
    companyIds: [],
    handoff: readHandoff(),
    filters: {},
    removed: new Set(),
    allowRepeat: d?.safety.allowRepeat ?? false,
    senderId: d?.emailAccountId ?? '',
    replyTo: d?.replyTo ?? '',
    subject: '',
    body: 'Hi {{first_name}},\n\n\n\nBest regards,\n{{sender_name}}',
    plan: {
      mode: d?.mode ?? 'size',
      batchSize: d?.batchSize ?? 20,
      batchCount: d?.batchCount ?? 5,
      sizes: [],
      emailIntervalMin: d?.emailIntervalMin ?? 5,
      batchIntervalMin: d?.batchIntervalMin ?? 10,
      timezone: d?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      window: d ? d.window : { start: '09:30', end: '18:30' },
      days: d?.days ?? [1, 2, 3, 4, 5],
      skipDates: d?.holidays ?? [],
      dailyLimit: d?.dailyLimit ?? 200,
      hourlyLimit: d?.hourlyLimit ?? 30,
      endDate: null,
      startLocal: nextStart(),
    },
  };
}

/**
 * Another screen (MarketSphere) hands chosen people over in sessionStorage and opens
 * /app/campaigns?view=create&audience=marketsphere. Read once and removed; eligibility is still checked here.
 */
export const AUDIENCE_HANDOFF_KEY = 'sampforce.campaignAudience';
function readHandoff(): Draft['handoff'] {
  if (typeof window === 'undefined' || !new URLSearchParams(window.location.search).get('audience')) return null;
  try {
    const raw = window.sessionStorage.getItem(AUDIENCE_HANDOFF_KEY);
    window.sessionStorage.removeItem(AUDIENCE_HANDOFF_KEY);
    const v = raw ? (JSON.parse(raw) as { contactIds?: unknown; label?: unknown }) : null;
    const ids = Array.isArray(v?.contactIds) ? v.contactIds.filter((x): x is string => typeof x === 'string').slice(0, 5000) : [];
    return ids.length ? { label: typeof v?.label === 'string' ? v.label.slice(0, 120) : '', contactIds: ids } : null;
  } catch {
    return null;
  }
}

function planOf(d: Draft): EmailCampaignPlanInput {
  const { startLocal, ...rest } = d.plan;
  return { ...rest, sizes: rest.mode === 'manual' ? rest.sizes : undefined, startAt: new Date(startLocal).toISOString() };
}

/** The guided way to build a campaign: details, people, message, batches and schedule, then a full preview before launch. */
export function CampaignWizard() {
  const t = useT();
  const settings = useCampaignSettings().query;
  // Campaign Settings fill in the starting values, so the form waits for them (typing first would be overwritten).
  if (!settings.data) return <Card className="p-6 text-sm text-muted-foreground">{settings.isError ? t('This campaign could not be loaded.') : t('Loading…')}</Card>;
  return <WizardForm defaults={settings.data} />;
}

function WizardForm({ defaults }: { defaults: EmailCampaignDefaults }) {
  const t = useT();
  const router = useRouter();
  const senders = useCampaignSenders();
  const actions = useCampaignActions();
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(() => initialDraft(defaults));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<EmailCampaignDetail | null>(null);
  const [testTo, setTestTo] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    if (!d.senderId && senders.data?.length) setD((x) => ({ ...x, senderId: senders.data!.find((s) => s.ready)?.id ?? senders.data![0]!.id }));
  }, [senders.data, d.senderId]);

  const audienceQuery: EmailCampaignAudienceQuery = { companyIds: d.companyIds.map((c) => c.id), ...(d.handoff ? { contactIds: d.handoff.contactIds } : {}), ...d.filters, allowRepeat: d.allowRepeat, ...(saved ? { campaignId: saved.id } : {}) };
  // Industry → Department → Designation from Master Data can target people on their own, without companies (ADR 0151).
  const byRole = !!(d.filters.industries?.length || d.filters.departments?.length || d.filters.designations?.length);
  const audience = useCampaignAudience(audienceQuery, d.companyIds.length > 0 || !!d.handoff || byRole);
  const chosen = (audience.data?.rows ?? []).filter((r) => !d.removed.has(r.contactId));
  const eligible = chosen.filter((r) => !r.skipReason);
  const sender = senders.data?.find((s) => s.id === d.senderId) ?? null;
  const preview = usePlanPreview(step >= 3 ? planOf(d) : null, eligible.length, sender?.provider ?? null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const setPlan = (patch: Partial<Draft['plan']>) => setD((x) => ({ ...x, plan: { ...x.plan, ...patch } }));

  const input = (): EmailCampaignInput => ({
    name: d.name.trim(),
    objective: d.objective.trim() || null,
    category: d.category.trim() || null,
    priority: d.priority,
    method: sender?.kind ?? 'SMTP',
    emailAccountId: sender?.id ?? null,
    replyTo: d.replyTo.trim() || null,
    subject: d.subject,
    body: d.body,
    contactIds: chosen.map((r) => r.contactId),
    plan: planOf(d),
    safety: { allowRepeat: d.allowRepeat },
  });

  const canNext = [d.name.trim().length > 0, eligible.length > 0, !!sender && d.subject.trim().length > 0 && d.body.trim().length > 0, !!preview.data && !preview.data.issues.some((i) => i.level === 'error'), true][step];

  async function save(): Promise<EmailCampaignDetail | null> {
    setError(null);
    try {
      const out = saved ? await actions.update.mutateAsync({ id: saved.id, input: input() }) : await actions.create.mutateAsync(input());
      setSaved(out);
      return out;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      return null;
    }
  }

  async function launch() {
    const c = await save();
    if (!c) return;
    try {
      await actions.launch.mutateAsync(c.id);
      router.push(`/app/campaigns/${c.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }

  async function sendTest() {
    setTestResult(null);
    const c = await save();
    if (!c) return;
    try {
      await actions.test.mutateAsync({ id: c.id, to: testTo.trim() });
      setTestResult(t('Test email sent to {to}.', { to: testTo.trim() }));
    } catch (e) {
      setTestResult(e instanceof ApiError ? e.message : String(e));
    }
  }

  return (
    <div className="space-y-5" data-testid="campaign-wizard">
      <ol className="grid grid-cols-5 gap-2" aria-label={t('Steps')}>
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => i < step && setStep(i)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors',
                i === step ? 'border-primary bg-primary/10 text-primary' : i < step ? 'border-success/40 bg-success/5 text-success' : 'border-border text-muted-foreground',
              )}
              aria-current={i === step ? 'step' : undefined}
              disabled={i > step}
            >
              <span className={cn('grid size-5 shrink-0 place-items-center rounded-full text-[10px]', i < step ? 'bg-success text-white' : i === step ? 'bg-primary text-primary-foreground' : 'bg-muted')}>{i < step ? <Check className="size-3" /> : i + 1}</span>
              <span className="hidden truncate sm:inline">{t.maybe(s)}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && <DetailsStep d={d} set={set} />}
      {step === 1 && <AudienceStep d={d} set={set} audience={audience.data} loading={audience.isFetching} />}
      {step === 2 && <MessageStep d={d} set={set} senders={senders.data ?? []} />}
      {step === 3 && <ScheduleStep d={d} setPlan={setPlan} plan={preview.data ?? null} count={eligible.length} sender={sender} minGap={defaults.minIntervalMin} />}
      {step === 4 && (
        <ReviewStep d={d} plan={preview.data ?? null} count={eligible.length} excluded={chosen.length - eligible.length} sender={sender} testTo={testTo} setTestTo={setTestTo} sendTest={sendTest} testResult={testResult} testing={actions.test.isPending} />
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-critical/40 bg-critical/5 p-3 text-sm text-critical">
          <XCircle className="mt-0.5 size-4 shrink-0" /> {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button variant="outline" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
          <ArrowLeft className="size-4" /> {t('Back')}
        </Button>
        <div className="flex flex-wrap gap-2">
          {step >= 2 && (
            <Button variant="outline" onClick={() => void save().then((c) => c && router.push(`/app/campaigns/${c.id}`))} disabled={actions.create.isPending || actions.update.isPending || !canNext}>
              <Save className="size-4" /> {t('Save as draft')}
            </Button>
          )}
          {step < 4 ? (
            <Button onClick={() => setStep((s) => s + 1)} disabled={!canNext} data-testid="wizard-next">
              {t('Next')} <ArrowRight className="size-4" />
            </Button>
          ) : (
            <Button onClick={() => void launch()} disabled={actions.launch.isPending || actions.create.isPending} data-testid="wizard-launch">
              <Rocket className="size-4" /> {t('Launch campaign')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, children, hint, htmlFor }: { label: string; children: React.ReactNode; hint?: string; htmlFor?: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function DetailsStep({ d, set }: { d: Draft; set: (p: Partial<Draft>) => void }) {
  const t = useT();
  return (
    <Card>
      <CardContent className="grid gap-4 p-5 md:grid-cols-2">
        <Field label={t('Campaign name')} htmlFor="cw-name">
          <Input id="cw-name" value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder={t('December introduction to research leads')} maxLength={160} />
        </Field>
        <Field label={t('Objective')} htmlFor="cw-objective">
          <Input id="cw-objective" value={d.objective} onChange={(e) => set({ objective: e.target.value })} placeholder={t('Book 10 discovery calls')} maxLength={300} />
        </Field>
        <Field label={t('Category')} htmlFor="cw-category">
          <Input id="cw-category" value={d.category} onChange={(e) => set({ category: e.target.value })} placeholder={t('First outreach')} maxLength={80} />
        </Field>
        <Field label={t('Priority')} htmlFor="cw-priority">
          <select id="cw-priority" className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm" value={d.priority} onChange={(e) => set({ priority: e.target.value as Draft['priority'] })}>
            <option value="LOW">{t('Low')}</option>
            <option value="NORMAL">{t('Normal')}</option>
            <option value="HIGH">{t('High')}</option>
          </select>
        </Field>
      </CardContent>
    </Card>
  );
}

function AudienceStep({ d, set, audience, loading }: { d: Draft; set: (p: Partial<Draft>) => void; audience: ReturnType<typeof useCampaignAudience>['data']; loading: boolean }) {
  const t = useT();
  const skipLabel = useSkipLabel();
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(id);
  }, [typed]);
  const companies = useQuery({
    queryKey: ['email-campaigns', 'company-search', q],
    queryFn: () => api<Page<{ id: string; name: string; industry?: string | null; contactCount?: number }>>(`/companies?pageSize=8&q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
  });
  const rows = audience?.rows ?? [];
  const toggle = (id: string) => {
    const removed = new Set(d.removed);
    if (removed.has(id)) removed.delete(id);
    else removed.add(id);
    set({ removed });
  };
  const facet = (key: 'departments' | 'designations' | 'countries', label: string) => {
    const values = audience?.facets[key] ?? [];
    if (!values.length) return null;
    const on = new Set(d.filters[key] ?? []);
    return (
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>
        <div className="flex flex-wrap gap-1.5">
          {values.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={on.has(v)}
              onClick={() => {
                const next = new Set(on);
                if (next.has(v)) next.delete(v);
                else next.add(v);
                set({ filters: { ...d.filters, [key]: next.size ? [...next] : undefined } });
              }}
              className={cn('rounded-full border px-2.5 py-0.5 text-xs', on.has(v) ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted')}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
    );
  };
  const included = rows.filter((r) => !d.removed.has(r.contactId));
  const eligible = included.filter((r) => !r.skipReason).length;

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
      <Card>
        <CardContent className="space-y-4 p-4">
          <Field label={t('Add companies')} htmlFor="cw-company">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input id="cw-company" className="pl-8" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('Search companies')} />
            </div>
          </Field>
          {q && (
            <ul className="divide-y divide-border rounded-md border border-border" aria-label={t('Companies found')}>
              {(companies.data?.items ?? []).map((c) => {
                const added = d.companyIds.some((x) => x.id === c.id);
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      disabled={added}
                      onClick={() => set({ companyIds: [...d.companyIds, { id: c.id, name: c.name }] })}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                    >
                      <Building2 className="size-4 text-muted-foreground" />
                      <span className="flex-1 truncate">{c.name}</span>
                      {added ? <Check className="size-4 text-success" /> : <span className="text-xs text-primary">{t('Add')}</span>}
                    </button>
                  </li>
                );
              })}
              {companies.data && !companies.data.items.length && <li className="px-3 py-2 text-sm text-muted-foreground">{t('No companies match.')}</li>}
            </ul>
          )}
          {d.handoff && (
            <span className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-xs text-accent" data-testid="audience-handoff">
              {t('From MarketSphere: {label} ({count})', { label: d.handoff.label, count: d.handoff.contactIds.length })}
              <button type="button" aria-label={t('Remove {name}', { name: d.handoff.label })} onClick={() => set({ handoff: null })}>
                <X className="size-3" />
              </button>
            </span>
          )}
          {d.companyIds.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label={t('Chosen companies')}>
              {d.companyIds.map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs text-primary">
                  {c.name}
                  <button type="button" aria-label={t('Remove {name}', { name: c.name })} onClick={() => set({ companyIds: d.companyIds.filter((x) => x.id !== c.id) })}>
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <RoleTargeting d={d} set={set} />
          {facet('departments', t('Department'))}
          {facet('designations', t('Designation'))}
          {facet('countries', t('Location'))}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={d.allowRepeat} onChange={(e) => set({ allowRepeat: e.target.checked })} />
            <span>
              {t('Include people already in another campaign')}
              <span className="block text-xs text-muted-foreground">{t('Off by default, so nobody gets two campaigns.')}</span>
            </span>
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
            <Users className="size-5 text-primary" />
            <div className="flex-1">
              <div className="font-medium" data-testid="audience-eligible">
                {t('{count} people will get this email', { count: eligible })}
              </div>
              <div className="text-xs text-muted-foreground">{t('{count} left out (shown with why)', { count: included.length - eligible })}</div>
            </div>
            {loading && <span className="text-xs text-muted-foreground">{t('Loading…')}</span>}
          </div>
          {!d.companyIds.length && !d.handoff ? (
            <p className="p-8 text-center text-sm text-muted-foreground">{t('Add one or more companies to see their people.')}</p>
          ) : (
            <div className="max-h-[460px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="w-10 p-2" />
                    <th className="p-2">{t('Name')}</th>
                    <th className="p-2">{t('Email')}</th>
                    <th className="p-2">{t('Designation')}</th>
                    <th className="p-2">{t('Company')}</th>
                    <th className="p-2">{t('Status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const off = d.removed.has(r.contactId);
                    return (
                      <tr key={r.contactId} className={cn('border-t border-border', (off || r.skipReason) && 'text-muted-foreground')} data-testid="audience-row">
                        <td className="p-2">
                          <input type="checkbox" aria-label={t('Include {name}', { name: r.name })} checked={!off && !r.skipReason} disabled={!!r.skipReason} onChange={() => toggle(r.contactId)} />
                        </td>
                        <td className="p-2 font-medium">{r.name}</td>
                        <td className="p-2">{r.email ?? '—'}</td>
                        <td className="p-2">{r.designation ?? '—'}</td>
                        <td className="p-2">{r.company?.name ?? '—'}</td>
                        <td className="p-2">
                          {r.skipReason ? (
                            <span className="inline-flex items-center gap-1 text-xs text-warning" data-testid="audience-skip">
                              <AlertTriangle className="size-3" /> {skipLabel(r.skipReason)}
                            </span>
                          ) : r.firstEmailSent ? (
                            <span className="text-xs">{t('First email already sent')}</span>
                          ) : (
                            <span className="text-xs text-success">{t('Fresh')}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const MERGE = ['{{first_name}}', '{{last_name}}', '{{company}}', '{{job_title}}', '{{sender_name}}'];

function MessageStep({ d, set, senders }: { d: Draft; set: (p: Partial<Draft>) => void; senders: EmailCampaignSender[] }) {
  const t = useT();
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <Card>
        <CardContent className="space-y-4 p-5">
          <Field label={t('Send from')} htmlFor="cw-sender" hint={t('SMTP accounts from Communication Settings, or your own Outlook for one-click sending.')}>
            <select id="cw-sender" className="h-9 w-full rounded-md border border-input bg-surface px-2 text-sm" value={d.senderId} onChange={(e) => set({ senderId: e.target.value })}>
              {senders.map((s) => (
                <option key={s.id} value={s.id} disabled={!s.ready}>
                  {s.kind === 'SMTP' ? `SMTP · ${s.label} <${s.address}>` : `${s.label} <${s.address}>`}
                  {!s.ready ? ` (${s.problem ?? t('not ready')})` : ''}
                </option>
              ))}
            </select>
          </Field>
          {!senders.length && (
            <p className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
              {t('No sending account yet.')}{' '}
              <Link className="text-primary underline" href="/app/communication-settings">
                {t('Add an SMTP account')}
              </Link>{' '}
              {t('or')}{' '}
              <Link className="text-primary underline" href="/app/integrations">
                {t('connect Outlook')}
              </Link>
              .
            </p>
          )}
          <Field label={t('Reply-to (optional)')} htmlFor="cw-replyto">
            <Input id="cw-replyto" type="email" value={d.replyTo} onChange={(e) => set({ replyTo: e.target.value })} placeholder="sales@company.com" />
          </Field>
          <Field label={t('Subject')} htmlFor="cw-subject">
            <Input id="cw-subject" value={d.subject} onChange={(e) => set({ subject: e.target.value })} placeholder={t('Quick introduction, {{first_name}}')} maxLength={500} />
          </Field>
          <Field label={t('Message')} htmlFor="cw-body">
            <textarea id="cw-body" className="min-h-[240px] w-full rounded-md border border-input bg-surface p-3 font-mono text-sm" value={d.body} onChange={(e) => set({ body: e.target.value })} />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 p-4 text-sm">
          <div className="font-medium">{t('Merge fields')}</div>
          <p className="text-xs text-muted-foreground">{t('Filled in for each person. Write {{field|fallback}} to use a fallback when a record has no value; otherwise launch stops and names who is missing it.')}</p>
          <div className="flex flex-wrap gap-1.5">
            {MERGE.map((m) => (
              <button key={m} type="button" className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs hover:bg-primary/10" onClick={() => set({ body: `${d.body}${m}` })}>
                {m}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('An unsubscribe link is added to every email sent by SMTP.')}</p>
        </CardContent>
      </Card>
    </div>
  );
}

function ScheduleStep({ d, setPlan, plan, count, sender, minGap }: { d: Draft; setPlan: (p: Partial<Draft['plan']>) => void; plan: Plan | null; count: number; sender: EmailCampaignSender | null; minGap: number }) {
  const t = useT();
  const p = d.plan;
  const [sizesText, setSizesText] = useState((p.sizes ?? []).join(', '));
  const customGap = !GAPS.includes(p.emailIntervalMin);
  const customBatchGap = !BATCH_GAPS.includes(p.batchIntervalMin);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
      <Card>
        <CardContent className="space-y-5 p-5">
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 font-medium">
              <Layers className="size-4 text-primary" /> {t('Batches')}
            </h3>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('How to split')}>
              {(
                [
                  ['size', t('By batch size')],
                  ['count', t('By number of batches')],
                  ['manual', t('By hand')],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" role="radio" aria-checked={p.mode === k} onClick={() => setPlan({ mode: k })} className={cn('rounded-lg border px-3 py-1.5 text-sm', p.mode === k ? 'border-primary bg-primary/10 text-primary' : 'border-border')}>
                  {label}
                </button>
              ))}
            </div>
            {p.mode === 'size' && (
              <Field label={t('People per batch')} htmlFor="cw-size">
                <Input id="cw-size" type="number" min={1} max={5000} value={p.batchSize ?? ''} onChange={(e) => setPlan({ batchSize: Number(e.target.value) || 1 })} className="w-32" />
              </Field>
            )}
            {p.mode === 'count' && (
              <Field label={t('Number of batches')} htmlFor="cw-count">
                <Input id="cw-count" type="number" min={1} max={5000} value={p.batchCount ?? ''} onChange={(e) => setPlan({ batchCount: Number(e.target.value) || 1 })} className="w-32" />
              </Field>
            )}
            {p.mode === 'manual' && (
              <Field label={t('Batch sizes, in order')} htmlFor="cw-sizes" hint={t('For example 25, 25, 25, 25. They must add up to {count}.', { count })}>
                <Input
                  id="cw-sizes"
                  value={sizesText}
                  onChange={(e) => {
                    setSizesText(e.target.value);
                    setPlan({ sizes: e.target.value.split(/[\s,x×]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0) });
                  }}
                  placeholder="20, 20, 20, 20, 20"
                />
              </Field>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="flex items-center gap-2 font-medium">
              <Clock className="size-4 text-primary" /> {t('Gaps')}
            </h3>
            <div className="text-sm">{t('Between two emails')}</div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('Between two emails')}>
              {GAPS.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={p.emailIntervalMin === g} disabled={g < minGap} onClick={() => setPlan({ emailIntervalMin: g })} className={cn('rounded-full border px-3 py-1 text-sm disabled:opacity-40', p.emailIntervalMin === g ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>
                  {t('{n} min', { n: g })}
                </button>
              ))}
              <Input aria-label={t('Custom minutes between emails')} type="number" min={minGap} step={0.5} className={cn('h-8 w-24', customGap && 'border-primary')} value={p.emailIntervalMin} onChange={(e) => setPlan({ emailIntervalMin: Number(e.target.value) || minGap })} />
            </div>
            <div className="pt-2 text-sm">{t('Between two batches')}</div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('Between two batches')}>
              {BATCH_GAPS.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={p.batchIntervalMin === g} onClick={() => setPlan({ batchIntervalMin: g })} className={cn('rounded-full border px-3 py-1 text-sm', p.batchIntervalMin === g ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>
                  {g === 0 ? t('No extra gap') : t('{n} min', { n: g })}
                </button>
              ))}
              <Input aria-label={t('Custom minutes between batches')} type="number" min={0} className={cn('h-8 w-24', customBatchGap && 'border-primary')} value={p.batchIntervalMin} onChange={(e) => setPlan({ batchIntervalMin: Math.max(0, Number(e.target.value) || 0) })} />
            </div>
            <p className="text-xs text-muted-foreground">{t('The next batch starts this long after the last email of the batch before.')}</p>
          </section>

          <section className="grid gap-3 md:grid-cols-2">
            <Field label={t('Start')} htmlFor="cw-start">
              <Input id="cw-start" type="datetime-local" value={p.startLocal} onChange={(e) => setPlan({ startLocal: e.target.value })} />
            </Field>
            <Field label={t('Time zone')} htmlFor="cw-tz">
              <Input id="cw-tz" value={p.timezone} onChange={(e) => setPlan({ timezone: e.target.value })} />
            </Field>
            <div className="md:col-span-2">
            <Field label={t('Sending hours')} htmlFor="cw-from">
              <div className="flex flex-wrap items-center gap-2">
                <Input id="cw-from" type="time" className="w-32" value={p.window?.start ?? ''} disabled={!p.window} onChange={(e) => setPlan({ window: { start: e.target.value, end: p.window?.end ?? '18:30' } })} />
                <span>–</span>
                <Input aria-label={t('Until')} type="time" className="w-32" value={p.window?.end ?? ''} disabled={!p.window} onChange={(e) => setPlan({ window: { start: p.window?.start ?? '09:30', end: e.target.value } })} />
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={!p.window} onChange={(e) => setPlan({ window: e.target.checked ? null : { start: '09:30', end: '18:30' } })} />
                  {t('Any time')}
                </label>
              </div>
            </Field>
            </div>
            <Field label={t('End date (optional)')} htmlFor="cw-end">
              <Input id="cw-end" type="date" value={p.endDate ?? ''} onChange={(e) => setPlan({ endDate: e.target.value || null })} />
            </Field>
            <div className="md:col-span-2">
              <div className="mb-1 text-sm font-medium">{t('Sending days')}</div>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((day, i) => {
                  const on = p.days.includes(i);
                  return (
                    <button key={day} type="button" aria-pressed={on} onClick={() => setPlan({ days: on ? p.days.filter((x) => x !== i) : [...p.days, i].sort() })} className={cn('w-12 rounded-md border py-1 text-sm', on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>
                      {t.maybe(day)}
                    </button>
                  );
                })}
              </div>
            </div>
            <Field label={t('Daily limit')} htmlFor="cw-daily" hint={sender ? t('{name} allows {n} a day.', { name: sender.limits.name, n: sender.limits.perDay }) : undefined}>
              <Input id="cw-daily" type="number" min={1} value={p.dailyLimit} onChange={(e) => setPlan({ dailyLimit: Number(e.target.value) || 1 })} />
            </Field>
            <Field label={t('Hourly limit')} htmlFor="cw-hourly" hint={sender ? t('{name} allows {n} an hour.', { name: sender.limits.name, n: sender.limits.perHour }) : undefined}>
              <Input id="cw-hourly" type="number" min={1} value={p.hourlyLimit} onChange={(e) => setPlan({ hourlyLimit: Number(e.target.value) || 1 })} />
            </Field>
          </section>
        </CardContent>
      </Card>
      <PlanPreview plan={plan} count={count} />
    </div>
  );
}

/** The live plan: batch cards, first and last times, and every problem that would block launch. */
export function PlanPreview({ plan, count }: { plan: Plan | null; count: number }) {
  const t = useT();
  const when = useWhen();
  const dur = useDuration();
  if (!plan) return <Card className="p-6 text-sm text-muted-foreground">{t('The preview appears here.')}</Card>;
  const errors = plan.issues.filter((i) => i.level === 'error');
  const warnings = plan.issues.filter((i) => i.level === 'warning');
  const span = plan.firstAt && plan.completesAt ? Date.parse(plan.completesAt) - Date.parse(plan.firstAt) : 0;
  return (
    <Card className="overflow-hidden" data-testid="plan-preview">
      <div className="bg-gradient-to-br from-primary/15 via-primary/5 to-transparent p-4">
        <div className="text-xs font-medium uppercase tracking-wide text-primary">{t('Preview')}</div>
        <div className="mt-1 text-lg font-semibold" data-testid="plan-summary">
          {t('{count} emails in {batches} batches', { count, batches: plan.batches.length })}
        </div>
        <div className="mt-1 grid grid-cols-2 gap-2 text-xs">
          <div>
            <div className="text-muted-foreground">{t('First email')}</div>
            <div className="font-medium">{when.full(plan.firstAt)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">{t('Last email')}</div>
            <div className="font-medium">{when.full(plan.completesAt)}</div>
          </div>
        </div>
        {span > 0 && <div className="mt-1 text-xs text-muted-foreground">{t('Takes about {time}', { time: dur(span) })}</div>}
      </div>
      <CardContent className="space-y-3 p-4">
        {errors.map((i) => (
          <div key={i.code} role="alert" className="flex gap-2 rounded-md border border-critical/40 bg-critical/5 p-2 text-sm text-critical" data-testid="plan-error">
            <XCircle className="mt-0.5 size-4 shrink-0" /> {t.maybe(i.message)}
          </div>
        ))}
        {warnings.map((i) => (
          <div key={i.code} className="flex gap-2 rounded-md border border-warning/40 bg-warning/5 p-2 text-sm" data-testid="plan-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" /> {t.maybe(i.message)}
          </div>
        ))}
        {!errors.length && (
          <div className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="size-4" /> {t('Ready to launch')}
          </div>
        )}
        <ol className="max-h-[420px] space-y-2 overflow-auto pr-1" aria-label={t('Batches')}>
          {plan.batches.map((b) => (
            <li key={b.no} className="flex items-center gap-3 rounded-lg border border-border p-2.5" data-testid="plan-batch">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{b.no}</span>
              <div className="min-w-0 flex-1 text-xs">
                <div className="font-medium">{t('{count} emails', { count: b.size })}</div>
                <div className="truncate text-muted-foreground">
                  {when.short(b.firstAt)} → {when.short(b.lastAt)}
                </div>
              </div>
              <Mail className="size-4 text-muted-foreground" />
            </li>
          ))}
        </ol>
        {plan.perDay.length > 1 && (
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">{t('Emails per day')}</div>
            <div className="flex items-end gap-1" role="img" aria-label={plan.perDay.map((x) => `${x.date}: ${x.count}`).join(', ')}>
              {plan.perDay.slice(0, 31).map((x) => (
                <div key={x.date} className="flex-1 rounded-t bg-primary/60" style={{ height: `${8 + (x.count / Math.max(...plan.perDay.map((y) => y.count))) * 48}px` }} title={`${x.date}: ${x.count}`} />
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ReviewStep({
  d,
  plan,
  count,
  excluded,
  sender,
  testTo,
  setTestTo,
  sendTest,
  testResult,
  testing,
}: {
  d: Draft;
  plan: Plan | null;
  count: number;
  excluded: number;
  sender: EmailCampaignSender | null;
  testTo: string;
  setTestTo: (v: string) => void;
  sendTest: () => Promise<void>;
  testResult: string | null;
  testing: boolean;
}) {
  const t = useT();
  const rows = useMemo(
    () => [
      [t('Campaign'), d.name],
      [t('People'), t('{count} will get it, {excluded} left out', { count, excluded })],
      [t('Send from'), sender ? `${sender.kind === 'SMTP' ? 'SMTP' : 'Outlook'} · ${sender.address}` : '—'],
      [t('Subject'), d.subject],
      [t('Batches'), d.plan.mode === 'manual' ? (d.plan.sizes ?? []).join(' + ') : d.plan.mode === 'size' ? t('{n} per batch', { n: d.plan.batchSize ?? 0 }) : t('{n} batches', { n: d.plan.batchCount ?? 0 })],
      [t('Gaps'), t('{email} min between emails, {batch} min between batches', { email: d.plan.emailIntervalMin, batch: d.plan.batchIntervalMin })],
      [t('Sending hours'), d.plan.window ? `${d.plan.window.start}–${d.plan.window.end} (${d.plan.timezone})` : t('Any time')],
      [t('Limits'), t('{day} a day, {hour} an hour', { day: d.plan.dailyLimit, hour: d.plan.hourlyLimit })],
    ],
    [d, count, excluded, sender, t],
  );
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
      <div className="space-y-4">
        <Card>
          <CardContent className="p-0">
            <dl className="divide-y divide-border text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[160px_1fr] gap-2 px-4 py-2.5">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-2 p-4">
            <div className="flex items-center gap-2 font-medium">
              <Send className="size-4 text-primary" /> {t('Send a test to yourself first')}
            </div>
            <p className="text-xs text-muted-foreground">{t('Uses the first person’s details for the merge fields and the same sending account.')}</p>
            <div className="flex gap-2">
              <Input type="email" aria-label={t('Test address')} placeholder="you@company.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
              <Button variant="outline" onClick={() => void sendTest()} disabled={!testTo.includes('@') || testing}>
                {t('Send test')}
              </Button>
            </div>
            {testResult && <p className="text-sm" role="status">{testResult}</p>}
          </CardContent>
        </Card>
      </div>
      <PlanPreview plan={plan} count={count} />
    </div>
  );
}

/**
 * Target by Master Data (ADR 0151): industries, then the departments of those industries, then the designations of
 * those departments. Each level narrows the next; other names of a designation (CEO, Sr. Manager) count as it.
 */
function RoleTargeting({ d, set }: { d: Draft; set: (p: Partial<Draft>) => void }) {
  const t = useT();
  const industries = useMasterValues('INDUSTRY');
  const departments = useMasterValues('DEPARTMENT');
  const chosenIndustries = d.filters.industries ?? [];
  const chosenDepartments = d.filters.departments ?? [];
  const industryIds = new Set((industries.data?.rows ?? []).filter((r) => chosenIndustries.includes(r.name)).map((r) => r.id));
  const deptRows = (departments.data?.rows ?? []).filter((r) => !industryIds.size || r.parentIds.some((p) => industryIds.has(p)));
  const deptIds = (departments.data?.rows ?? []).filter((r) => chosenDepartments.includes(r.name)).map((r) => r.id);
  const designationLists = useQueries({
    queries: deptIds.slice(0, 10).map((id) => ({
      queryKey: ['master-data', 'DESIGNATION', `kind=DESIGNATION&active=true&parentId=${id}`],
      queryFn: () => api<MasterListResponse>(`/master-data/values?kind=DESIGNATION&active=true&parentId=${id}`),
      staleTime: 60_000,
    })),
  });
  const designationOptions = useMemo(() => {
    const seen = new Map<string, { value: string; label: string; keywords?: string }>();
    for (const q of designationLists) for (const r of q.data?.rows ?? []) if (!seen.has(r.name)) seen.set(r.name, { value: r.name, label: r.name, keywords: (r.aliases ?? []).join(' ') });
    return [...seen.values()];
  }, [designationLists]);
  const setLevel = (key: 'industries' | 'departments' | 'designations', values: string[]) => {
    const next = { ...d.filters, [key]: values.length ? values : undefined };
    // A narrower level only keeps choices that still belong to the chosen wider one.
    if (key === 'industries') next.departments = undefined;
    if (key !== 'designations') next.designations = undefined;
    set({ filters: next });
  };
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-3" data-testid="role-targeting">
      <legend className="px-1 text-xs font-medium text-muted-foreground">{t('Industry → Department → Designation')}</legend>
      <MultiCombobox aria-label={t('Industries')} options={(industries.data?.rows ?? []).map((r) => ({ value: r.name, label: r.name }))} value={chosenIndustries} onChange={(v) => setLevel('industries', v)} itemLabel={t('industry')} placeholder={t('Search industries')} maxShown={60} />
      <MultiCombobox aria-label={t('Departments')} options={deptRows.map((r) => ({ value: r.name, label: r.name }))} value={chosenDepartments} onChange={(v) => setLevel('departments', v)} itemLabel={t('department')} placeholder={t('Search departments')} maxShown={60} />
      <MultiCombobox
        aria-label={t('Designations')}
        options={designationOptions}
        value={d.filters.designations ?? []}
        onChange={(v) => setLevel('designations', v)}
        itemLabel={t('designation')}
        placeholder={chosenDepartments.length ? t('Search designations') : t('Choose a department first')}
        maxShown={80}
      />
      <p className="text-xs text-muted-foreground">{t('People at companies of these industries, in these departments, with these designations. Other names of a designation count as it.')}</p>
    </fieldset>
  );
}
