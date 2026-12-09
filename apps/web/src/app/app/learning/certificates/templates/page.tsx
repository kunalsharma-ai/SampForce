import type { Metadata } from 'next';
import { CertificateTemplatesPage } from '@/components/learning/certificate-templates';
import { PageHeader } from '@/components/page-header';

export const metadata: Metadata = { title: 'Certificate templates' };

export default function LearningCertificateTemplatesRoute() {
  return (
    <div className="max-w-7xl">
      <PageHeader title="Certificate templates" description="Designs, wording, issuer, signatory and signature for the certificates people earn by passing a course." />
      <CertificateTemplatesPage />
    </div>
  );
}
