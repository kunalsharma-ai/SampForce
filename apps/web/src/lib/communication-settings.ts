'use client';

import type {
  CommEventRow,
  CommHealth,
  CommOverview,
  CommWorkspaceOption,
  EmailAccountRow,
  EmailConnectionRow,
  EmailDelegationRight,
  CommWorkspaceRef,
  MyEmailAccount,
} from '@dealflow/types';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

/** Communication Settings (ADR 0116): every query of the page, under one cache key so a change refreshes them all. */
export const COMM_KEY = ['communication-settings'] as const;

export function useCommOverview() {
  return useQuery({ queryKey: [...COMM_KEY, 'overview'], queryFn: () => api<CommOverview>('/communication-settings/overview') });
}

export function useCommConnections(kind?: 'SMTP' | 'IMAP') {
  return useQuery({ queryKey: [...COMM_KEY, 'connections', kind ?? 'all'], queryFn: () => api<EmailConnectionRow[]>(`/communication-settings/connections${kind ? `?kind=${kind}` : ''}`) });
}

export function useCommAccounts() {
  return useQuery({ queryKey: [...COMM_KEY, 'accounts'], queryFn: () => api<EmailAccountRow[]>('/communication-settings/accounts') });
}

export function useCommWorkspaces(enabled = true) {
  return useQuery({ enabled, queryKey: [...COMM_KEY, 'workspaces'], queryFn: () => api<CommWorkspaceOption[]>('/communication-settings/workspaces') });
}

export function useCommDelegations(enabled: boolean) {
  return useQuery({ enabled, queryKey: [...COMM_KEY, 'delegations'], queryFn: () => api<{ workspace: CommWorkspaceRef; rights: EmailDelegationRight[] }[]>('/communication-settings/delegations') });
}

/** The email accounts the signed-in person may use in Mail, with what they may do in each. */
export function useMyEmailAccounts(enabled = true) {
  return useQuery({ enabled, queryKey: [...COMM_KEY, 'mine'], queryFn: () => api<MyEmailAccount[]>('/communication-settings/mine') });
}

export function useCommEvents(filter: { accountId?: string; connectionId?: string; failed?: boolean }, enabled = true) {
  return useInfiniteQuery({
    enabled,
    queryKey: [...COMM_KEY, 'events', filter],
    initialPageParam: '' as string,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (filter.accountId) p.set('accountId', filter.accountId);
      if (filter.connectionId) p.set('connectionId', filter.connectionId);
      if (filter.failed) p.set('failed', '1');
      if (pageParam) p.set('before', pageParam);
      return api<{ items: CommEventRow[]; nextBefore: string | null }>(`/communication-settings/events?${p}`);
    },
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });
}

/** Refreshes every Communication Settings query, and Mail's own lists of accounts. */
export function useCommRefresh() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: COMM_KEY }), qc.invalidateQueries({ queryKey: ['mail'] })]);
}

/** Colour and label of a health state, for dots and chips. */
export const HEALTH_LOOK: Record<CommHealth['state'], { dot: string; text: string; label: 'Healthy' | 'Needs a look' | 'Failing' | 'Switched off' }> = {
  ok: { dot: 'bg-success', text: 'text-success', label: 'Healthy' },
  warning: { dot: 'bg-warning', text: 'text-warning', label: 'Needs a look' },
  error: { dot: 'bg-critical', text: 'text-critical', label: 'Failing' },
  off: { dot: 'bg-muted-foreground/50', text: 'text-muted-foreground', label: 'Switched off' },
};
