import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Explorer } from '@/components/market-sphere/explorer';
import { SphereShell } from '@/components/market-sphere/sphere-shell';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Department Explorer' };

export default function MarketSphereDepartmentsPage() {
  return (
    <RequirePermission permission="contacts:read">
      <Suspense>
        <SphereShell>
          <Explorer start="department" />
        </SphereShell>
      </Suspense>
    </RequirePermission>
  );
}
