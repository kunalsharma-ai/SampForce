'use client';

import { useParams } from 'next/navigation';
import { ReportPage } from '@/components/workpulse/report-pages';

/** One daily work status by its id: the link in submission, review and reminder notifications. */
export default function WorkReportPage() {
  const { id } = useParams<{ id: string }>();
  return <ReportPage id={id} />;
}
