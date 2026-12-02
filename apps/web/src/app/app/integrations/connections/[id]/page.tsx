'use client';

import { useParams } from 'next/navigation';
import { ConnectionDetailView } from '../../connection-detail';

/** One saved connection on its own page (links from activity logs and e-mails still land here). */
export default function ConnectionDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <ConnectionDetailView id={id} />;
}
