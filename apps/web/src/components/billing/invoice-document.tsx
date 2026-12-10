'use client';

import type { BillingInvoiceDocument } from '@dealflow/types';
import { Badge, Button } from '@dealflow/ui';
import { Printer } from 'lucide-react';
import { INVOICE_STATUS } from '@/lib/billing';
import { formatDay, formatMoney, formatNumber } from '@/lib/billing-dashboard';
import { useT } from '@/lib/i18n';
import './billing.css';
import { PaymentBadge } from './parts';
import { channelLabel } from './requests';

/** An invoice or receipt as a document: who is billed, the lines, discount, tax, totals, payments and what is still owed. */
export function InvoiceDocumentView({ doc }: { doc: BillingInvoiceDocument }) {
  const t = useT();
  const status = INVOICE_STATUS[doc.status];
  const m = (c: number) => formatMoney(c, doc.currency);
  const paid = doc.status === 'PAID';
  return (
    <div className="space-y-3">
      <div className="bl-noprint flex justify-end">
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer aria-hidden /> {t('Print or save as PDF')}
        </Button>
      </div>
      <article className="bl-invoice space-y-6 rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8" data-invoice-document={doc.number ?? doc.id}>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{paid ? t('Receipt') : t('Invoice')}</p>
            <h2 className="text-2xl font-semibold tabular">{doc.number ?? '—'}</h2>
            <Badge tone={status.tone} className="mt-1">{t.maybe(status.label)}</Badge>
          </div>
          <div className="text-end text-sm">
            <p className="font-semibold">Sampledge</p>
            <p className="text-muted-foreground">SampForce</p>
          </div>
        </header>

        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('Billed to')}</p>
            <p className="mt-1 font-medium">{doc.billedTo.legalName ?? doc.billedTo.name}</p>
            {doc.billedTo.address.map((l, i) => (
              <p key={i} className="text-muted-foreground">{l}</p>
            ))}
            {doc.billedTo.email && <p className="text-muted-foreground">{doc.billedTo.email}</p>}
            {doc.billedTo.customerNumber && <p className="text-muted-foreground">{t('Customer ID')}: {doc.billedTo.customerNumber}</p>}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:text-end">
            <dt className="text-muted-foreground">{t('Issued')}</dt>
            <dd>{formatDay(doc.issuedAt)}</dd>
            <dt className="text-muted-foreground">{t('Due')}</dt>
            <dd>{formatDay(doc.dueAt)}</dd>
            {doc.periodStart && (
              <>
                <dt className="text-muted-foreground">{t('Billing period')}</dt>
                <dd>{formatDay(doc.periodStart)} – {formatDay(doc.periodEnd)}</dd>
              </>
            )}
            {doc.planName && (
              <>
                <dt className="text-muted-foreground">{t('Plan')}</dt>
                <dd>{doc.planName}</dd>
              </>
            )}
            {doc.requestNumber && (
              <>
                <dt className="text-muted-foreground">{t('Request')}</dt>
                <dd>{doc.requestNumber}</dd>
              </>
            )}
            {doc.paidAt && (
              <>
                <dt className="text-muted-foreground">{t('Paid on')}</dt>
                <dd>{formatDay(doc.paidAt)}</dd>
              </>
            )}
          </dl>
        </div>

        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 text-start font-medium">{t('Item')}</th>
                <th scope="col" className="py-2 text-end font-medium">{t('Qty')}</th>
                <th scope="col" className="py-2 text-end font-medium">{t('Unit price')}</th>
                <th scope="col" className="py-2 text-end font-medium">{t('Amount')}</th>
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((l, i) => (
                <tr key={i} className="border-b border-border/60">
                  <td className="py-2">{t.maybe(l.label)}</td>
                  <td className="py-2 text-end tabular">{formatNumber(l.quantity)}</td>
                  <td className="py-2 text-end tabular">{m(l.unitCents)}</td>
                  <td className="py-2 text-end tabular">{m(l.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="ms-auto grid w-full max-w-xs grid-cols-2 gap-y-1 text-sm" data-invoice-totals>
          <dt className="text-muted-foreground">{t('Subtotal')}</dt>
          <dd className="text-end tabular">{m(doc.subtotalCents)}</dd>
          {doc.discountCents > 0 && (
            <>
              <dt className="text-muted-foreground">{t('Discount')}</dt>
              <dd className="text-end tabular">− {m(doc.discountCents)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">{doc.taxLabel || t('Tax')}</dt>
          <dd className="text-end tabular">{m(doc.taxCents)}</dd>
          <dt className="border-t border-border pt-1 font-semibold">{t('Total')}</dt>
          <dd className="border-t border-border pt-1 text-end font-semibold tabular">{m(doc.totalCents)}</dd>
          <dt className="text-muted-foreground">{t('Paid')}</dt>
          <dd className="text-end tabular">{m(doc.amountPaidCents)}</dd>
          <dt className="font-semibold">{t('Outstanding')}</dt>
          <dd className="text-end font-semibold tabular" data-invoice-outstanding>{m(doc.outstandingCents)}</dd>
        </dl>

        {doc.payments.length > 0 && (
          <section className="text-sm">
            <p className="font-medium">{t('Payments')}</p>
            <ul className="mt-1 divide-y divide-border">
              {doc.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span>
                    {formatDay(p.paidOn ?? p.createdAt)} · {p.channel ? channelLabel(t, p.channel) : '—'} · {p.reference ?? '—'}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="tabular">{m(p.amountCents)}</span>
                    <PaymentBadge status={p.status} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="text-xs text-muted-foreground">{t('A payment counts towards this invoice only once the Sampledge billing team has verified it.')}</p>
      </article>
    </div>
  );
}
