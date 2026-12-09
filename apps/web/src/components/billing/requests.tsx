'use client';

import { type BillingDashboard, type BillingRequestDetail, type BillingRequestRow, PAYMENT_CHANNELS, type PaymentChannel } from '@dealflow/types';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label, Skeleton } from '@dealflow/ui';
import { FileText, Inbox } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText } from '@/components/revenue/tabs';
import { formatDay, formatMoney, useBillingRequest, useBillingRequestAction, useBillingRequests, useSubmitPayment } from '@/lib/billing-dashboard';
import { type Translator, useT } from '@/lib/i18n';
import { PaymentBadge, StatusBadge } from './parts';
import { kindLabel } from './request-dialog';
import { QuotationView, RequestTimeline, RequestTracker } from './request-parts';

const textarea = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function channelLabel(t: Translator, c: PaymentChannel): string {
  return { BANK_TRANSFER: t('Bank transfer'), UPI: t('UPI'), CARD: t('Card'), CHEQUE: t('Cheque'), CASH: t('Cash'), WALLET: t('Wallet'), GATEWAY: t('Online payment'), OTHER: t('Other') }[c];
}

/** Every request this company sent to Sampledge, open ones first, with where each one stands. */
export function RequestsPanel({ onOpen, onNew, canManage }: { onOpen: (id: string) => void; onNew: () => void; canManage: boolean }) {
  const t = useT();
  const list = useBillingRequests();
  if (list.isPending) return <Skeleton className="h-32" />;
  if (list.error) return <ErrorText error={list.error} />;
  const rows = list.data;
  if (!rows.length) {
    return (
      <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground" data-billing-requests="empty">
        <Inbox className="size-8" aria-hidden />
        <p>{t('No requests yet. Ask for an upgrade, a higher limit, more workspaces or a feature and follow it here.')}</p>
        {canManage && <Button size="sm" onClick={onNew}>{t('New request')}</Button>}
      </div>
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-xl border border-border bg-surface" data-billing-requests>
      <table className="w-full min-w-[720px] text-sm">
        <caption className="sr-only">{t('Requests to Sampledge')}</caption>
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-medium">{t('Request')}</th>
            <th scope="col" className="px-3 py-2 text-start font-medium">{t('Type')}</th>
            <th scope="col" className="px-3 py-2 text-start font-medium">{t('Status')}</th>
            <th scope="col" className="px-3 py-2 text-start font-medium">{t('Payment')}</th>
            <th scope="col" className="px-3 py-2 text-end font-medium">{t('Amount')}</th>
            <th scope="col" className="px-3 py-2 text-start font-medium">{t('Updated')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r: BillingRequestRow) => (
            <tr key={r.id} className="border-t border-border hover:bg-muted/30" data-request={r.number}>
              <td className="px-3 py-2.5">
                <button type="button" className="text-start font-medium text-primary underline-offset-2 hover:underline" onClick={() => onOpen(r.id)}>
                  {r.number}
                </button>
                <span className="block max-w-[16rem] truncate text-xs text-muted-foreground">{r.title}</span>
              </td>
              <td className="px-3 py-2.5">{kindLabel(t, r.kind)}</td>
              <td className="px-3 py-2.5"><StatusBadge status={r.status} /></td>
              <td className="px-3 py-2.5"><PaymentBadge status={r.paymentStatus} /></td>
              <td className="px-3 py-2.5 text-end tabular">{r.totalCents === null ? '—' : formatMoney(r.totalCents, r.currency ?? 'USD')}</td>
              <td className="px-3 py-2.5 text-muted-foreground">{formatDay(r.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One request: tracker, quotation (accept or ask for changes), payment, messages and history. */
export function RequestDetailDialog({ id, d, onClose }: { id: string | null; d: BillingDashboard; onClose: () => void }) {
  const t = useT();
  const q = useBillingRequest(id);
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4%] flex max-h-[92dvh] max-w-3xl flex-col overflow-hidden p-0">
        <div className="shrink-0 space-y-1 border-b border-border px-5 py-4 pe-12">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {q.data ? (
              <>
                <span>{q.data.number}</span>
                <StatusBadge status={q.data.status} />
              </>
            ) : (
              t('Request')
            )}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{q.data ? q.data.title : t('Loading…')}</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {q.isPending ? <Skeleton className="h-48" /> : q.error ? <ErrorText error={q.error} /> : <RequestBody r={q.data} d={d} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RequestBody({ r, d }: { r: BillingRequestDetail; d: BillingDashboard }) {
  const t = useT();
  const act = useBillingRequestAction(r.id);
  const [message, setMessage] = useState('');
  const [changes, setChanges] = useState<string | null>(null);
  const [withdraw, setWithdraw] = useState(false);
  const quoteOpen = r.status === 'QUOTATION_SHARED' || r.status === 'AWAITING_CUSTOMER_APPROVAL';
  const final = r.status === 'COMPLETED' || r.status === 'REJECTED' || r.status === 'WITHDRAWN';
  const verifying = r.payments.some((p) => p.status === 'UNDER_VERIFICATION' || p.status === 'SUCCESSFUL');

  // Opening a freshly shared quotation tells Sampledge it was seen (the status moves to "Awaiting your approval").
  useEffect(() => {
    if (r.status === 'QUOTATION_SHARED' && d.canManage) act.mutate({ path: 'quotation/seen' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.id, r.status]);

  return (
    <>
      <RequestTracker status={r.status} />
      {r.rejectionReason && (
        <p className="rounded-lg border border-critical/40 bg-critical/5 p-3 text-sm">
          <span className="font-medium">{t('Reason given by Sampledge:')}</span> {r.rejectionReason}
        </p>
      )}
      {r.appliedChanges.length > 0 && (
        <div className="rounded-lg border border-success/40 bg-success/5 p-3 text-sm" data-applied-changes>
          <p className="font-medium">{t('Applied to your subscription')}</p>
          <ul className="mt-1 list-disc ps-5 text-muted-foreground">
            {r.appliedChanges.map((c, i) => (
              <li key={i}>{t.maybe(c)}</li>
            ))}
          </ul>
        </div>
      )}

      {r.quotation ? (
        <section className="space-y-3" aria-label={t('Quotation')}>
          <QuotationView q={r.quotation} />
          {quoteOpen && d.canManage && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => act.mutate({ path: 'quotation/accept' })} disabled={act.isPending}>
                {t('Accept quotation')}
              </Button>
              <Button variant="outline" onClick={() => setChanges(changes === null ? '' : null)}>
                {t('Ask for changes')}
              </Button>
            </div>
          )}
          {changes !== null && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                act.mutate({ path: 'quotation/changes', body: { reason: changes.trim() } }, { onSuccess: () => setChanges(null) });
              }}
            >
              <Label htmlFor="br-changes">{t('What should change?')}</Label>
              <textarea id="br-changes" rows={3} className={textarea} value={changes} onChange={(e) => setChanges(e.target.value)} maxLength={1000} />
              <Button size="sm" type="submit" disabled={changes.trim().length < 3 || act.isPending}>
                {t('Send to Sampledge')}
              </Button>
            </form>
          )}
        </section>
      ) : (
        !final && <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">{t('The Sampledge billing team is preparing a quotation. You get a notification when it is ready.')}</p>
      )}

      {r.invoiceId && (
        <section className="space-y-3 rounded-xl border border-border p-4" aria-label={t('Payment')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 font-medium">
              {t('Payment')} <PaymentBadge status={r.paymentStatus} />
            </p>
            <Link href={`/app/billing/invoices/${r.invoiceId}`} className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline">
              <FileText className="size-4" aria-hidden /> {t('Invoice {number}', { number: r.invoiceNumber ?? '' })}
            </Link>
          </div>
          {r.payments.filter((p) => p.status !== 'REQUESTED').length > 0 && (
            <ul className="space-y-1 text-sm">
              {r.payments
                .filter((p) => p.status !== 'REQUESTED')
                .map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
                    <span>
                      {formatMoney(p.amountCents, p.currency)} · {p.channel ? channelLabel(t, p.channel) : '—'} · {p.reference ?? '—'}
                      {p.failureReason && <span className="block text-xs text-critical">{p.failureReason}</span>}
                    </span>
                    <PaymentBadge status={p.status} />
                  </li>
                ))}
            </ul>
          )}
          {r.status === 'PAYMENT_PENDING' && d.canManage && <PaymentForm invoiceId={r.invoiceId} d={d} amountCents={r.totalCents} currency={r.currency ?? 'USD'} />}
        </section>
      )}

      <section className="space-y-2" aria-label={t('Messages and history')}>
        <p className="font-medium">{t('Messages and history')}</p>
        <RequestTimeline events={r.events} />
        {!final && d.canManage && (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              act.mutate({ path: 'messages', body: { body: message.trim() } }, { onSuccess: () => setMessage('') });
            }}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <Label htmlFor="br-msg">{t('Message to Sampledge')}</Label>
              <textarea id="br-msg" rows={2} className={textarea} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} />
            </div>
            <Button type="submit" variant="outline" disabled={!message.trim() || act.isPending}>
              {t('Send')}
            </Button>
          </form>
        )}
      </section>
      <ErrorText error={act.error} />

      {!final && d.canManage && !verifying && (
        <div className="border-t border-border pt-3">
          {withdraw ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>{t('Withdraw this request? Its invoice is cancelled.')}</span>
              <Button size="sm" variant="destructive" onClick={() => act.mutate({ path: 'withdraw', body: { reason: '' } })} disabled={act.isPending}>
                {t('Withdraw')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setWithdraw(false)}>
                {t('Keep it')}
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setWithdraw(true)}>
              {t('Withdraw request')}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

/** "I have paid": recorded as under verification until the Sampledge billing team confirms the money arrived. */
export function PaymentForm({ invoiceId, d, amountCents, currency, onDone }: { invoiceId: string; d: BillingDashboard; amountCents: number | null; currency: string; onDone?: () => void }) {
  const t = useT();
  const submit = useSubmitPayment(invoiceId);
  const methods = d.paymentMethods.filter((m) => m.enabled);
  const [channel, setChannel] = useState<PaymentChannel>(methods[0]?.channel ?? 'BANK_TRANSFER');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const method = methods.find((m) => m.channel === channel);
  return (
    <form
      className="space-y-3 rounded-lg bg-muted/30 p-3"
      data-payment-form
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate({ channel: channel as Exclude<PaymentChannel, 'GATEWAY'>, reference: reference.trim(), paidOn, note: note.trim(), ...(amountCents !== null ? { amountCents } : {}) }, { onSuccess: () => onDone?.() });
      }}
    >
      <p className="text-sm font-medium">{t('Tell Sampledge you have paid {amount}', { amount: formatMoney(amountCents, currency) })}</p>
      {method && <p className="whitespace-pre-line rounded-md border border-border bg-surface p-2.5 text-sm">{method.details}</p>}
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={`pay-ch-${invoiceId}`}>{t('Paid by')}</Label>
          <Select id={`pay-ch-${invoiceId}`} value={channel} onChange={(e) => setChannel(e.target.value as PaymentChannel)}>
            {(methods.length ? [...new Set(methods.map((m) => m.channel))] : PAYMENT_CHANNELS.filter((c) => c !== 'GATEWAY')).map((c) => (
              <option key={c} value={c}>
                {channelLabel(t, c)}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`pay-ref-${invoiceId}`}>{t('Transaction reference')}</Label>
          <Input id={`pay-ref-${invoiceId}`} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`pay-on-${invoiceId}`}>{t('Paid on')}</Label>
          <Input id={`pay-on-${invoiceId}`} type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`pay-note-${invoiceId}`}>{t('Note (optional)')}</Label>
        <Input id={`pay-note-${invoiceId}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
      </div>
      <p className="text-xs text-muted-foreground">{t('The payment shows as under verification until the Sampledge billing team confirms the money arrived.')}</p>
      <ErrorText error={submit.error} />
      <Button type="submit" size="sm" disabled={reference.trim().length < 2 || submit.isPending}>
        {t('Submit payment details')}
      </Button>
      {submit.isSuccess && <p role="status" className="text-sm text-success">{t('Sent. Sampledge will verify it.')}</p>}
    </form>
  );
}
