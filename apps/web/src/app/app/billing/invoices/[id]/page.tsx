'use client';

import { Skeleton } from '@dealflow/ui';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { InvoiceDocumentView } from '@/components/billing/invoice-document';
import { PageHeader } from '@/components/page-header';
import { RequirePermission } from '@/components/require-permission';
import { ErrorText } from '@/components/revenue/tabs';
import { useInvoiceDocument } from '@/lib/billing-dashboard';
import { useT } from '@/lib/i18n';

/** One invoice or receipt from Sampledge, ready to print or save as PDF (ADR 0143). */
export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const t = useT();
  const doc = useInvoiceDocument(id);
  return (
    <div className="max-w-4xl">
      <Link href="/app/billing#payments" className="bl-noprint mb-3 inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('Back to billing')}
      </Link>
      <PageHeader title={doc.data?.number ? t('Invoice {number}', { number: doc.data.number }) : t('Invoice')} />
      <RequirePermission permission="billing:read">
        {doc.isPending ? <Skeleton className="h-96" /> : doc.error ? <ErrorText error={doc.error} /> : <InvoiceDocumentView doc={doc.data} />}
      </RequirePermission>
    </div>
  );
}
