import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Client Workspace', robots: { index: false, follow: false } };

/** The client's own pages (ADR 0134): outside /app, signed in with the client's own session cookie. */
export default function ClientWorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-background">{children}</div>;
}
