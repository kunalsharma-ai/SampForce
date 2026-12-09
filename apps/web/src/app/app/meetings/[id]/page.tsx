import type { Metadata } from 'next';
import { MeetingDetailView } from '@/components/meeting-center/meeting-detail';

export const metadata: Metadata = { title: 'Meeting' };

export default async function MeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MeetingDetailView id={id} />;
}
