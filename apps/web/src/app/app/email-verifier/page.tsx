import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { RequirePermission } from '@/components/require-permission';
import { EmailVerifierWorkspace } from './email-verifier-workspace';

export const metadata: Metadata = { title: 'Email Verifier' };

export default function EmailVerifierPage() {
  return (
    <div className="max-w-7xl">
      <PageHeader
        title="Email Verifier"
        description="Every email address in your CRM, checked without sending anything: spelling, whether the domain receives email, and whether the mailbox exists. Free and rule-based, with no AI and no paid provider."
      />
      <RequirePermission permission="contacts:read">
        <Suspense>
          <EmailVerifierWorkspace />
        </Suspense>
      </RequirePermission>
    </div>
  );
}
