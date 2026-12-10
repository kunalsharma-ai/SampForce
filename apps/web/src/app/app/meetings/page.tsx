import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MeetingsHub } from '@/components/meeting-center/hub';

export const metadata: Metadata = { title: 'Meetings' };

/** Meetings (ADR 0146): dashboard, calendar and lists on the meeting record shared with Client Workspace and SampConnect. */
export default function MeetingsPage() {
  return (
    <Suspense>
      <MeetingsHub />
    </Suspense>
  );
}
