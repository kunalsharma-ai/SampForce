import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MailApp } from './mail-app';

export const metadata: Metadata = { title: 'Mail' };

export default function MailPage() {
  return (
    <Suspense>
      <MailApp />
    </Suspense>
  );
}
