import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SphereTargeting } from '@/components/market-sphere/sections';
import { SphereShell } from '@/components/market-sphere/sphere-shell';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Campaign Targeting' };

export default function MarketSphereTargetingPage() {
  return (
    <RequirePermission permission="contacts:read">
      <Suspense>
        <SphereShell>
          <SphereTargeting />
        </SphereShell>
      </Suspense>
    </RequirePermission>
  );
}
