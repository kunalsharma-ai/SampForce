import type { MasterImportInput, MasterImportResult, MasterKind, MasterListResponse, MasterValueInput, MasterValueRow, MasterValueUpdate } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from './api';

/** Master Data lists (ADR 0128): pickers read the active values; the admin panel reads everything with usage. */

const KEY = ['master-data'] as const;

export interface MasterListOptions {
  active?: 'true' | 'false' | 'all';
  countryCode?: string;
  regionCode?: string;
  parentId?: string;
  /** Only values whose name contains this text (long lists such as designations). */
  q?: string;
  withUsage?: boolean;
  withUnlisted?: boolean;
  enabled?: boolean;
}

function query(kind: MasterKind, o: MasterListOptions): string {
  const q = new URLSearchParams({ kind, active: o.active ?? 'true' });
  if (o.countryCode) q.set('countryCode', o.countryCode);
  if (o.regionCode) q.set('regionCode', o.regionCode);
  if (o.parentId) q.set('parentId', o.parentId);
  if (o.q) q.set('q', o.q);
  if (o.withUsage) q.set('withUsage', 'true');
  if (o.withUnlisted) q.set('withUnlisted', 'true');
  return q.toString();
}

export function useMasterValues(kind: MasterKind, o: MasterListOptions = {}) {
  const qs = query(kind, o);
  return useQuery({
    enabled: o.enabled ?? true,
    queryKey: [...KEY, kind, qs],
    queryFn: () => api<MasterListResponse>(`/master-data/values?${qs}`),
    staleTime: o.withUsage ? 0 : 60_000,
  });
}

export interface MasterHistoryRow {
  id: string;
  at: string;
  action: string;
  entityId: string | null;
  actor: string | null;
  metadata: Record<string, unknown>;
}

export function useMasterHistory(kind: MasterKind | null, id: string | null, enabled: boolean) {
  const q = new URLSearchParams({ ...(kind ? { kind } : {}), ...(id ? { id } : {}) }).toString();
  return useQuery({ enabled, queryKey: [...KEY, 'history', q], queryFn: () => api<MasterHistoryRow[]>(`/master-data/history?${q}`) });
}

export function useMasterMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  return {
    add: useMutation({ mutationFn: (input: MasterValueInput) => api<MasterValueRow>('/master-data/values', { method: 'POST', json: input }), onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ id, input }: { id: string; input: MasterValueUpdate }) => api<MasterValueRow & { recordsUpdated: number }>(`/master-data/values/${id}`, { method: 'PUT', json: input }),
      onSuccess: refresh,
    }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`/master-data/values/${id}`, { method: 'DELETE' }), onSuccess: refresh }),
    reorder: useMutation({ mutationFn: (input: { kind: MasterKind; ids: string[] }) => api<void>('/master-data/values/order', { method: 'PUT', json: input }), onSuccess: refresh }),
    importRows: useMutation({
      mutationFn: (input: MasterImportInput) => api<MasterImportResult>('/master-data/import', { method: 'POST', json: input }),
      onSuccess: (r) => {
        if (r.committed) void refresh();
      },
    }),
  };
}

export const downloadMasterList = (kind: MasterKind, format: 'csv' | 'xlsx') => downloadFile(`/master-data/export?kind=${kind}&format=${format}`, `master-data.${format}`);
