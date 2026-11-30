'use client';

import { Badge, Card, Skeleton } from '@dealflow/ui';
import type { ConsoleIntegrationActivityRow } from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, XCircle } from 'lucide-react';
import { formatDateTime } from '@/components/crm/follow-ups';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';

/** The integration audit log: SampForce's permission changes and every company's connection events. */
export function IntegrationActivity({ client }: { client?: string }) {
  const rows = useQuery({ queryKey: ['operator', 'integrations', 'activity', client ?? 'all'], queryFn: () => api<ConsoleIntegrationActivityRow[]>(`/operator/integrations/activity${client ? `?client=${client}` : ''}`) });
  if (rows.isPending) return <Skeleton className="h-48" />;
  if (rows.error) return <ErrorText error={rows.error} />;
  const list = rows.data ?? [];
  return (
    <Card className="divide-y divide-border" aria-label="Integration audit log">
      {list.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing yet.</p>}
      {list.map((e) => (
        <div key={e.id} className="flex items-start gap-3 p-3 text-sm" data-activity={e.source}>
          {e.ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" />}
          <div className="min-w-0 flex-1">
            <p>
              <span className="font-medium">{e.action}</span>
              {e.summary ? ` · ${e.summary}` : ''}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatDateTime(e.at)}
              {!client && e.client ? ` · ${e.client}` : ''}
              {e.actor ? ` · ${e.actor}` : ''}
            </p>
          </div>
          <Badge tone={e.source === 'console' ? 'accent' : 'neutral'}>{e.source === 'console' ? 'SampForce' : 'Company'}</Badge>
        </div>
      ))}
    </Card>
  );
}

