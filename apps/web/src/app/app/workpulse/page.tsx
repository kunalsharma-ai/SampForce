import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { WorkPulseTabs } from '@/components/workpulse/workpulse-tabs';

export const metadata: Metadata = { title: 'WorkPulse' };

export default function WorkPulsePage() {
  return (
    <div className="max-w-7xl">
      <PageHeader title="WorkPulse – Daily Work Status" description="Record each day’s work, submit it to your manager, and review your team’s daily status." />
      <Suspense>
        <WorkPulseTabs />
      </Suspense>
    </div>
  );
}
