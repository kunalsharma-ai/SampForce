import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { MailConnect } from './mail-connect';

export const metadata: Metadata = { title: 'Mail settings' };

export default function MailConnectPage() {
  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Connect your mailbox"
        description="Read, write and answer all your email in SampForce. Pick your email provider, sign in, and SampForce checks both servers before saving."
      />
      <Suspense>
        <MailConnect />
      </Suspense>
    </div>
  );
}
