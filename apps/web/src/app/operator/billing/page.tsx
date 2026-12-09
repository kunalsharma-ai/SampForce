'use client';

import {
  BILLING_POLICY_SECTIONS,
  BILLING_REQUEST_KIND_LABEL,
  BILLING_REQUEST_STATUS_LABEL,
  BILLING_REQUEST_STATUSES,
  type BillingPaymentRow,
  type BillingPolicies,
  type BillingRequestStatus,
  FEATURE_BY_KEY,
  type OperatorBillingRequestDetail,
  type OperatorBillingRequestRow,
  type OperatorPlanRow,
  PAYMENT_CHANNEL_LABEL,
  PAYMENT_CHANNELS,
  PAYMENT_STATE_LABEL,
  type PaymentChannel,
  type PaymentMethodRow,
  type QuotationInput,
  quotationTotals,
  USAGE_METER_DEFS,
  type UsagePeriod,
} from '@dealflow/types';
import { Badge, Button, Card, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label, Skeleton } from '@dealflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Inbox, Plus, Search, Settings2, Trash2, Wallet } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import '@/components/billing/billing.css';
import { REQUEST_TONE, PAYMENT_TONE } from '@/components/billing/parts';
import { RequestTracker } from '@/components/billing/request-parts';
import { ConsoleDenied, ConsoleLoading } from '@/components/console/console-states';
import { PageHeader } from '@/components/page-header';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { formatDay, formatDayTime, formatMoney, formatNumber } from '@/lib/billing-dashboard';
import { selectClass } from '../console-ui';
import { can, useOperator } from '../operator-shell';

type Tab = 'requests' | 'payments' | 'settings';
type PaymentQueueRow = BillingPaymentRow & { tenant: { id: string; name: string }; invoiceNumber: string | null; requestNumber: string | null };
const textarea = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const today = () => new Date().toISOString().slice(0, 10);

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['operator', 'billing'] });
}

function useOp<T = unknown>(method: 'POST' | 'PUT', onDone?: (r: T) => void) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object }) => api<T>(`/operator/billing/${path}`, { method, json: body ?? {} }),
    onSuccess: (r) => {
      void refresh();
      onDone?.(r);
    },
  });
}

function StatusPill({ status }: { status: BillingRequestStatus }) {
  return <Badge tone={REQUEST_TONE[status]}>{BILLING_REQUEST_STATUS_LABEL[status]}</Badge>;
}

/**
 * The Sampledge billing desk (ADR 0141): clients' requests for upgrades, limits, workspaces and features, the
 * quotation sent back, payments reported by clients to verify, approving and applying the change, and the billing
 * policies and payment methods clients see on their Billing page.
 */
export default function ConsoleBillingPage() {
  return (
    <Suspense>
      <BillingDesk />
    </Suspense>
  );
}

function BillingDesk() {
  const me = useOperator();
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const tab = (params.get('tab') as Tab) || 'requests';
  const open = params.get('request');
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace(`${path}${next.size ? `?${next}` : ''}`, { scroll: false });
  };
  const allowed = !!me.data && can(me.data, 'billing.view');
  const counts = useQuery({ enabled: allowed, queryKey: ['operator', 'billing', 'counts'], queryFn: () => api<{ open: number; submitted: number; paymentsToVerify: number; readyToApply: number }>('/operator/billing/counts') });
  if (!me.data) return <ConsoleLoading label="Loading" />;
  if (!allowed) return <ConsoleDenied what="billing requests" />;
  const manage = can(me.data, 'billing.manage');
  const c = counts.data;
  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: 'requests', label: 'Requests', icon: <Inbox className="size-4" aria-hidden /> },
    { key: 'payments', label: `Payments to verify${c?.paymentsToVerify ? ` (${c.paymentsToVerify})` : ''}`, icon: <Banknote className="size-4" aria-hidden /> },
    { key: 'settings', label: 'Policies and payment methods', icon: <Settings2 className="size-4" aria-hidden /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Billing requests" description="Clients’ requests for upgrades, higher limits, workspaces and features. Quote, verify payments by hand, approve and apply. Nothing reaches a client’s plan until you apply it." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-billing-counts>
        <Count label="Open requests" value={c?.open} onClick={() => set('tab', null)} />
        <Count label="New, not reviewed" value={c?.submitted} tone="warning" onClick={() => set('tab', null)} />
        <Count label="Payments to verify" value={c?.paymentsToVerify} tone="warning" onClick={() => set('tab', 'payments')} />
        <Count label="Approved, ready to apply" value={c?.readyToApply} tone="success" onClick={() => set('tab', null)} />
      </div>
      <div role="tablist" aria-label="Billing desk" className="inline-flex flex-wrap gap-1 rounded-lg bg-muted/60 p-1">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => set('tab', t.key === 'requests' ? null : t.key)} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${tab === t.key ? 'bg-surface shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'requests' && <RequestQueue onOpen={(id) => set('request', id)} />}
      {tab === 'payments' && <PaymentQueue manage={manage} onOpen={(id) => set('request', id)} />}
      {tab === 'settings' && <DeskSettings manage={manage} />}
      <RequestDialog id={open} manage={manage} canApply={manage && can(me.data, 'subscriptions.manage')} onClose={() => set('request', null)} />
    </div>
  );
}

