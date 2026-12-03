'use client';

import { Button, cn, Skeleton } from '@dealflow/ui';
import { CheckCircle2, Inbox, KeyRound, Send, Settings2, ShieldCheck, UserMinus, UserPlus, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Select } from '@/components/crm/select';
import { useCommAccounts, useCommEvents } from '@/lib/communication-settings';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Empty } from './parts';

function iconOf(kind: string, ok: boolean) {
  if (!ok) return XCircle;
  if (kind.startsWith('send')) return Send;
  if (kind.startsWith('sync')) return Inbox;
  if (kind.startsWith('test')) return CheckCircle2;
  if (kind === 'access_revoked') return UserMinus;
  if (kind.startsWith('access')) return UserPlus;
  if (kind.startsWith('delegation')) return ShieldCheck;
  if (kind === 'reconnected') return KeyRound;
  return Settings2;
}

/** Email Activity Logs: tests, sends, syncs and every change of settings or access, newest first. */
export function ActivityTab() {
  const t = useT();
  const accounts = useCommAccounts();
  const [accountId, setAccountId] = useState('');
  const [failed, setFailed] = useState(false);
  const events = useCommEvents({ accountId: accountId || undefined, failed });
  const items = events.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label={t('Email account')} className="w-auto min-w-[220px]">
          <option value="">{t('All email accounts')}</option>
          {(accounts.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.address}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={failed} onChange={(e) => setFailed(e.target.checked)} />
          {t('Failures only')}
        </label>
      </div>
      {events.isLoading ? (
        <Skeleton className="h-64" />
      ) : events.isError ? (
        <p role="alert" className="text-sm text-critical">
          {events.error.message}
        </p>
      ) : items.length === 0 ? (
        <Empty title={t('No activity yet')} />
      ) : (
        <ol className="relative space-y-0 border-s border-border ps-5">
          {items.map((e) => {
            const Icon = iconOf(e.kind, e.ok);
            return (
              <li key={e.id} className="relative pb-4">
                <span className={cn('absolute -start-[30px] top-0.5 inline-flex size-5 items-center justify-center rounded-full ring-4 ring-background', e.ok ? 'bg-primary/15 text-primary' : 'bg-critical/15 text-critical')}>
                  <Icon className="size-3" aria-hidden />
                </span>
                <p className={cn('break-words text-sm', !e.ok && 'text-critical')}>{t.maybe(e.summary)}</p>
                <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <time dateTime={e.at} title={new Date(e.at).toLocaleString()}>
                    {relativeTime(e.at)}
                  </time>
                  {e.actor && <span>· {e.actor}</span>}
                  {e.account && <span>· {e.account.name}</span>}
                  {e.connection && (
                    <span>
                      · {e.connection.kind} {e.connection.name}
                    </span>
                  )}
                </p>
              </li>
            );
          })}
        </ol>
      )}
      {events.hasNextPage && (
        <Button variant="outline" disabled={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>
          {t('Show older')}
        </Button>
      )}
    </div>
  );
}
