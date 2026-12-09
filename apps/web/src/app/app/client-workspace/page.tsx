import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ClientWorkspaceHub } from '@/components/client-workspace/hub';

export const metadata: Metadata = { title: 'Client Workspace' };

/** Client Workspace (ADR 0134): client sign-ins, their activity, comments, chat, meetings and the booking calendar. */
export default function ClientWorkspacePage() {
  return (
    <div className="max-w-7xl">
      <Suspense>
        <ClientWorkspaceHub />
      </Suspense>
    </div>
  );
}
