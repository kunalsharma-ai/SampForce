'use client';

import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn, Input, Skeleton } from '@dealflow/ui';
import { type BillingOverview, type BillingProviderKey, type CatalogPlan, FEATURE_GROUPS, FEATURES, type Interval, type InvoiceRow, offlineInvoiceCents, PLAN_CATALOG, type SelfServePlan, type UsageMeter } from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, Lock } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { formatDate, formatMinor, INVOICE_STATUS, SUBSCRIPTION_STATUS, useBilling, useInvoices } from '@/lib/billing';
import { useCan } from '@/lib/session';
import { fmtLocale } from '@/lib/i18n/locale';
import { useT } from '@/lib/i18n';
import { InfoTip } from '@/components/info-tip';
import '@/components/billing/billing.css';
import { FeatureEntitlements } from '@/components/billing/entitlements';
import { SubscriptionOverview, UsageAlerts } from '@/components/billing/overview';
import { Section } from '@/components/billing/parts';
import { PaymentsAndInvoices } from '@/components/billing/payments';
import { type RequestPreset, RequestDialog } from '@/components/billing/request-dialog';
import { RequestDetailDialog, RequestsPanel } from '@/components/billing/requests';
import { PlanTerms } from '@/components/billing/terms';
import { PlanComparison } from '@/components/billing/upgrade';
import { AtTheLimit, UsageMeters, WorkspaceAllocationPanel } from '@/components/billing/usage';
import { UsageHistory } from '@/components/billing/usage-history';
import { useBillingDashboard } from '@/lib/billing-dashboard';

const usd = (n: number) => `$${n}`;
const PROVIDER_LABEL: Record<BillingProviderKey | 'OFFLINE', string> = { STRIPE: 'Stripe', RAZORPAY: 'Razorpay', OFFLINE: 'Paid by invoice' };
const planName = (code: string | null) => PLAN_CATALOG.find((p) => p.code === code)?.name ?? code ?? '';

