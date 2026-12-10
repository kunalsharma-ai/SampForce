'use client';

import { Button } from '@dealflow/ui';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ErrorText } from '@/components/revenue/tabs';
import { usePersonWorkDay, useWorkOverview, useWorkReport } from '@/lib/workpulse';
import { ReportLoading, ReportView } from './report';

function Back() {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href="/app/workpulse">
        <ArrowLeft className="me-1.5 size-4 rtl:rotate-180" aria-hidden />
        WorkPulse
      </Link>
    </Button>
  );
}

export function ReportPage({ id }: { id: string }) {
  const q = useWorkReport(id);
  return (
    <div className="max-w-6xl">
      {q.isPending ? <ReportLoading /> : q.error ? <ErrorText error={q.error} /> : <ReportView r={q.data} back={<Back />} />}
    </div>
  );
}

export function PersonDayPage({ userId }: { userId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const day = params.get('day');
  const q = usePersonWorkDay(userId, day);
  const today = useWorkOverview(null).data?.today;
  return (
    <div className="max-w-6xl">
      {q.isPending ? (
        <ReportLoading />
      ) : q.error ? (
        <ErrorText error={q.error} />
      ) : (
        <ReportView key={q.data.header.day} r={q.data} back={<Back />} today={today ?? q.data.header.day} onDay={(d) => router.replace(`/app/workpulse/people/${userId}${d ? `?day=${d}` : ''}`)} />
      )}
    </div>
  );
}
