import { Badge, Card } from '@dealflow/ui';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/page-header';
import { Tr } from '@/lib/i18n';
import { ApiKeysAndZapier } from './api-keys';
import { BrowserExtension } from './browser-extension';
import { MailboxConnections, WebhooksManager } from './integrations-board';
import { OwnServers } from './own-servers';
import { IntegrationsHub } from './hub';
import { WorkspaceApps } from './workspace-apps';

export const metadata: Metadata = { title: 'API & Integrations' };

/** Integrations not built yet. Nothing here is shown as connected until its adapter exists and is tested. */
const PLANNED: { category: string; items: { name: string; phase: string; needs: string }[] }[] = [
  { category: 'Communication', items: [
    { name: 'Twilio voice calls', phase: 'Later phase', needs: 'Twilio Voice and call recording consent rules' },
  ] },
];

export default function IntegrationsPage() {
  return (
    <div className="max-w-5xl space-y-8">
      <PageHeader title="API & Integrations" description="Connect the apps your organisation uses: pick one from the catalogue, enter its keys and test. Below are the built-in apps and settings: your mailbox and calendar, workspace apps such as DocuSign, your own AI and email servers, the browser extension, API keys and webhooks." />
      <IntegrationsHub />
      <h2 className="border-t border-border pt-6 text-lg font-semibold">
        <Tr text="Built-in apps and settings" />
      </h2>
      <div id="mailboxes" className="scroll-mt-20">
        <Suspense>
          <MailboxConnections />
        </Suspense>
      </div>
      <Suspense>
        <WorkspaceApps />
      </Suspense>
      <div id="own-servers" className="scroll-mt-20">
        <OwnServers />
      </div>
      <BrowserExtension />
      <div id="api-keys" className="scroll-mt-20">
        <ApiKeysAndZapier />
      </div>
      <div id="webhooks" className="scroll-mt-20">
        <WebhooksManager />
      </div>
      <section aria-labelledby="planned-heading" className="space-y-4">
        <h2 id="planned-heading" className="text-base font-semibold">
          <Tr text="Planned integrations" />
        </h2>
        {PLANNED.map((group) => (
          <div key={group.category}>
            <h3 className="mb-2 text-sm font-semibold text-muted-foreground"><Tr text={group.category} /></h3>
            <Card className="divide-y divide-border">
              {group.items.map((i) => (
                <div key={i.name} className="flex flex-wrap items-center justify-between gap-2 p-4">
                  <div>
                    <p className="font-medium"><Tr text={i.name} /></p>
                    <p className="text-xs text-muted-foreground"><Tr text="Requires:" /> <Tr text={i.needs} /></p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge><Tr text="Not available yet" /></Badge>
                    <Badge tone="primary"><Tr text={i.phase} /></Badge>
                  </div>
                </div>
              ))}
            </Card>
          </div>
        ))}
      </section>
    </div>
  );
}
