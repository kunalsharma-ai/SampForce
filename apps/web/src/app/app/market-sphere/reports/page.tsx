import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SphereReports } from '@/components/market-sphere/sections';
import { SphereShell } from '@/components/market-sphere/sphere-shell';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Market Intelligence Reports' };

export default function MarketSphereReportsPage() {
  return (
    <RequirePermission permission="contacts:read">
      <Suspense>
        <SphereShell>
          <SphereReports />
        </SphereShell>
      </Suspense>
    </RequirePermission>
  );
}
