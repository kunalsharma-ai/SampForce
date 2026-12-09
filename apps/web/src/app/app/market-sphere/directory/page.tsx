import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SphereDirectory } from '@/components/market-sphere/sections';
import { SphereShell } from '@/components/market-sphere/sphere-shell';
import { RequirePermission } from '@/components/require-permission';

export const metadata: Metadata = { title: 'Contact Directory' };

export default function MarketSphereDirectoryPage() {
  return (
    <RequirePermission permission="contacts:read">
      <Suspense>
        <SphereShell>
          <SphereDirectory />
        </SphereShell>
      </Suspense>
    </RequirePermission>
  );
}
