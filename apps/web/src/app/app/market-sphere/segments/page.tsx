import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SphereSegments } from '@/components/market-sphere/sections';
import { SphereShell } from '@/components/market-sphere/sphere-shell';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Saved Segments' };

export default function MarketSphereSegmentsPage() {
  return (
    <RequirePermission permission="contacts:read">
      <Suspense>
        <SphereShell>
          <SphereSegments />
        </SphereShell>
      </Suspense>
    </RequirePermission>
  );
}
