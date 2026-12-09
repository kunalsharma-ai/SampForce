import type { Metadata } from 'next';
import { Suspense } from 'react';
import { EmailCampaignsWorkspace } from '@/components/email-campaigns/workspace';
import { PageHeader } from '@/components/page-header';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Campaigns' };

export default function CampaignsPage() {
  return (
    <div className="max-w-7xl">
      <PageHeader
        title="Campaigns"
        description="Email campaigns in batches: pick companies or people, split them into batches, set the gap between emails and between batches, and SampForce sends them one by one through SMTP or your Outlook. Attribution of contacts, deals and revenue is under Attribution."
      />
      <RequirePermission permission="marketing:read">
        <Suspense>
          <EmailCampaignsWorkspace />
        </Suspense>
      </RequirePermission>
    </div>
  );
}
