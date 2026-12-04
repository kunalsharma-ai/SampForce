import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CompanyDiscoveryWorkspace } from '@/components/company-discovery/discovery-workspace';
import { PageHeader } from '@/components/page-header';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Company Discovery' };

export default function CompanyDiscoveryPage() {
  return (
    <div className="max-w-7xl">
      <PageHeader
        title="Company Discovery"
        description="Fresh companies that are not in your CRM yet, found from free public sources by your own industries, services, places and keywords. Convert the right ones into companies, 20 at a time."
      />
      <RequirePermission permission="companies:read">
        <Suspense>
          <CompanyDiscoveryWorkspace />
        </Suspense>
      </RequirePermission>
    </div>
  );
}