export function BillingWorkspace() {
  const t = useT();
  const billing = useBilling();
  const dash = useBillingDashboard();
  const canManage = useCan('billing:manage');
  const params = useSearchParams();
  const router = useRouter();
  const checkout = params.get('checkout');
  const [preset, setPreset] = useState<RequestPreset | null>(null);
  const openRequest = params.get('request');
  const setOpenRequest = (id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set('request', id);
    else next.delete('request');
    router.replace(`/app/billing${next.size ? `?${next}` : ''}`, { scroll: false });
  };

  if (billing.isPending || dash.isPending) return <Skeleton className="h-96" />;
  if (billing.error || dash.error) return <ErrorText error={billing.error ?? dash.error} />;
  const b = billing.data;
  const d = dash.data;
  const sections = [
    { id: 'plan-includes', label: t('Features and limits') },
    { id: 'usage', label: t('Usage') },
    { id: 'workspaces', label: t('Workspaces') },
    { id: 'at-limit', label: t('At the limit') },
    { id: 'upgrade', label: t('Upgrade') },
    { id: 'requests', label: t('Requests') },
    { id: 'payments', label: t('Payments') },
    { id: 'terms', label: t('Terms') },
  ];

  return (
    <div className="space-y-8">
      {checkout === 'success' && (
        <Card role="status" className="border-success/40 p-4 text-sm">
          {t('Thanks. The payment provider has your order; this page shows the new plan as soon as the provider confirms the payment to SampForce, usually within a minute.')}
        </Card>
      )}
      {checkout === 'canceled' && <Card role="status" className="p-4 text-sm text-muted-foreground">{t('Checkout was canceled. Nothing was charged.')}</Card>}
      <StatusBanner b={b} />
      {b.offline.openInvoice && <OpenInvoice b={b} inv={b.offline.openInvoice} canManage={canManage} />}
      <SubscriptionOverview d={d} onRequest={setPreset} />
      <UsageAlerts d={d} onRequest={setPreset} />

      <nav aria-label={t('Billing sections')} className="bl-nav bl-noprint sticky top-14 z-20 -mx-1 overflow-x-auto rounded-xl border border-border bg-surface/95 p-1 shadow-sm backdrop-blur">
        <ul className="flex min-w-max gap-1">
          {sections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="block rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <Section id="plan-includes" title={t('Your plan includes: features, access and usage limits')} description={t('Every module, what your plan gives, what Sampledge added or held back for you, its limits and how to use it.')} info={<InfoTip topic="billing.features" />}>
        <FeatureEntitlements d={d} onRequest={setPreset} />
      </Section>

      <Section id="usage" title={t('Usage and limits')} info={<InfoTip topic="billing.usage" />} description={t('What you have used of every limited allowance, when each one resets, and how use moved over time. You are warned at 75%, 90% and 100%.')}>
        <UsageMeters meters={d.meters} d={d} onRequest={setPreset} />
        <UsageHistory />
      </Section>

      <Section id="workspaces" title={t('Workspace allocation and usage')} description={t('Manager and Executive Workspaces your subscription allows, how many exist and their state.')}>
        <WorkspaceAllocationPanel d={d} onRequest={setPreset} />
      </Section>

      <Section id="at-limit" title={t('What happens at a limit')} description={t('Read from your plan’s and Sampledge’s settings for your account.')}>
        <AtTheLimit d={d} />
      </Section>

      <Section id="upgrade" title={t('Upgrade your plan and extend your limits')} info={<InfoTip topic="billing.plans" />} description={t('Requests go to the Sampledge billing team. They answer with a quotation; nothing changes until you accept and your payment is verified.')}>
        <PlanComparison d={d} onRequest={setPreset} />
        <details className="rounded-xl border border-border bg-surface p-4">
          <summary className="cursor-pointer font-medium">{t('Manage your subscription yourself')}</summary>
          <div className="mt-4 space-y-6">
            <CurrentPlan b={b} canManage={canManage} />
            <Plans b={b} canManage={canManage} />
          </div>
        </details>
      </Section>

      <Section
        id="requests"
        title={t('Requests to Sampledge')}
        description={t('Every upgrade, limit, workspace and feature request, where it stands and what was agreed.')}
        actions={canManage ? <Button size="sm" onClick={() => setPreset({ kind: 'UPGRADE_PLAN' })}>{t('New request')}</Button> : undefined}
      >
        <RequestsPanel onOpen={setOpenRequest} onNew={() => setPreset({ kind: 'OTHER' })} canManage={canManage} />
      </Section>

      <Section id="payments" title={t('Payments and billing history')} info={<InfoTip topic="billing.invoices" />} description={t('What is owed, how to pay, and every invoice, receipt and payment. A payment counts only once Sampledge has verified it.')}>
        <PaymentsAndInvoices d={d} />
      </Section>

      <Section id="terms" title={t('Plan details, billing policies and terms')} description={t('Only what Sampledge has written for your account is shown here.')}>
        <PlanTerms d={d} />
      </Section>

      <RequestDialog d={d} preset={preset} onClose={() => setPreset(null)} onCreated={(id) => { setPreset(null); setOpenRequest(id); }} />
      <RequestDetailDialog id={openRequest} d={d} onClose={() => setOpenRequest(null)} />
    </div>
  );
}

function StatusBanner({ b }: { b: BillingOverview }) {
  const t = useT();
  if (b.restricted) {
    return (
      <Card role="alert" className="border-critical/50 p-4 text-sm">
        <p className="font-medium text-critical">{t('Paid features are paused')}</p>
        <p className="mt-1 text-muted-foreground">
          {b.status === 'UNPAID'
            ? t('The {plan} subscription is unpaid, so Free plan limits apply. All your data is kept.', { plan: b.plan.name })
            : t('The {plan} subscription is canceled, so Free plan limits apply. All your data is kept.', { plan: b.plan.name })}{' '}
          {b.provider === 'OFFLINE' ? t('Request an invoice below and pay it to restore the plan.') : b.portalAvailable ? t('Update the payment method under Manage billing to restore the plan.') : t('Settle the payment with the provider to restore the plan.')}
        </p>
      </Card>
    );
  }
  if (b.status === 'PAST_DUE' && b.provider === 'OFFLINE') {
    return (
      <Card role="alert" className="border-warning/50 p-4 text-sm">
        <p className="font-medium text-warning">{t('Renewal due')}</p>
        <p className="mt-1 text-muted-foreground">{t('The paid period ended on {end}. Paid features stay on until {grace}; request the renewal invoice below and pay it before then.', { end: formatDate(b.currentPeriodEnd), grace: formatDate(b.graceEndsAt) })}</p>
      </Card>
    );
  }
  if (b.status === 'PAST_DUE') {
    return (
      <Card role="alert" className="border-warning/50 p-4 text-sm">
        <p className="font-medium text-warning">{t('A payment failed')}</p>
        <p className="mt-1 text-muted-foreground">{t('Paid features stay on until {grace}. Update the payment method before then to avoid falling back to Free limits.', { grace: formatDate(b.graceEndsAt) })}</p>
      </Card>
    );
  }
  if (b.status === 'TRIALING') {
    return (
      <Card role="status" className="border-accent/40 p-4 text-sm">
        {t('You are trying {plan} until {date}. Afterwards the workspace returns to Free unless you choose a plan. No card is needed for the trial and nothing is deleted when it ends.', { plan: b.plan.name, date: formatDate(b.trialEndsAt) })}
      </Card>
    );
  }
  if (b.cancelAtPeriodEnd) {
    return <Card role="status" className="p-4 text-sm">{t('The subscription ends on {date}. The workspace then moves to Free with all data kept.', { date: formatDate(b.currentPeriodEnd) })}</Card>;
  }
  return null;
}

function OpenInvoice({ b, inv, canManage }: { b: BillingOverview; inv: InvoiceRow; canManage: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => api(`/billing/invoice-requests/${inv.id}/cancel`, { method: 'POST', json: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['billing'] }),
  });
  return (
    <Card aria-labelledby="open-invoice-heading">
      <CardHeader>
        <CardTitle id="open-invoice-heading" className="flex flex-wrap items-center gap-2">
          {t('Invoice {number}', { number: inv.number ?? '' })} <Badge tone="warning">{t('Waiting for payment')}</Badge>
        </CardTitle>
        <CardDescription>
          {planName(inv.planCode)} · {t.plural('count.seats', inv.seats ?? 0)} · {inv.interval === 'YEAR' ? t('12 months') : t('1 month')} · {t('issued {date}', { date: formatDate(inv.issuedAt) })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          <span className="text-2xl font-semibold tabular">{formatMinor(inv.totalCents, inv.currency)}</span> <span className="text-muted-foreground">{t('excluding taxes')}</span>
        </p>
        {b.offline.instructions ? (
          <div>
            <p className="font-medium">{t('How to pay')}</p>
            <p className="mt-1 whitespace-pre-line rounded-md border border-border bg-muted/30 p-3">{b.offline.instructions}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('Quote {number} with the payment.', { number: inv.number ?? '' })}</p>
          </div>
        ) : (
          <p className="text-muted-foreground">{t('The SampForce team will send payment details for this invoice. Quote {number} with the payment.', { number: inv.number ?? '' })}</p>
        )}
        <p className="text-muted-foreground">{t('The plan starts as soon as the SampForce team confirms the payment has arrived. You will get a notification.')}</p>
        {canManage && (
          <Button variant="ghost" size="sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
            {t('Cancel this invoice')}
          </Button>
        )}
        <ErrorText error={cancel.error} />
      </CardContent>
    </Card>
  );
}

