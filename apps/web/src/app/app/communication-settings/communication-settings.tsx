'use client';

import { Button, Skeleton } from '@dealflow/ui';
import { CheckCircle2, Plus } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Tabs } from '@/components/revenue/tabs';
import { useCommOverview, useCommRefresh } from '@/lib/communication-settings';
import { useT } from '@/lib/i18n';
import { AccountsTab } from './accounts-tab';
import { ActivityTab } from './activity-tab';
import { AllocationTab } from './allocation-tab';
import { ConnectionsTab } from './connections-tab';
import { HealthTab } from './health-tab';
import { OverviewTab } from './overview-tab';
import { PermissionsTab } from './permissions-tab';
import { AccountWizard } from './wizard';

const TABS = ['overview', 'accounts', 'smtp', 'imap', 'allocation', 'permissions', 'health', 'activity'] as const;
export type CommTab = (typeof TABS)[number];

/**
 * The Communication Settings page (ADR 0116). Which tabs show follows what the server says this person may do: the
 * Super Workspace sees everything, a manager what was delegated, everyone else their own accounts.
 */
export function CommunicationSettings() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const refresh = useCommRefresh();
  const overview = useCommOverview();
  const caps = overview.data?.capabilities;
  const [wizard, setWizard] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Back from Microsoft sign-in: the new account is ready.
  const connected = params.get('connected');
  useEffect(() => {
    if (!connected) return;
    setNotice(t('Signed in with Microsoft. The account is connected and checking for mail.'));
    void refresh();
    router.replace(`${path}?tab=accounts`, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const labels: Record<CommTab, string> = {
    overview: t('Overview'),
    accounts: t('Email accounts'),
    smtp: t('SMTP'),
    imap: t('IMAP'),
    allocation: t('Workspace allocation'),
    permissions: t('Permissions & access'),
    health: t('Health'),
    activity: t('Activity log'),
  };
  const manages = !!caps && (caps.isSuper || caps.rights.length > 0);
  const visible = TABS.filter((k) => {
    if (!caps) return k === 'overview';
    if (k === 'health') return caps.canSeeHealth;
    if (k === 'activity') return caps.canSeeActivity;
    if (k === 'allocation' || k === 'permissions') return caps.isSuper || caps.canAssign || caps.rights.includes('change_permissions');
    if (k === 'smtp' || k === 'imap') return manages;
    return true;
  });
  const asked = params.get('tab') as CommTab | null;
  const tab: CommTab = asked && (visible as readonly string[]).includes(asked) ? asked : 'overview';
  const go = (k: CommTab) => router.replace(k === 'overview' ? path : `${path}?tab=${k}`, { scroll: false });

  if (overview.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-full max-w-2xl" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (overview.isError || !caps) {
    return (
      <p role="alert" className="text-sm text-critical">
        {overview.error?.message ?? t('Could not load Communication Settings.')}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Tabs label={t('Communication Settings')} tabs={visible.map((k) => ({ key: k, label: labels[k] }))} value={tab} onChange={go} />
        {caps.canAddAccounts && (
          <Button onClick={() => setWizard(true)} className="shrink-0">
            <Plus className="size-4" aria-hidden /> {t('Add email account')}
          </Button>
        )}
      </div>
      {notice && (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden /> {notice}
        </p>
      )}
      <div role="tabpanel" aria-label={labels[tab]}>
        {tab === 'overview' && <OverviewTab overview={overview.data!} onAdd={caps.canAddAccounts ? () => setWizard(true) : null} onOpen={go} />}
        {tab === 'accounts' && <AccountsTab caps={caps} onAdd={caps.canAddAccounts ? () => setWizard(true) : null} />}
        {tab === 'smtp' && <ConnectionsTab kind="SMTP" caps={caps} />}
        {tab === 'imap' && <ConnectionsTab kind="IMAP" caps={caps} />}
        {tab === 'allocation' && <AllocationTab caps={caps} />}
        {tab === 'permissions' && <PermissionsTab caps={caps} />}
        {tab === 'health' && <HealthTab />}
        {tab === 'activity' && <ActivityTab />}
      </div>
      {wizard && (
        <AccountWizard
          caps={caps}
          onClose={(created) => {
            setWizard(false);
            if (created) {
              setNotice(t('{name} is connected and ready.', { name: created }));
              go('accounts');
            }
          }}
        />
      )}
    </div>
  );
}
