'use client';

import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { PersonDayPage } from '@/components/workpulse/report-pages';

/** A person's daily work status for a day (`?day=`), opened from the overview cards. */
export default function WorkPersonPage() {
  const { userId } = useParams<{ userId: string }>();
  return (
    <Suspense>
      <PersonDayPage userId={userId} />
    </Suspense>
  );
}