function useBillingAction<T extends object | void>(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (json: T) => api<{ url?: string; appliesAt?: 'now' | 'cycle_end' }>(path, { method: 'POST', json: json ?? {} }),
    onSuccess: (res) => {
      if (res?.url) window.location.assign(res.url);
      else void qc.invalidateQueries({ queryKey: ['billing'] });
    },
  });
}

function CurrentPlan({ b, canManage }: { b: BillingOverview; canManage: boolean }) {
  const t = useT();
  const status = SUBSCRIPTION_STATUS[b.status];
  const portal = useBillingAction<void>('/billing/portal');
  const cancel = useBillingAction<void>(b.cancelAtPeriodEnd ? '/billing/resume' : '/billing/cancel');
  const seats = useBillingAction<{ seats: number }>('/billing/seats');
  const [seatCount, setSeatCount] = useState(String(b.seats));
  const paid = b.provider !== 'NONE' && b.plan.code !== 'free' && b.status !== 'TRIALING';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {b.plan.name}
          <Badge tone={status.tone}>{t.maybe(status.label)}</Badge>
          {b.provider !== 'NONE' && <Badge>{t.maybe(PROVIDER_LABEL[b.provider])}</Badge>}
        </CardTitle>
        <CardDescription>
          {b.plan.code === 'free'
            ? t('Free for up to 2 users.')
            : b.provider === 'OFFLINE'
              ? `${t.plural('count.seats', b.seats)} · ${b.interval === 'YEAR' ? t('annual') : t('monthly')} · ${t('paid until {date}', { date: formatDate(b.currentPeriodEnd) })}`
              : `${t.plural('count.seats', b.seats)} · ${b.interval === 'YEAR' ? t('billed annually') : t('billed monthly')}${b.currentPeriodEnd && b.status !== 'TRIALING' ? ` · ${t('current period ends {date}', { date: formatDate(b.currentPeriodEnd) })}` : ''}`}
          {b.provider === 'NONE' && b.plan.code !== 'free' && b.status === 'ACTIVE' && ` · ${t('managed by the SampForce team')}`}
        </CardDescription>
      </CardHeader>
      {canManage && paid && (
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {b.portalAvailable && (
              <Button variant="outline" onClick={() => portal.mutate()} disabled={portal.isPending}>
                <ExternalLink aria-hidden /> {t('Manage billing')}
              </Button>
            )}
            <Button variant={b.cancelAtPeriodEnd ? 'default' : 'ghost'} onClick={() => cancel.mutate()} disabled={cancel.isPending}>
              {b.cancelAtPeriodEnd ? t('Keep subscription') : t('Cancel at period end')}
            </Button>
          </div>
          {b.provider === 'OFFLINE' ? (
            <p className="text-sm text-muted-foreground">{t('To change seats or plan, or to renew, request an invoice below. A renewal for the same plan and seats starts when the current period ends.')}</p>
          ) : (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              seats.mutate({ seats: Number(seatCount) });
            }}
          >
            <Field id="seat-count" label={t('Seats')} hint={t('{members} members and {invitations} pending invitations use seats.', { members: b.usage.members.used, invitations: b.usage.pendingInvitations })}>
              <Input id="seat-count" type="number" min={1} max={1000} value={seatCount} onChange={(e) => setSeatCount(e.target.value)} className="w-28" />
            </Field>
            <Button type="submit" variant="outline" disabled={seats.isPending || Number(seatCount) === b.seats}>
              {t('Update seats')}
            </Button>
          </form>
          )}
          {seats.data?.appliesAt === 'cycle_end' && <p role="status" className="text-sm text-muted-foreground">{t('The seat change is scheduled with Razorpay and applies from the next billing cycle.')}</p>}
          {seats.data?.appliesAt === 'now' && <p role="status" className="text-sm text-muted-foreground">{t('Seats updated. Stripe prorates the difference on the next invoice.')}</p>}
          <ErrorText error={portal.error ?? cancel.error ?? seats.error} />
        </CardContent>
      )}
    </Card>
  );
}

