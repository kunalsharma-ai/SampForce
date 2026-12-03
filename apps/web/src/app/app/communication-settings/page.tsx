import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { CommunicationSettings } from './communication-settings';

export const metadata: Metadata = { title: 'Communication Settings' };

/**
 * Communication Settings (ADR 0116): every SMTP and IMAP connection of the organisation, the email accounts built from
 * them, which workspaces and people may use each one and with what permissions, health and activity. Open to everyone
 * signed in; the server decides what each person sees and may change.
 */
export default function CommunicationSettingsPage() {
  return (
    <div className="max-w-7xl space-y-6">
      <PageHeader
        title="Communication Settings"
        description="All your email sending (SMTP) and receiving (IMAP) in one place: connect shared mailboxes once, choose which workspaces and people may use each, and exactly what they may do."
      />
      <Suspense>
        <CommunicationSettings />
      </Suspense>
    </div>
  );
}
