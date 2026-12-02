'use client';

import type { ConnectionsOverview } from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Tabs } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';
import { ApiKeysAndZapier } from './api-keys';
import { BrowserExtension } from './browser-extension';
import { IntegrationsHub } from './hub';
import { MailboxConnections, WebhooksManager } from './integrations-board';
import { OwnServers } from './own-servers';
import { WorkspaceApps } from './workspace-apps';

const TABS = ['integrations', 'mailbox', 'apps', 'developer'] as const;
type Tab = (typeof TABS)[number];

/** The tab in the address (?tab=), or the one a provider's redirect belongs to. ?open= is a panel on the Integrations tab. */
function tabOf(params: URLSearchParams): Tab {
  const tab = params.get('tab');
  if (params.get('open')) return 'integrations';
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
  // In the Super Workspace every app and server is listed and managed under Integrations (ADR 0110), so its own tab
  // only shows for other workspaces, or when an old link opens it.
  const canManage = useCan('integrations:manage');
  const overview = useQuery({ enabled: canManage, retry: false, queryKey: ['org-integrations', 'overview'], queryFn: () => api<ConnectionsOverview>('/org-integrations/overview') });
  const visible = TABS.filter((k) => k !== 'apps' || tab === 'apps' || !overview.isSuccess);

  return (
    <div>
      <Tabs label={t('API & Integrations')} tabs={visible.map((k) => ({ key: k, label: labels[k] }))} value={tab} onChange={(k) => router.replace(k === 'integrations' ? path : `${path}?tab=${k}`, { scroll: false })} />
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
