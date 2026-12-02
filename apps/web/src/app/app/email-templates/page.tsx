import type { Metadata } from 'next';
import { RequirePermission } from '@/components/require-permission';
import { TemplateLibraryPage } from './template-library';

export const metadata: Metadata = { title: 'Email Templates' };

export default function EmailTemplatesPage() {
  return (
    <div className="max-w-7xl">
      <RequirePermission permission="sequences:read">
        <TemplateLibraryPage />
      </RequirePermission>
    </div>
  );
}
