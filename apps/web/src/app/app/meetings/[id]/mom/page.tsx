import type { Metadata } from 'next';
import { MomEditor } from '@/components/meeting-center/mom-editor';

export const metadata: Metadata = { title: 'Minutes of meeting' };

export default async function MeetingMomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MomEditor meetingId={id} />;
}
