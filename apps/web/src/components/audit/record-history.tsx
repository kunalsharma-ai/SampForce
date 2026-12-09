'use client';

import { Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@dealflow/ui';
import type { AuditLogPage } from '@dealflow/types';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ExactTime } from '@/components/exact-time';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';

/**
 * One record's change history (ADR 0126): who added, changed or deleted what on this record, and exactly when, to the
 * second in the viewer's time zone. Anyone who may read the record may read its history.
 */
export function RecordHistory({ type, id, title }: { type: 'company' | 'contact' | 'lead' | 'deal' | 'task'; id: string; title?: string }) {
  const t = useT();
  const q = useInfiniteQuery({
    queryKey: ['audit-logs', 'record', type, id],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<AuditLogPage>(`/audit-logs/record/${type}/${id}?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card id={`${type}-history`} data-record-history>
      <CardHeader>
        <CardTitle className="text-base">{title ?? t('Change history')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {q.isPending ? (
          <Skeleton className="h-20" />
        ) : q.error ? (
          <p role="alert" className="text-sm text-critical">{q.error.message}</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Nothing recorded yet.')}</p>
        ) : (
          <ol className="space-y-3" aria-label={t('Changes, newest first')}>
            {rows.map((r) => (
              <li key={r.id} className="border-s-2 border-border ps-3" data-history-entry={r.action}>
                <p className="text-sm">
                  <span className="font-medium">{t.maybe(r.summary)}</span>
                  {r.outcome === 'REFUSED' && <span className="text-critical"> · {t('Refused')}</span>}
                </p>
                {r.changes.length > 0 && (
                  <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
                    {r.changes.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground" data-history-when>
                  {(r.actor?.name ?? r.actorName ?? t('System'))} · <ExactTime at={r.createdAt} relative />
                </p>
              </li>
            ))}
          </ol>
        )}
        {q.hasNextPage && (
          <Button size="sm" variant="outline" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
            {q.isFetchingNextPage ? t('Loading…') : t('Show older')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
