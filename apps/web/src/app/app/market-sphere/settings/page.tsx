import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SphereSettings } from '@/components/market-sphere/sections';
import { SphereShell } from '@/components/market-sphere/sphere-shell';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'MarketSphere Settings' };

export default function MarketSphereSettingsPage() {
  return (
    <RequirePermission permission="contacts:read">
      <Suspense>
        <SphereShell>
          <SphereSettings />
        </SphereShell>
      </Suspense>
    </RequirePermission>
  );
}
