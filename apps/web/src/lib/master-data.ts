import type {
  GeoCityRow,
  GeoCountryRow,
  GeoPage,
  GeoStateRow,
  GuardedKind,
  MasterDecideResult,
  MasterDecision,
  MasterDuplicatePair,
  MasterImportInput,
  MasterImportResult,
  MasterKind,
  MasterListResponse,
  MasterPendingList,
  MasterPendingRow,
  MasterResolution,
  MasterValueInput,
  MasterValueRow,
  MasterValueUpdate,
} from '@dealflow/types';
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
    /** A new industry, department or designation from someone who is not an administrator comes back as { pending } (ADR 0151). */
    add: useMutation({ mutationFn: (input: MasterValueInput) => api<MasterValueRow | { pending: MasterPendingRow }>('/master-data/values', { method: 'POST', json: input }), onSuccess: refresh }),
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

/** True when an add went to the approval queue instead of the list (ADR 0151). */
export const isPendingAdd = (r: MasterValueRow | { pending: MasterPendingRow }): r is { pending: MasterPendingRow } => 'pending' in r;

// ───────────── Approvals, duplicates and geography (ADR 0151) ─────────────

export type PendingFilter = 'open' | 'LATER' | 'APPROVED' | 'MAPPED' | 'REJECTED' | 'all';

export function useMasterPending(status: PendingFilter, kind?: GuardedKind, enabled = true) {
  const q = new URLSearchParams({ status, ...(kind ? { kind } : {}) }).toString();
  return useQuery({ enabled, queryKey: [...KEY, 'pending', q], queryFn: () => api<MasterPendingList>(`/master-data/pending?${q}`) });
}

/** Values waiting for an administrator, for the badge on the Approvals section. */
export function useMasterPendingCount(enabled = true) {
  return useQuery({ enabled, queryKey: [...KEY, 'pending-count'], queryFn: () => api<{ pending: number }>('/master-data/pending/count'), staleTime: 30_000 });
}

export function useMasterDuplicates(kind: GuardedKind, enabled = true) {
  return useQuery({ enabled, queryKey: [...KEY, 'duplicates', kind], queryFn: () => api<MasterDuplicatePair[]>(`/master-data/duplicates?kind=${kind}`) });
}

export function useApprovalMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  return {
    decide: useMutation({ mutationFn: (decisions: MasterDecision[]) => api<MasterDecideResult>('/master-data/pending/decide', { method: 'POST', json: { decisions } }), onSuccess: refresh }),
    scan: useMutation({ mutationFn: () => api<MasterPendingList>('/master-data/pending/scan?status=open', { method: 'POST' }), onSuccess: refresh }),
    merge: useMutation({ mutationFn: ({ id, targetId }: { id: string; targetId: string }) => api<{ recordsUpdated: number }>(`/master-data/values/${id}/merge`, { method: 'POST', json: { targetId } }), onSuccess: refresh }),
  };
}

export const resolveMasterValues = (kind: GuardedKind, values: string[]) => api<MasterResolution[]>('/master-data/resolve', { method: 'POST', json: { kind, values } });

export interface GeoQuery {
  q?: string;
  country?: string;
  state?: string;
  offset?: number;
  limit?: number;
}

function useGeo<T>(what: 'countries' | 'states' | 'cities', o: GeoQuery, enabled = true) {
  const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return useQuery({ enabled, queryKey: [...KEY, 'geo', what, q], queryFn: () => api<GeoPage<T>>(`/master-data/geo/${what}?${q}`), placeholderData: (prev) => prev });
}

export const useGeoCountries = (o: GeoQuery) => useGeo<GeoCountryRow>('countries', o);
export const useGeoStates = (o: GeoQuery, enabled = true) => useGeo<GeoStateRow>('states', o, enabled);
export const useGeoCities = (o: GeoQuery, enabled = true) => useGeo<GeoCityRow>('cities', o, enabled);
