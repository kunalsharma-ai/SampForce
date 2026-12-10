import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MasterManager } from '@/components/master-data/master-manager';
import { PageHeader } from '@/components/page-header';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Master Data' };

export default function MasterDataManagePage() {
  return (
    <div className="max-w-7xl">
      <PageHeader title="Manage master data" description="The values behind every dropdown of the company and employee forms. Anything added here is offered to everyone in your workspace at once." />
      <RequirePermission permission="companies:read">
        <Suspense>
          <MasterManager />
        </Suspense>
      </RequirePermission>
    </div>
  );
}
