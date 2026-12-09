'use client';

import type { BillingInvoiceDocument } from '@dealflow/types';
import { Skeleton } from '@dealflow/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { InvoiceDocumentView } from '@/components/billing/invoice-document';
import { ConsoleDenied, ConsoleLoading } from '@/components/console/console-states';
import { PageHeader } from '@/components/page-header';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { can, useOperator } from '../../../../operator-shell';

/** A client's invoice as the client sees it, for the billing team to check or print (ADR 0143). */
export default function ConsoleInvoicePage() {
  const { tenantId, id } = useParams<{ tenantId: string; id: string }>();
  const me = useOperator();
  const allowed = !!me.data && can(me.data, 'billing.view');
  const doc = useQuery({ enabled: allowed, queryKey: ['operator', 'billing', 'invoice', id], queryFn: () => api<BillingInvoiceDocument>(`/operator/billing/clients/${tenantId}/invoices/${id}`) });
  if (!me.data) return <ConsoleLoading label="Loading" />;
  if (!allowed) return <ConsoleDenied what="invoices" />;
  return (
    <div className="max-w-4xl">
      <Link href="/operator/billing" className="bl-noprint mb-3 inline-block text-sm text-primary hover:underline">
        Back to billing requests
      </Link>
      <PageHeader title={doc.data?.number ? `Invoice ${doc.data.number}` : 'Invoice'} />
      {doc.isPending ? <Skeleton className="h-96" /> : doc.error ? <ErrorText error={doc.error} /> : <InvoiceDocumentView doc={doc.data} />}
    </div>
  );
}
