import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { IntegrationsTabs } from './integrations-tabs';

export const metadata: Metadata = { title: 'API & Integrations' };

/**
 * API & Integrations (ADR 0104, simplified by ADR 0105). Four tabs: the organisation's integrations (Connected,
 * Available, Not in your plan), each person's own mailbox and calendar, workspace apps and own servers, and the
 * developer tools (API keys, webhooks, browser extension).
 */
export default function IntegrationsPage() {
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title="API & Integrations" description="Connect the tools your organisation uses. SampForce decides which integrations your plan includes; your Super Workspace admin connects them here." />
      <Suspense>
        <IntegrationsTabs />
      </Suspense>
    </div>
  );
}
