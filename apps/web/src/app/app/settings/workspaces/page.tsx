import type { Metadata } from 'next';
import { PageHeader } from '@/components/page-header';
import { WorkspacesManager } from './workspaces-manager';

export const metadata: Metadata = { title: 'Workspaces' };

export default function WorkspacesPage() {
  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Workspaces"
        description="Create Manager, HR and Executive Workspaces, invite their people and choose everything each may use and do. The Super Workspace is yours alone."
      />
      <WorkspacesManager />
    </div>
  );
}
