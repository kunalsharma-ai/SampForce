'use client';

import type { MasterKind } from '@dealflow/types';
import { Dialog, DialogContent, DialogDescription, DialogTitle, Skeleton } from '@dealflow/ui';
import * as React from 'react';
import { relativeTime } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { useMasterHistory } from '@/lib/master-data';

const ACTION: Record<string, MessageKey> = {
  'master_value.created': 'Added',
  'master_value.updated': 'Changed',
  'master_value.deleted': 'Deleted',
  'master_value.activated': 'Turned on',
  'master_value.deactivated': 'Turned off',
  'master_value.imported': 'Imported',
  'master_value.reordered': 'Reordered',
};

/** Who added or changed what, newest first: the audit history of a list, or of one value. */
export function HistoryDialog({ kind, id, onClose }: { kind: MasterKind; id: string | null; onClose: () => void }) {
  const t = useT();
  const history = useMasterHistory(id ? null : kind, id, true);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4dvh] max-h-[92dvh] max-w-lg overflow-y-auto p-0">
        <div className="space-y-1 border-b border-border px-5 py-4 pe-12">
          <DialogTitle className="text-lg font-semibold">{t('History')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Who added or changed values, newest first.')}</DialogDescription>
        </div>
        <div className="px-5 py-4">
          {history.isLoading ? (
            <Skeleton className="h-40" />
          ) : !history.data?.length ? (
            <p className="text-sm text-muted-foreground">{t('No changes yet.')}</p>
          ) : (
            <ol className="space-y-3">
              {history.data.map((h) => {
                const md = h.metadata as { name?: string; from?: { name?: string }; to?: { name?: string }; fileName?: string; new?: number; update?: number; recordsUpdated?: number };
                const what = md.to?.name && md.from?.name && md.to.name !== md.from.name ? `${md.from.name} → ${md.to.name}` : (md.name ?? md.to?.name ?? md.fileName ?? '');
                return (
                  <li key={h.id} className="rounded-lg border border-border p-3 text-sm">
                    <p className="font-medium">
                      {t(ACTION[h.action] ?? 'Changed')} {what && <span className="font-normal">· {what}</span>}
                    </p>
                    {h.action === 'master_value.imported' && <p className="text-xs text-muted-foreground">{t('{new} new, {update} changed', { new: md.new ?? 0, update: md.update ?? 0 })}</p>}
                    {!!md.recordsUpdated && <p className="text-xs text-muted-foreground">{t('{count} records renamed', { count: md.recordsUpdated })}</p>}
                    <p className="text-xs text-muted-foreground">
                      {h.actor ?? t('System')} · <time dateTime={h.at} title={new Date(h.at).toLocaleString(t.formatLocale)}>{relativeTime(h.at)}</time>
                    </p>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
