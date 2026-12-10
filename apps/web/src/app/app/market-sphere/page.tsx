import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SphereDashboard } from '@/components/market-sphere/dashboard';
import { SphereShell } from '@/components/market-sphere/sphere-shell';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'MarketSphere' };

export default function MarketSphereDashboardPage() {
  return (
    <RequirePermission permission="contacts:read">
      <Suspense>
        <SphereShell>
          <SphereDashboard />
        </SphereShell>
      </Suspense>
    </RequirePermission>
  );
}
