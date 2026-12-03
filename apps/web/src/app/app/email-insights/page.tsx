import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { RequirePermission } from '@/components/require-permission';
import { EmailInsightsWorkspace } from './email-insights-workspace';

export const metadata: Metadata = { title: 'Email Insights' };

export default function EmailInsightsPage() {
  return (
    <div className="max-w-[1500px]">
      <PageHeader
        title="Email Insights"
        description="Every email you sent and what happened to it: delivered, opened, clicked, replied or bounced, by company, by employee and by campaign, with exact dates and times."
      />
      <RequirePermission permission="contacts:read">
        <Suspense>
          <EmailInsightsWorkspace />
        </Suspense>
      </RequirePermission>
    </div>
  );
}