function Plans({ b, canManage }: { b: BillingOverview; canManage: boolean }) {
  const t = useT();
  const [interval, setInterval] = useState<Interval>(b.interval);
  const configured = (Object.keys(b.providers) as BillingProviderKey[]).filter((k) => b.providers[k]);
  const [provider, setProvider] = useState<BillingProviderKey | ''>(b.provider !== 'NONE' && b.provider !== 'OFFLINE' ? b.provider : (configured[0] ?? ''));
  const [seats, setSeats] = useState(String(Math.max(b.usage.members.used, b.seats)));
  const checkout = useBillingAction<{ provider: BillingProviderKey; planCode: string; interval: Interval; seats: number }>('/billing/checkout');
  const change = useBillingAction<{ planCode: string; interval: Interval }>('/billing/plan');
  const trial = useBillingAction<{ planCode: string }>('/billing/trial');
  const invoice = useBillingAction<{ planCode: SelfServePlan; interval: Interval; seats: number }>('/billing/invoice-requests');
  const hasPaid = b.provider !== 'NONE' && b.provider !== 'OFFLINE' && b.plan.code !== 'free' && ['ACTIVE', 'PAST_DUE'].includes(b.status);
  const managed = b.provider === 'NONE' && b.plan.code !== 'free' && b.status === 'ACTIVE';
  // With online checkout off, every plan is paid offline against an invoice.
  const offline = configured.length === 0 && !hasPaid;
  const err = checkout.error ?? change.error ?? trial.error ?? invoice.error;

  return (
    <section aria-labelledby="plans-heading">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <h2 id="plans-heading" className="text-lg font-semibold">
            {t('Plans')}
          </h2>
          <InfoTip topic="billing.plans" />
        </div>
        {!b.pricingPublished && <Badge tone="warning">{t('Proposed launch pricing')}</Badge>}
        <div className="ms-auto flex flex-wrap items-end gap-3">
          <div role="radiogroup" aria-label={t('Billing interval')} className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
            {(['MONTH', 'YEAR'] as const).map((i) => (
              <button key={i} type="button" role="radio" aria-checked={interval === i} onClick={() => setInterval(i)} className={cn('rounded-md px-3 py-1 text-sm', interval === i ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
                {i === 'MONTH' ? t('Monthly') : t('Annual')}
              </button>
            ))}
          </div>
          {canManage && !hasPaid && configured.length > 1 && (
            <Field id="pay-provider" label={t('Pay with')}>
              <Select id="pay-provider" value={provider} onChange={(e) => setProvider(e.target.value as BillingProviderKey)}>
                {configured.map((k) => (
                  <option key={k} value={k}>
                    {t.maybe(PROVIDER_LABEL[k])}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {canManage && !hasPaid && (configured.length > 0 || offline) && (
            <Field id="buy-seats" label={t('Seats')}>
              <Input id="buy-seats" type="number" min={1} max={1000} value={seats} onChange={(e) => setSeats(e.target.value)} className="w-24" />
            </Field>
          )}
        </div>
      </div>
      {offline && canManage && (
        <p className="mb-3 rounded-md border border-border p-3 text-sm text-muted-foreground">
          {t('Plans are paid by bank transfer. Choose a plan, interval and seats to get an invoice; the plan starts when the SampForce team confirms your payment.')}{b.trialAvailable ? ` ${t('You can also try a plan free first.')}` : ''}
        </p>
      )}
      {managed && <p className="mb-3 text-sm text-muted-foreground">{t('This workspace’s plan is managed by the SampForce team. Contact them to change it.')}</p>}
      <ErrorText error={err} />
      {change.data?.appliesAt === 'cycle_end' && <p role="status" className="mb-3 text-sm text-muted-foreground">{t('The plan change is scheduled with Razorpay and applies from the next billing cycle.')}</p>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {b.catalog.map((p) => (
          <PlanCard
            key={p.code}
            p={p}
            b={b}
            interval={interval}
            action={
              !canManage || managed ? null : p.code === b.plan.code && (p.code === 'free' || interval === b.interval) && !(offline && p.code !== 'free') ? (
                <Badge tone="primary">{t('Current plan')}</Badge>
              ) : p.code === 'free' ? null : !p.selfServe ? (
                b.salesContact ? (
                  <a className="text-sm text-primary underline-offset-2 hover:underline" href={`mailto:${b.salesContact}?subject=${encodeURIComponent('SampForce Enterprise Plus')}`}>
                    {t('Contact sales')}
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">{t('Sold by quote')}</span>
                )
              ) : offline ? (
                <div className="flex flex-wrap items-center gap-2">
                  {p.code === b.plan.code && <Badge tone="primary">{t('Current plan')}</Badge>}
                  {b.offline.openInvoice ? (
                    <span className="text-xs text-muted-foreground">{t('Invoice {number} is open', { number: b.offline.openInvoice.number ?? '' })}</span>
                  ) : (
                    <Button
                      size="sm"
                      disabled={invoice.isPending || !(Number(seats) >= 1)}
                      onClick={() => invoice.mutate({ planCode: p.code as SelfServePlan, interval, seats: Number(seats) })}
                      aria-label={`${p.code === b.plan.code && b.provider === 'OFFLINE' ? t('Renew {plan}', { plan: p.name.replace('SampForce ', '') }) : t('Request invoice for {plan}', { plan: p.name.replace('SampForce ', '') })}${Number(seats) >= 1 ? `, ${formatMinor(offlineInvoiceCents(p.code as SelfServePlan, interval, Number(seats)), 'USD')}` : ''}`}
                    >
                      {p.code === b.plan.code && b.provider === 'OFFLINE' ? t('Renew') : t('Request invoice')}
                    </Button>
                  )}
                  {b.trialAvailable && (
                    <Button size="sm" variant="outline" disabled={trial.isPending} onClick={() => trial.mutate({ planCode: p.code })}>
                      {t.plural('count.tryFreeDays', b.trialDays)}
                    </Button>
                  )}
                </div>
              ) : hasPaid ? (
                <Button size="sm" variant="outline" disabled={change.isPending || !provider || !p.checkout[provider][interval]} onClick={() => change.mutate({ planCode: p.code, interval })}>
                  {t('Switch to {plan}', { plan: p.name.replace('SampForce ', '') })}
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {provider && p.checkout[provider][interval] && (
                    <Button size="sm" disabled={checkout.isPending} onClick={() => checkout.mutate({ provider, planCode: p.code, interval, seats: Number(seats) })}>
                      {t('Choose')}
                    </Button>
                  )}
                  {b.trialAvailable && (
                    <Button size="sm" variant="outline" disabled={trial.isPending} onClick={() => trial.mutate({ planCode: p.code })}>
                      {t.plural('count.tryFreeDays', b.trialDays)}
                    </Button>
                  )}
                  {provider && !p.checkout[provider][interval] && !b.trialAvailable && <span className="text-xs text-muted-foreground">{t('Not available online yet')}</span>}
                </div>
              )
            }
          />
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        {offline
          ? t('Prices in USD per user per month, before tax. Invoices are paid by bank transfer; SampForce never asks for card numbers.')
          : t('Prices in USD per user per month, before tax. Payment, tax calculation and card details are handled on the provider’s secure page; SampForce never sees card numbers. Promotion codes can be entered at Stripe checkout.')}
      </p>
    </section>
  );
}

function PlanCard({ p, b, interval, action }: { p: CatalogPlan; b: BillingOverview; interval: Interval; action: React.ReactNode }) {
  const t = useT();
  const price = interval === 'YEAR' ? p.annualMonthly : p.monthly;
  const ent = p.entitlements;
  return (
    <li>
      <Card className={cn('flex h-full flex-col p-4', p.code === b.plan.code && 'border-primary ring-1 ring-primary/40')}>
        <p className="text-sm font-medium">{p.name.replace('SampForce ', '')}</p>
        <p className="mt-2 text-2xl font-semibold tabular">
          {price === null ? t('Custom') : usd(price)}
          {price ? <span className="text-xs font-normal text-muted-foreground"> {t('/user/mo')}</span> : null}
        </p>
        <p className="text-xs text-muted-foreground">{price && interval === 'YEAR' ? t('billed annually') : t.maybe(p.audience)}</p>
        <ul className="mt-3 flex-1 space-y-1 text-xs text-muted-foreground">
          <li>{ent.maxUsers ? t('Up to {count} users', { count: ent.maxUsers }) : t('Per-seat')}</li>
          <li>{ent.maxPipelines === null ? t('Unlimited pipelines') : t.plural('count.pipelines', ent.maxPipelines)}</li>
          <li>{ent.monthlyAiCredits.toLocaleString(fmtLocale())} {t('AI credits / user / month')}</li>
          <li>{ent.automationRunsPerMonth.toLocaleString(fmtLocale())} {t('automation runs / month')}</li>
          <li>{t('{n} of {total} features', { n: ent.features.length, total: FEATURES.length })}</li>
        </ul>
        {action && <div className="mt-3">{action}</div>}
      </Card>
    </li>
  );
}
