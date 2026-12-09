'use client';

import type { BillingDashboard, InvoiceRow } from '@dealflow/types';
import { Badge, Button, Skeleton } from '@dealflow/ui';
import { Banknote, FileText, Receipt, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorText } from '@/components/revenue/tabs';
import { INVOICE_STATUS } from '@/lib/billing';
import { formatDay, formatMoney, useAllInvoices, useBillingPayments } from '@/lib/billing-dashboard';
import { useT } from '@/lib/i18n';
import { PaymentBadge, Tile } from './parts';
import { channelLabel, PaymentForm } from './requests';

/** What is owed, how to pay it, every payment and every invoice. */
export function PaymentsAndInvoices({ d }: { d: BillingDashboard }) {
  const t = useT();
  const invoices = useAllInvoices();
  const payments = useBillingPayments();
  const [paying, setPaying] = useState<string | null>(null);
  const paid = (payments.data ?? []).filter((p) => p.status === 'SUCCESSFUL').reduce((s, p) => s + p.amountCents, 0);
  const verifying = (payments.data ?? []).filter((p) => p.status === 'UNDER_VERIFICATION');
  const taxes = (invoices.data ?? []).filter((i) => i.status === 'PAID' || i.status === 'OPEN').reduce((s, i) => s + i.taxCents, 0);
  const cur = d.outstanding.currency;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile tone={d.outstanding.totalCents > 0 ? 'amber' : 'emerald'} icon={<Wallet className="size-3.5" aria-hidden />} label={t('Outstanding')} value={formatMoney(d.outstanding.totalCents, cur)} hint={d.outstanding.nextDueAt ? t('due {date}', { date: formatDay(d.outstanding.nextDueAt) }) : t('Nothing to pay')} />
        <Tile tone="sky" icon={<Receipt className="size-3.5" aria-hidden />} label={t('Open invoices')} value={d.outstanding.openInvoices} />
        <Tile tone="emerald" icon={<Banknote className="size-3.5" aria-hidden />} label={t('Verified payments')} value={formatMoney(paid, cur)} hint={verifying.length ? t('{count} being verified', { count: verifying.length }) : undefined} />
        <Tile tone="indigo" icon={<FileText className="size-3.5" aria-hidden />} label={t('Taxes invoiced')} value={formatMoney(taxes, cur)} />
      </div>

      {d.paymentMethods.length > 0 && (
        <div className="rounded-xl border border-border bg-surface p-4" data-payment-methods>
          <p className="font-medium">{t('How to pay')}</p>
          <p className="text-xs text-muted-foreground">{t('Set by Sampledge. Online payment is not connected yet; after paying, submit the transaction reference so the billing team can verify it.')}</p>
          <ul className="mt-3 grid gap-2 md:grid-cols-2">
            {d.paymentMethods.map((m) => (
              <li key={m.id} className="rounded-lg bg-muted/40 p-3 text-sm">
                <p className="font-medium">
                  {m.label} <span className="font-normal text-muted-foreground">· {channelLabel(t, m.channel)}</span>
                </p>
                <p className="mt-1 whitespace-pre-line text-muted-foreground">{m.details}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="relative overflow-x-auto rounded-xl border border-border bg-surface" data-billing-invoices>
        <table className="w-full min-w-[760px] text-sm">
          <caption className="px-3 pt-3 text-start font-medium">{t('Invoices and receipts')}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Invoice')}</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Issued')}</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Due')}</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Status')}</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">{t('Total')}</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">{t('Outstanding')}</th>
              <th scope="col" className="px-3 py-2"><span className="sr-only">{t('Actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {invoices.isPending ? (
              <tr><td colSpan={7} className="p-3"><Skeleton className="h-10" /></td></tr>
            ) : invoices.error ? (
              <tr><td colSpan={7} className="p-3"><ErrorText error={invoices.error} /></td></tr>
            ) : !invoices.data.length ? (
              <tr><td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">{t('No invoices yet.')}</td></tr>
            ) : (
              invoices.data.map((i) => <InvoiceLine key={i.id} i={i} d={d} paying={paying === i.id} onPay={() => setPaying(paying === i.id ? null : i.id)} />)
            )}
          </tbody>
        </table>
      </div>

      <div className="relative overflow-x-auto rounded-xl border border-border bg-surface" data-billing-payments>
        <table className="w-full min-w-[720px] text-sm">
          <caption className="px-3 pt-3 text-start font-medium">{t('Payment history')}</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Paid on')}</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Paid by')}</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Reference')}</th>
              <th scope="col" className="px-3 py-2 text-start font-medium">{t('Status')}</th>
              <th scope="col" className="px-3 py-2 text-end font-medium">{t('Amount')}</th>
            </tr>
          </thead>
          <tbody>
            {payments.isPending ? (
              <tr><td colSpan={5} className="p-3"><Skeleton className="h-10" /></td></tr>
            ) : !payments.data?.length ? (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">{t('No payments yet.')}</td></tr>
            ) : (
              payments.data.map((p) => (
                <tr key={p.id} className="border-t border-border" data-payment={p.status}>
                  <td className="px-3 py-2.5">{formatDay(p.paidOn ?? p.createdAt)}</td>
                  <td className="px-3 py-2.5">{p.channel ? channelLabel(t, p.channel) : '—'}</td>
                  <td className="px-3 py-2.5">
                    {p.reference ?? '—'}
                    {p.failureReason && <span className="block text-xs text-critical">{p.failureReason}</span>}
                  </td>
                  <td className="px-3 py-2.5"><PaymentBadge status={p.status} /></td>
                  <td className="px-3 py-2.5 text-end tabular">{formatMoney(p.amountCents, p.currency)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InvoiceLine({ i, d, paying, onPay }: { i: InvoiceRow; d: BillingDashboard; paying: boolean; onPay: () => void }) {
  const t = useT();
  const outstanding = i.status === 'OPEN' ? i.totalCents - i.amountPaidCents : 0;
  const ours = (i.provider as string) === 'OFFLINE' || (i.provider as string) === 'QUOTATION';
  const status = INVOICE_STATUS[i.status];
  return (
    <>
      <tr className="border-t border-border" data-invoice={i.number ?? i.id}>
        <td className="px-3 py-2.5 font-medium">{i.number ?? '—'}</td>
        <td className="px-3 py-2.5 text-muted-foreground">{formatDay(i.issuedAt)}</td>
        <td className="px-3 py-2.5 text-muted-foreground">{formatDay(i.dueAt)}</td>
        <td className="px-3 py-2.5"><Badge tone={status.tone}>{t.maybe(status.label)}</Badge></td>
        <td className="px-3 py-2.5 text-end tabular">{formatMoney(i.totalCents, i.currency)}</td>
        <td className="px-3 py-2.5 text-end tabular">{formatMoney(outstanding, i.currency)}</td>
        <td className="px-3 py-2.5 text-end">
          <div className="flex justify-end gap-2">
            {ours ? (
              <Link href={`/app/billing/invoices/${i.id}`} className="text-primary underline-offset-2 hover:underline">
                {i.status === 'PAID' ? t('Receipt') : t('View')}
                <span className="sr-only"> {i.number}</span>
              </Link>
            ) : (
              (i.hostedUrl ?? i.pdfUrl) && (
                <a href={(i.hostedUrl ?? i.pdfUrl)!} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">
                  {t('View')}
                </a>
              )
            )}
            {ours && outstanding > 0 && d.canManage && (
              <Button size="sm" variant="outline" onClick={onPay} aria-expanded={paying}>
                {t('I have paid')}
              </Button>
            )}
          </div>
        </td>
      </tr>
      {paying && (
        <tr>
          <td colSpan={7} className="px-3 pb-3">
            <PaymentForm invoiceId={i.id} d={d} amountCents={outstanding} currency={i.currency} />
          </td>
        </tr>
      )}
    </>
  );
}