function Count({ label, value, tone, onClick }: { label: string; value: number | undefined; tone?: 'warning' | 'success'; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xl border border-border bg-surface p-4 text-start hover:bg-muted/40">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular ${value && tone === 'warning' ? 'text-warning' : value && tone === 'success' ? 'text-success' : ''}`}>{value ?? '—'}</p>
    </button>
  );
}

function RequestQueue({ onOpen }: { onOpen: (id: string) => void }) {
  const [status, setStatus] = useState<string>('open');
  const [search, setSearch] = useState('');
  const q = useQuery({
    queryKey: ['operator', 'billing', 'requests', status, search],
    queryFn: () => api<OperatorBillingRequestRow[]>(`/operator/billing/requests?${new URLSearchParams({ ...(status !== 'all' ? { status } : {}), ...(search.trim() ? { search: search.trim() } : {}) })}`),
  });
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="bq-status">Status</Label>
          <select id="bq-status" className={selectClass} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Open</option>
            <option value="closed">Closed</option>
            <option value="all">All</option>
            {BILLING_REQUEST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {BILLING_REQUEST_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="relative min-w-[16rem] flex-1 space-y-1">
          <Label htmlFor="bq-search">Search</Label>
          <Search className="pointer-events-none absolute start-2.5 top-[2.15rem] size-4 text-muted-foreground" aria-hidden />
          <Input id="bq-search" className="ps-8" placeholder="Request number, title or client" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>
      {q.isPending ? (
        <Skeleton className="h-32" />
      ) : q.error ? (
        <ErrorText error={q.error} />
      ) : !q.data.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No requests here.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm" data-billing-queue>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 text-start font-medium">Request</th>
                <th scope="col" className="py-2 text-start font-medium">Client</th>
                <th scope="col" className="py-2 text-start font-medium">Type</th>
                <th scope="col" className="py-2 text-start font-medium">Status</th>
                <th scope="col" className="py-2 text-start font-medium">Payment</th>
                <th scope="col" className="py-2 text-end font-medium">Amount</th>
                <th scope="col" className="py-2 text-start font-medium">Assigned</th>
                <th scope="col" className="py-2 text-start font-medium">Updated</th>
              </tr>
            </thead>
            <tbody>
              {q.data.map((r) => (
                <tr key={r.id} className="border-t border-border hover:bg-muted/30" data-queue-request={r.number}>
                  <td className="py-2.5">
                    <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => onOpen(r.id)}>
                      {r.number}
                    </button>
                    <span className="block max-w-[14rem] truncate text-xs text-muted-foreground">{r.title}</span>
                  </td>
                  <td className="py-2.5">
                    <Link href={`/operator/clients/${r.tenant.id}`} className="hover:underline">
                      {r.tenant.name}
                    </Link>
                  </td>
                  <td className="py-2.5">{BILLING_REQUEST_KIND_LABEL[r.kind]}</td>
                  <td className="py-2.5"><StatusPill status={r.status} /></td>
                  <td className="py-2.5"><Badge tone={PAYMENT_TONE[r.paymentStatus]}>{PAYMENT_STATE_LABEL[r.paymentStatus]}</Badge></td>
                  <td className="py-2.5 text-end tabular">{r.totalCents === null ? '—' : formatMoney(r.totalCents, r.currency ?? 'USD')}</td>
                  <td className="py-2.5 text-muted-foreground">{r.assignedTo?.name ?? '—'}</td>
                  <td className="py-2.5 text-muted-foreground">{formatDay(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function PaymentQueue({ manage, onOpen }: { manage: boolean; onOpen: (id: string) => void }) {
  const q = useQuery({ queryKey: ['operator', 'billing', 'payments'], queryFn: () => api<PaymentQueueRow[]>('/operator/billing/payments') });
  if (q.isPending) return <Skeleton className="h-32" />;
  if (q.error) return <ErrorText error={q.error} />;
  if (!q.data.length) return <Card className="p-6 text-center text-sm text-muted-foreground">No payment is waiting to be verified.</Card>;
  return (
    <div className="space-y-3" data-payments-to-verify>
      {q.data.map((p) => (
        <Card key={p.id} className="space-y-3 p-4" data-verify-payment={p.reference ?? p.id}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium">
              {p.tenant.name} · {formatMoney(p.amountCents, p.currency)}
            </p>
            <p className="text-xs text-muted-foreground">Reported {formatDayTime(p.submittedAt)}</p>
          </div>
          <p className="text-sm text-muted-foreground">
            {p.channel ? PAYMENT_CHANNEL_LABEL[p.channel] : '—'} · reference <span className="font-medium text-foreground">{p.reference ?? '—'}</span> · paid on {formatDay(p.paidOn)} · invoice {p.invoiceNumber ?? '—'}
            {p.requestNumber && (
              <>
                {' · '}
                <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => p.requestId && onOpen(p.requestId)}>
                  {p.requestNumber}
                </button>
              </>
            )}
          </p>
          {p.note && <p className="rounded-md bg-muted/40 p-2 text-sm">{p.note}</p>}
          {manage && <VerifyForm p={p} />}
        </Card>
      ))}
    </div>
  );
}

/** Verify (the money arrived, checked against the bank) or mark failed (it did not). Never automatic. */
function VerifyForm({ p }: { p: BillingPaymentRow }) {
  const act = useOp('POST');
  const [reference, setReference] = useState(p.reference ?? '');
  const [receivedOn, setReceivedOn] = useState(today());
  const [amount, setAmount] = useState(String(p.amountCents / 100));
  const [reason, setReason] = useState('');
  const [failing, setFailing] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      {failing ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate({ path: `payments/${p.id}/fail`, body: { reason } });
          }}
        >
          <div className="min-w-[16rem] flex-1 space-y-1">
            <Label htmlFor={`fail-${p.id}`}>Why it failed (the client sees this)</Label>
            <Input id={`fail-${p.id}`} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <Button type="submit" variant="destructive" disabled={reason.trim().length < 3 || act.isPending}>
            Mark as failed
          </Button>
          <Button type="button" variant="ghost" onClick={() => setFailing(false)}>
            Back
          </Button>
        </form>
      ) : (
        <form
          className="grid items-end gap-2 sm:grid-cols-[1fr_10rem_9rem_auto_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate({ path: `payments/${p.id}/verify`, body: { reference, receivedOn, amountCents: Math.round(Number(amount) * 100) } });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`ref-${p.id}`}>Reference seen in the bank</Label>
            <Input id={`ref-${p.id}`} value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`on-${p.id}`}>Received on</Label>
            <Input id={`on-${p.id}`} type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`amt-${p.id}`}>Amount received</Label>
            <Input id={`amt-${p.id}`} type="number" step="0.01" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <Button type="submit" disabled={reference.trim().length < 2 || act.isPending}>
            Verify payment
          </Button>
          <Button type="button" variant="outline" onClick={() => setFailing(true)}>
            Did not arrive
          </Button>
        </form>
      )}
      <ErrorText error={act.error} />
    </div>
  );
}

function RequestDialog({ id, manage, canApply, onClose }: { id: string | null; manage: boolean; canApply: boolean; onClose: () => void }) {
  const q = useQuery({ enabled: !!id, queryKey: ['operator', 'billing', 'request', id], queryFn: () => api<OperatorBillingRequestDetail>(`/operator/billing/requests/${id}`) });
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[3%] flex max-h-[94dvh] max-w-4xl flex-col overflow-hidden p-0">
        <div className="shrink-0 space-y-1 border-b border-border px-5 py-4 pe-12">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {q.data ? (
              <>
                {q.data.number} <StatusPill status={q.data.status} />
              </>
            ) : (
              'Billing request'
            )}
          </DialogTitle>
          <DialogDescription>{q.data ? `${q.data.tenant.name} · ${q.data.title}` : 'Loading…'}</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {q.isPending ? <Skeleton className="h-64" /> : q.error ? <ErrorText error={q.error} /> : <RequestBody r={q.data} manage={manage} canApply={canApply} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RequestBody({ r, manage, canApply }: { r: OperatorBillingRequestDetail; manage: boolean; canApply: boolean }) {
  const act = useOp('POST');
  const team = useQuery({ queryKey: ['operator', 'billing', 'team'], queryFn: () => api<{ id: string; name: string }[]>('/operator/billing/team') });
  const [note, setNote] = useState('');
  const [internal, setInternal] = useState(true);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [quoting, setQuoting] = useState(false);
  const final = r.status === 'COMPLETED' || r.status === 'REJECTED' || r.status === 'WITHDRAWN';
  const canQuote = manage && ['SUBMITTED', 'UNDER_REVIEW', 'QUOTATION_SHARED', 'AWAITING_CUSTOMER_APPROVAL'].includes(r.status);
  const d = r.details;
  return (
    <>
      <RequestTracker status={r.status} />
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-border p-3 text-sm">
          <p className="font-medium">What the client asked</p>
          <dl className="mt-1 space-y-0.5 text-muted-foreground">
            <div>Type: {BILLING_REQUEST_KIND_LABEL[r.kind]}</div>
            {d.planCode && <div>Plan: {d.planCode} {d.interval ? `(${d.interval === 'YEAR' ? 'annual' : 'monthly'})` : ''}</div>}
            {d.features?.length ? <div>Features: {d.features.map((f) => FEATURE_BY_KEY[f]?.label ?? f).join(', ')}</div> : null}
            {d.limits?.map((l, i) => (
              <div key={i}>
                Limit: {l.meter.replace(/_/g, ' ')} {formatNumber(l.requested)} per {l.period}
              </div>
            ))}
            {d.extraManagerWorkspaces || d.extraExecutiveWorkspaces ? <div>Workspaces: +{d.extraManagerWorkspaces ?? 0} Manager, +{d.extraExecutiveWorkspaces ?? 0} Executive</div> : null}
            {d.message && <div className="whitespace-pre-line text-foreground">“{d.message}”</div>}
            <div>By {r.requestedBy} on {formatDayTime(r.createdAt)}</div>
          </dl>
        </div>
        <div className="rounded-lg border border-border p-3 text-sm">
          <p className="font-medium">Client now</p>
          <dl className="mt-1 space-y-0.5 text-muted-foreground">
            <div>
              <Link className="text-primary hover:underline" href={`/operator/clients/${r.tenant.id}`}>
                {r.tenant.name}
              </Link>
              {r.tenant.customerNumber ? ` · ${r.tenant.customerNumber}` : ''}
            </div>
            <div>Plan: {r.current.planName} ({r.current.interval === 'YEAR' ? 'annual' : 'monthly'})</div>
            <div>Manager Workspaces allowed: {r.current.maxManagerWorkspaces ?? 'plan default'}</div>
            <div>Executive Workspaces allowed: {r.current.maxExecutiveWorkspaces ?? 'plan default'}</div>
            <div>{r.current.features.length} features on</div>
            {r.tenant.contactEmail && <div>{r.tenant.contactEmail}</div>}
          </dl>
          {manage && (
            <div className="mt-2 flex items-center gap-2">
              <Label htmlFor="br-assign" className="text-xs">Assigned to</Label>
              <select id="br-assign" className={`${selectClass} h-8 w-auto`} value={r.assignedTo?.id ?? ''} onChange={(e) => act.mutate({ path: `requests/${r.id}/assign`, body: { operatorId: e.target.value || null } })}>
                <option value="">Nobody</option>
                {(team.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {manage && !final && (
        <div className="flex flex-wrap gap-2" data-desk-actions>
          {r.status === 'SUBMITTED' && (
            <Button size="sm" variant="outline" onClick={() => act.mutate({ path: `requests/${r.id}/review` })}>
              Start review
            </Button>
          )}
          {canQuote && (
            <Button size="sm" onClick={() => setQuoting(!quoting)}>
              {r.quotation ? 'Revise quotation' : 'Prepare quotation'}
            </Button>
          )}
          {r.status === 'PAYMENT_RECEIVED' && (
            <Button size="sm" onClick={() => act.mutate({ path: `requests/${r.id}/approve` })}>
              Approve
            </Button>
          )}
          {r.status === 'APPROVED' && (
            <Button size="sm" onClick={() => act.mutate({ path: `requests/${r.id}/apply` })} disabled={!canApply} title={canApply ? undefined : 'Needs the Manage subscriptions permission'}>
              Apply to the client’s plan
            </Button>
          )}
          {r.status !== 'APPROVED' && (
            <Button size="sm" variant="ghost" onClick={() => setRejecting(!rejecting)}>
              Reject
            </Button>
          )}
        </div>
      )}
      {rejecting && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate({ path: `requests/${r.id}/reject`, body: { reason } }, { onSuccess: () => setRejecting(false) });
          }}
        >
          <div className="min-w-[18rem] flex-1 space-y-1">
            <Label htmlFor="br-reject">Reason (the client sees this)</Label>
            <Input id="br-reject" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <Button type="submit" variant="destructive" disabled={reason.trim().length < 3}>
            Reject request
          </Button>
        </form>
      )}
      <ErrorText error={act.error} />
      {quoting && <QuotationBuilder r={r} onDone={() => setQuoting(false)} />}

      {r.quotation && (
        <div className="rounded-lg border border-border p-3 text-sm" data-desk-quotation>
          <p className="font-medium">
            Quotation v{r.quotation.version} · {formatMoney(r.quotation.totalCents, r.quotation.currency)} · valid until {formatDay(r.quotation.validUntil)}
          </p>
          <p className="text-muted-foreground">
            Shared {formatDayTime(r.quotation.sharedAt)} by {r.quotation.sharedBy}
            {r.quotation.seenAt ? ` · seen ${formatDayTime(r.quotation.seenAt)}` : ' · not seen yet'}
            {r.quotation.acceptedAt ? ` · accepted ${formatDayTime(r.quotation.acceptedAt)}` : ''}
          </p>
          <ul className="mt-1 list-disc ps-5 text-muted-foreground">
            {r.quotation.lines.map((l, i) => (
              <li key={i}>
                {l.label}: {l.quantity} × {formatMoney(l.unitCents, r.quotation!.currency)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(r.invoiceId || r.payments.length > 0) && (
        <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">
              Payment <Badge tone={PAYMENT_TONE[r.paymentStatus]}>{PAYMENT_STATE_LABEL[r.paymentStatus]}</Badge>
            </p>
            {r.invoiceId && (
              <Link className="text-primary hover:underline" href={`/operator/billing/invoices/${r.tenant.id}/${r.invoiceId}`}>
                Invoice {r.invoiceNumber}
              </Link>
            )}
          </div>
          {r.payments
            .filter((p) => p.status !== 'REQUESTED')
            .map((p) => (
              <PaymentLine key={p.id} p={p} manage={manage} />
            ))}
          {manage && r.status === 'PAYMENT_PENDING' && <RecordPayment id={r.id} total={r.totalCents} />}
        </div>
      )}

      <div className="space-y-2">
        <p className="font-medium">History, messages and notes</p>
        <ol className="space-y-2" data-desk-timeline>
          {r.events.map((e) => (
            <li key={e.id} className={`rounded-lg border p-2.5 text-sm ${e.internal ? 'border-warning/40 bg-warning/5' : 'border-border'}`}>
              <p className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  <span className="font-medium text-foreground">{e.author}</span>
                  {e.internal && ' · internal note'}
                  {e.status && ` · ${BILLING_REQUEST_STATUS_LABEL[e.status]}`}
                </span>
                <time dateTime={e.createdAt}>{formatDayTime(e.createdAt)}</time>
              </p>
              {e.body && <p className="mt-1 whitespace-pre-line">{e.body}</p>}
            </li>
          ))}
        </ol>
        {!final && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              act.mutate({ path: `requests/${r.id}/notes`, body: { body: note.trim(), internal } }, { onSuccess: () => setNote('') });
            }}
          >
            <Label htmlFor="br-note">{internal ? 'Internal note (only the Console sees it)' : 'Message to the client'}</Label>
            <textarea id="br-note" rows={2} className={textarea} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal only
              </label>
              <Button type="submit" size="sm" variant="outline" disabled={!note.trim() || act.isPending}>
                {internal ? 'Add note' : 'Send to client'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

function PaymentLine({ p, manage }: { p: BillingPaymentRow; manage: boolean }) {
  const act = useOp('POST');
  const [refund, setRefund] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <div className="rounded-md bg-muted/40 px-2.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {formatMoney(p.amountCents, p.currency)} · {p.channel ? PAYMENT_CHANNEL_LABEL[p.channel] : '—'} · {p.reference ?? '—'} · {formatDay(p.paidOn)}
          {p.verifiedBy && <span className="text-muted-foreground"> · verified by {p.verifiedBy}</span>}
          {p.failureReason && <span className="block text-xs text-critical">{p.failureReason}</span>}
        </span>
        <span className="flex items-center gap-2">
          <Badge tone={PAYMENT_TONE[p.status]}>{PAYMENT_STATE_LABEL[p.status]}</Badge>
          {manage && p.status === 'SUCCESSFUL' && (
            <Button size="sm" variant="ghost" onClick={() => setRefund(!refund)}>
              Refund
            </Button>
          )}
        </span>
      </div>
      {manage && p.status === 'UNDER_VERIFICATION' && (
        <div className="mt-2">
          <VerifyForm p={p} />
        </div>
      )}
      {refund && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate({ path: `payments/${p.id}/refund`, body: { reason } }, { onSuccess: () => setRefund(false) });
          }}
        >
          <div className="min-w-[16rem] flex-1 space-y-1">
            <Label htmlFor={`refund-${p.id}`}>Refund reason</Label>
            <Input id={`refund-${p.id}`} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <Button type="submit" variant="destructive" size="sm" disabled={reason.trim().length < 3}>
            Record refund
          </Button>
        </form>
      )}
      <ErrorText error={act.error} />
    </div>
  );
}

/** Money that arrived without the client reporting it (a cheque in the post, a transfer seen in the bank). */
function RecordPayment({ id, total }: { id: string; total: number | null }) {
  const act = useOp('POST');
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<PaymentChannel>('BANK_TRANSFER');
  const [reference, setReference] = useState('');
  const [receivedOn, setReceivedOn] = useState(today());
  const [amount, setAmount] = useState(total === null ? '' : String(total / 100));
  if (!open)
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Wallet aria-hidden /> Record a payment received
      </Button>
    );
  return (
    <form
      className="grid items-end gap-2 sm:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        act.mutate({ path: `requests/${id}/payments`, body: { channel, reference, receivedOn, amountCents: Math.round(Number(amount) * 100) } }, { onSuccess: () => setOpen(false) });
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="rp-ch">Paid by</Label>
        <select id="rp-ch" className={selectClass} value={channel} onChange={(e) => setChannel(e.target.value as PaymentChannel)}>
          {PAYMENT_CHANNELS.filter((c) => c !== 'GATEWAY').map((c) => (
            <option key={c} value={c}>
              {PAYMENT_CHANNEL_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="rp-ref">Reference</Label>
        <Input id="rp-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="rp-on">Received on</Label>
        <Input id="rp-on" type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="rp-amt">Amount</Label>
        <Input id="rp-amt" type="number" step="0.01" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div className="flex gap-2 sm:col-span-4">
        <Button type="submit" size="sm" disabled={reference.trim().length < 2 || act.isPending}>
          Record verified payment
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      <div className="sm:col-span-4">
        <ErrorText error={act.error} />
      </div>
    </form>
  );
}

type LineDraft = { label: string; quantity: string; unit: string };
type LimitDraft = { meter: string; period: UsagePeriod; limit: string };

/** Builds the quotation: priced lines, discount, tax, validity, and exactly what applying it will change. */
function QuotationBuilder({ r, onDone }: { r: OperatorBillingRequestDetail; onDone: () => void }) {
  const act = useOp('POST', onDone);
  const plans = useQuery({ queryKey: ['operator', 'plans'], queryFn: () => api<OperatorPlanRow[]>('/operator/plans') });
  const prev = r.quotation;
  const d = r.details;
  const [lines, setLines] = useState<LineDraft[]>(prev ? prev.lines.map((l) => ({ label: l.label, quantity: String(l.quantity), unit: String(l.unitCents / 100) })) : [{ label: r.title, quantity: '1', unit: '' }]);
  const [currency, setCurrency] = useState(prev?.currency ?? 'USD');
  const [discount, setDiscount] = useState(prev ? String(prev.discountCents / 100) : '0');
  const [taxRate, setTaxRate] = useState(prev ? String(prev.taxBasisPoints / 100) : '0');
  const [taxLabel, setTaxLabel] = useState(prev?.taxLabel ?? '');
  const [validUntil, setValidUntil] = useState(prev?.validUntil ?? new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10));
  const [dueDays, setDueDays] = useState(String(prev?.paymentDueDays ?? 7));
  const [notes, setNotes] = useState(prev?.notes ?? '');
  const ch = prev?.changes;
  const [planCode, setPlanCode] = useState(ch?.planCode ?? d.planCode ?? '');
  const [interval, setInterval] = useState<string>(ch?.interval ?? d.interval ?? '');
  const [periodMonths, setPeriodMonths] = useState(ch?.periodMonths ? String(ch.periodMonths) : r.kind === 'RENEWAL' ? '12' : '');
  const [seats, setSeats] = useState(ch?.seats ? String(ch.seats) : '');
  const [managers, setManagers] = useState(ch?.maxManagerWorkspaces != null ? String(ch.maxManagerWorkspaces) : d.extraManagerWorkspaces ? String((r.current.maxManagerWorkspaces ?? 0) + d.extraManagerWorkspaces) : '');
  const [executives, setExecutives] = useState(ch?.maxExecutiveWorkspaces != null ? String(ch.maxExecutiveWorkspaces) : d.extraExecutiveWorkspaces ? String((r.current.maxExecutiveWorkspaces ?? 0) + d.extraExecutiveWorkspaces) : '');
  const [features, setFeatures] = useState<string[]>(ch?.enableFeatures ?? d.features ?? []);
  const engineMeters = new Set<string>(USAGE_METER_DEFS.map((m) => m.key));
  const [limits, setLimits] = useState<LimitDraft[]>(
    ch?.limits?.map((l) => ({ meter: l.meter, period: l.period, limit: l.limit === null ? '' : String(l.limit) })) ??
      (d.limits ?? []).filter((l) => engineMeters.has(l.meter)).map((l) => ({ meter: l.meter, period: l.period, limit: String(l.requested) })),
  );
  useEffect(() => act.reset(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const cents = (v: string) => Math.round((Number(v) || 0) * 100);
  const body: QuotationInput = {
    lines: lines.filter((l) => l.label.trim()).map((l) => ({ label: l.label.trim(), quantity: Math.max(1, Math.round(Number(l.quantity) || 1)), unitCents: cents(l.unit) })),
    currency: currency.trim().toUpperCase(),
    discountCents: cents(discount),
    taxBasisPoints: Math.round((Number(taxRate) || 0) * 100),
    taxLabel: taxLabel.trim(),
    validUntil,
    paymentDueDays: Math.round(Number(dueDays) || 0),
    notes: notes.trim(),
    changes: {
      ...(planCode ? { planCode } : {}),
      ...(interval ? { interval: interval as 'MONTH' | 'YEAR' } : {}),
      ...(periodMonths ? { periodMonths: Math.round(Number(periodMonths)) } : {}),
      ...(seats ? { seats: Math.round(Number(seats)) } : {}),
      ...(managers !== '' ? { maxManagerWorkspaces: managers === 'unlimited' ? null : Math.round(Number(managers)) } : {}),
      ...(executives !== '' ? { maxExecutiveWorkspaces: executives === 'unlimited' ? null : Math.round(Number(executives)) } : {}),
      ...(features.length ? { enableFeatures: features as QuotationInput['changes']['enableFeatures'] } : {}),
      ...(limits.length ? { limits: limits.map((l) => ({ meter: l.meter, period: l.period, limit: l.limit.trim() === '' ? null : Math.round(Number(l.limit)) })) } : {}),
    },
  };
  const totals = quotationTotals(body);
  const money = (c: number) => formatMoney(c, /^[A-Z]{3}$/.test(body.currency) ? body.currency : 'USD');

  return (
    <form
      className="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4"
      data-quotation-builder
      onSubmit={(e) => {
        e.preventDefault();
        act.mutate({ path: `requests/${r.id}/quotation`, body });
      }}
    >
      <p className="font-semibold">{prev ? `Revise quotation (v${prev.version + 1})` : 'New quotation'}</p>
      <div className="space-y-2">
        {lines.map((l, i) => (
          <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_6rem_8rem_auto]">
            <div className="space-y-1">
              <Label htmlFor={`ql-label-${i}`}>Item</Label>
              <Input id={`ql-label-${i}`} value={l.label} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`ql-qty-${i}`}>Qty</Label>
              <Input id={`ql-qty-${i}`} type="number" min={1} value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`ql-unit-${i}`}>Unit price</Label>
              <Input id={`ql-unit-${i}`} type="number" step="0.01" min={0} value={l.unit} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} />
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label={`Remove item ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1}>
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => setLines([...lines, { label: '', quantity: '1', unit: '' }])}>
          <Plus aria-hidden /> Add item
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Field id="q-cur" label="Currency"><Input id="q-cur" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></Field>
        <Field id="q-disc" label="Discount"><Input id="q-disc" type="number" step="0.01" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
        <Field id="q-tax" label="Tax %"><Input id="q-tax" type="number" step="0.01" min={0} max={100} value={taxRate} onChange={(e) => setTaxRate(e.target.value)} /></Field>
        <Field id="q-taxl" label="Tax name"><Input id="q-taxl" value={taxLabel} placeholder="GST" onChange={(e) => setTaxLabel(e.target.value)} /></Field>
        <Field id="q-valid" label="Valid until"><Input id="q-valid" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>
        <Field id="q-due" label="Pay within (days)"><Input id="q-due" type="number" min={0} max={120} value={dueDays} onChange={(e) => setDueDays(e.target.value)} /></Field>
      </div>
      <p className="text-sm tabular" data-quotation-totals>
        Subtotal {money(totals.subtotalCents)} · discount {money(totals.discountCents)} · tax {money(totals.taxCents)} · <span className="font-semibold">total {money(totals.totalCents)}</span>
      </p>

      <fieldset className="space-y-2 rounded-lg border border-border bg-surface p-3">
        <legend className="px-1 text-sm font-medium">What applying it changes</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          <Field id="q-plan" label="Plan">
            <select id="q-plan" className={selectClass} value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
              <option value="">No change ({r.current.planName})</option>
              {(plans.data ?? []).map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="q-int" label="Billing cycle">
            <select id="q-int" className={selectClass} value={interval} onChange={(e) => setInterval(e.target.value)}>
              <option value="">No change</option>
              <option value="MONTH">Monthly</option>
              <option value="YEAR">Annual</option>
            </select>
          </Field>
          <Field id="q-months" label="Paid period (months)"><Input id="q-months" type="number" min={1} max={120} value={periodMonths} placeholder="No change" onChange={(e) => setPeriodMonths(e.target.value)} /></Field>
          <Field id="q-seats" label="Seats"><Input id="q-seats" type="number" min={1} value={seats} placeholder="No change" onChange={(e) => setSeats(e.target.value)} /></Field>
          <Field id="q-mgr" label="Manager Workspaces allowed"><Input id="q-mgr" value={managers} placeholder="No change, or 'unlimited'" onChange={(e) => setManagers(e.target.value)} /></Field>
          <Field id="q-exec" label="Executive Workspaces allowed"><Input id="q-exec" value={executives} placeholder="No change, or 'unlimited'" onChange={(e) => setExecutives(e.target.value)} /></Field>
        </div>
        {features.length > 0 && (
          <p className="text-sm">
            Turns on: {features.map((f) => FEATURE_BY_KEY[f as keyof typeof FEATURE_BY_KEY]?.label ?? f).join(', ')}{' '}
            <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setFeatures([])}>
              clear
            </button>
          </p>
        )}
        <div className="space-y-2">
          {limits.map((l, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_8rem_9rem_auto]">
              <Field id={`ql-m-${i}`} label="Limit">
                <select id={`ql-m-${i}`} className={selectClass} value={l.meter} onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, meter: e.target.value } : x)))}>
                  {USAGE_METER_DEFS.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id={`ql-p-${i}`} label="Period">
                <select id={`ql-p-${i}`} className={selectClass} value={l.period} onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, period: e.target.value as UsagePeriod } : x)))}>
                  <option value="day">Per day</option>
                  <option value="week">Per week</option>
                  <option value="month">Per month</option>
                  <option value="total">In total</option>
                </select>
              </Field>
              <Field id={`ql-v-${i}`} label="New limit"><Input id={`ql-v-${i}`} type="number" min={0} value={l.limit} placeholder="Empty = no limit" onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, limit: e.target.value } : x)))} /></Field>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove limit ${i + 1}`} onClick={() => setLimits(limits.filter((_, j) => j !== i))}>
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => setLimits([...limits, { meter: USAGE_METER_DEFS[0]!.key, period: 'day', limit: '' }])}>
            <Plus aria-hidden /> Add a limit change
          </Button>
        </div>
      </fieldset>
      <Field id="q-notes" label="Notes for the client">
        <textarea id="q-notes" rows={2} className={textarea} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <ErrorText error={act.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={act.isPending || !body.lines.length}>
          Share quotation with the client
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** The policies and payment methods every client sees on its Billing page. Nothing is shown until written here. */
function DeskSettings({ manage }: { manage: boolean }) {
  const q = useQuery({ queryKey: ['operator', 'billing', 'settings'], queryFn: () => api<{ policies: BillingPolicies; paymentMethods: PaymentMethodRow[] }>('/operator/billing/settings') });
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.error) return <ErrorText error={q.error} />;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <PoliciesForm key={`p-${q.dataUpdatedAt}`} policies={q.data.policies} manage={manage} />
      <MethodsForm key={`m-${q.dataUpdatedAt}`} methods={q.data.paymentMethods} manage={manage} />
    </div>
  );
}

function PoliciesForm({ policies, manage }: { policies: BillingPolicies; manage: boolean }) {
  const save = useOp('PUT');
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(policies.sections.map((s) => [s.key, s.body])));
  const [url, setUrl] = useState(policies.agreementUrl ?? '');
  return (
    <Card className="space-y-3 p-4" data-policies-form>
      <div>
        <p className="font-semibold">Billing policies</p>
        <p className="text-sm text-muted-foreground">Clients see only the sections written here, word for word. Leave a section empty to hide it.</p>
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ path: 'settings/policies', body: { sections: Object.fromEntries(Object.entries(text).filter(([, v]) => v.trim())), agreementUrl: url.trim() || null } });
        }}
      >
        {BILLING_POLICY_SECTIONS.map((s) => (
          <div key={s.key} className="space-y-1">
            <Label htmlFor={`pol-${s.key}`}>{s.title}</Label>
            <textarea id={`pol-${s.key}`} rows={2} className={textarea} value={text[s.key] ?? ''} disabled={!manage} onChange={(e) => setText({ ...text, [s.key]: e.target.value })} />
          </div>
        ))}
        <div className="space-y-1">
          <Label htmlFor="pol-url">Link to the subscription agreement (https)</Label>
          <Input id="pol-url" value={url} disabled={!manage} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <ErrorText error={save.error} />
        {manage && (
          <Button type="submit" disabled={save.isPending}>
            Save policies
          </Button>
        )}
        {save.isSuccess && <p role="status" className="text-sm text-success">Saved. Clients see the new text on their next visit.</p>}
        {policies.updatedAt && <p className="text-xs text-muted-foreground">Last saved {formatDayTime(policies.updatedAt)}</p>}
      </form>
    </Card>
  );
}

function MethodsForm({ methods, manage }: { methods: PaymentMethodRow[]; manage: boolean }) {
  const save = useOp('PUT');
  const [rows, setRows] = useState<PaymentMethodRow[]>(methods);
  return (
    <Card className="space-y-3 p-4" data-methods-form>
      <div>
        <p className="font-semibold">Payment methods</p>
        <p className="text-sm text-muted-foreground">How clients can pay, shown on their Billing page and with each invoice. Online payment is connected separately once a gateway is chosen.</p>
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ path: 'settings/payment-methods', body: { methods: rows } });
        }}
      >
        {rows.map((m, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-border p-3">
            <div className="grid items-end gap-2 sm:grid-cols-[1fr_10rem_auto_auto]">
              <Field id={`pm-l-${i}`} label="Name"><Input id={`pm-l-${i}`} value={m.label} disabled={!manage} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></Field>
              <Field id={`pm-c-${i}`} label="Type">
                <select id={`pm-c-${i}`} className={selectClass} value={m.channel} disabled={!manage} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, channel: e.target.value as PaymentChannel } : x)))}>
                  {PAYMENT_CHANNELS.filter((c) => c !== 'GATEWAY').map((c) => (
                    <option key={c} value={c}>
                      {PAYMENT_CHANNEL_LABEL[c]}
                    </option>
                  ))}
                </select>
              </Field>
              <label className="flex items-center gap-1.5 pb-2 text-sm">
                <input type="checkbox" checked={m.enabled} disabled={!manage} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))} /> Shown
              </label>
              {manage && (
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${m.label || 'method'}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  <Trash2 aria-hidden />
                </Button>
              )}
            </div>
            <Field id={`pm-d-${i}`} label="Details clients see (account, IFSC, UPI ID…)">
              <textarea id={`pm-d-${i}`} rows={3} className={textarea} value={m.details} disabled={!manage} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, details: e.target.value } : x)))} />
            </Field>
          </div>
        ))}
        {manage && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { id: `method-${Date.now().toString(36)}`, channel: 'BANK_TRANSFER', label: '', details: '', enabled: true }])}>
              <Plus aria-hidden /> Add a payment method
            </Button>
            <Button type="submit" size="sm" disabled={save.isPending}>
              Save payment methods
            </Button>
          </div>
        )}
        <ErrorText error={save.error} />
        {save.isSuccess && <p role="status" className="text-sm text-success">Saved.</p>}
      </form>
    </Card>
  );
}
