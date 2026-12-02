'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Tabs } from '@/components/revenue/tabs';
import { useT } from '@/lib/i18n';
import { ApiKeysAndZapier } from './api-keys';
import { BrowserExtension } from './browser-extension';
import { IntegrationsHub } from './hub';
import { MailboxConnections, WebhooksManager } from './integrations-board';
import { OwnServers } from './own-servers';
import { WorkspaceApps } from './workspace-apps';

const TABS = ['integrations', 'mailbox', 'apps', 'developer'] as const;
type Tab = (typeof TABS)[number];

/** The tab in the address (?tab=), or the one a provider's redirect belongs to. */
function tabOf(params: URLSearchParams): Tab {
  const tab = params.get('tab');
  if ((TABS as readonly string[]).includes(tab ?? '')) return tab as Tab;
  if (params.get('app')) return 'apps';
  if (params.get('connected') || params.get('error')) return 'mailbox';
  return 'integrations';
}

export function IntegrationsTabs() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const tab = tabOf(params);
  const labels: Record<Tab, string> = { integrations: t('Integrations'), mailbox: t('My mailbox & calendar'), apps: t('Apps & servers'), developer: t('Developer') };

  return (
    <div>
      <Tabs label={t('API & Integrations')} tabs={TABS.map((k) => ({ key: k, label: labels[k] }))} value={tab} onChange={(k) => router.replace(k === 'integrations' ? path : `${path}?tab=${k}`, { scroll: false })} />
      <div role="tabpanel" aria-label={labels[tab]} className="space-y-8">
        {tab === 'integrations' && <IntegrationsHub />}
        {tab === 'mailbox' && (
          <div id="mailboxes" className="scroll-mt-20">
            <MailboxConnections />
          </div>
        )}
        {tab === 'apps' && (
          <>
            <WorkspaceApps />
            <div id="own-servers" className="scroll-mt-20">
              <OwnServers />
            </div>
          </>
        )}
        {tab === 'developer' && (
          <>
            <div id="api-keys" className="scroll-mt-20">
              <ApiKeysAndZapier />
            </div>
            <div id="webhooks" className="scroll-mt-20">
              <WebhooksManager />
            </div>
            <BrowserExtension />
          </>
        )}
      </div>
    </div>
  );
}
