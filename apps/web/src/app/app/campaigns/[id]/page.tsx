import type { Metadata } from 'next';
import { CampaignDetailView } from '@/components/email-campaigns/campaign-detail';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Campaign' };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div className="max-w-7xl">
      <RequirePermission permission="marketing:read">
        <CampaignDetailView id={id} />
      </RequirePermission>
    </div>
  );
}
