import {
  MS_CAMPAIGN_HANDOFF_KEY,
  type MsAudience,
  type MsCampaignHandoff,
  type MsContactsResponse,
  type MsExportColumn,
  type MsFilter,
  type MsGroupBy,
  type MsGroupsResponse,
  type MsOverview,
  type MsSegmentInput,
  type MsSegmentRow,
  type MsSegmentUpdate,
} from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from './api';

/** MarketSphere (ADR 0136): Industry → Department → Job title → contacts, read from the CRM's own records. */

const KEY = ['market-sphere'] as const;
const LIST_KEYS = ['industries', 'departments', 'titles', 'companyIds', 'countries', 'states', 'cities', 'ownerIds', 'statusIds', 'contactIds'] as const;
const TEXT_KEYS = ['email', 'eligibility', 'q', 'from', 'to', 'segmentId'] as const;

/** A filter as query-string pairs: lists joined by "|" (the API splits them back). */
export function filterParams(f: MsFilter): URLSearchParams {
  const q = new URLSearchParams();
  for (const k of LIST_KEYS) if (f[k]?.length) q.set(k, f[k]!.join('|'));
  for (const k of TEXT_KEYS) {
    const v = f[k];
    if (v && v !== 'any') q.set(k, v);
  }
  return q;
}

export function filterFromParams(p: URLSearchParams): MsFilter {
  const f: MsFilter = {};
  for (const k of LIST_KEYS) {
    const v = p.get(k);
    if (v) f[k] = v.split('|').filter(Boolean);
  }
  const email = p.get('email');
  if (email === 'with' || email === 'missing') f.email = email;
  const elig = p.get('eligibility');
  if (elig) f.eligibility = elig as MsFilter['eligibility'];
  for (const k of ['q', 'from', 'to', 'segmentId'] as const) {
    const v = p.get(k);
    if (v) f[k] = v;
  }
  return f;
}

export const isEmptyFilter = (f: MsFilter) => filterParams(f).toString() === '';

export function useSphereOverview() {
  return useQuery({ queryKey: [...KEY, 'overview'], queryFn: () => api<MsOverview>('/market-sphere/overview'), staleTime: 30_000 });
}

export function useSphereGroups(by: MsGroupBy, f: MsFilter, enabled = true) {
  const q = filterParams(f);
  q.set('by', by);
  const qs = q.toString();
  return useQuery({ enabled, queryKey: [...KEY, 'groups', qs], queryFn: () => api<MsGroupsResponse>(`/market-sphere/groups?${qs}`), placeholderData: keepPreviousData, staleTime: 30_000 });
}

export interface SphereContactsOptions {
  page: number;
  pageSize: number;
  sort: string;
  dir: 'asc' | 'desc';
}

export function useSphereContacts(f: MsFilter, o: SphereContactsOptions, enabled = true) {
  const q = filterParams(f);
  q.set('page', String(o.page));
  q.set('pageSize', String(o.pageSize));
  q.set('sort', o.sort);
  q.set('dir', o.dir);
  const qs = q.toString();
  return useQuery({ enabled, queryKey: [...KEY, 'contacts', qs], queryFn: () => api<MsContactsResponse>(`/market-sphere/contacts?${qs}`), placeholderData: keepPreviousData, staleTime: 15_000 });
}

export function useSphereAudience(f: MsFilter, enabled: boolean) {
  const key = filterParams(f).toString();
  return useQuery({ enabled, queryKey: [...KEY, 'audience', key], queryFn: () => api<MsAudience>('/market-sphere/audience', { method: 'POST', json: f }), staleTime: 0 });
}

export function exportSphere(f: MsFilter, format: 'xlsx' | 'csv' | 'pdf', columns: MsExportColumn[], eligibleOnly = false) {
  const q = filterParams(f);
  q.set('format', format);
  q.set('columns', columns.join('|'));
  if (eligibleOnly) q.set('eligibleOnly', 'true');
  return downloadFile(`/market-sphere/export?${q.toString()}`, `marketsphere.${format}`);
}

export function useSegments(archived = false) {
  return useQuery({ queryKey: [...KEY, 'segments', archived], queryFn: () => api<MsSegmentRow[]>(`/market-sphere/segments${archived ? '?archived=true' : ''}`), staleTime: 15_000 });
}

export function useSegmentMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  return {
    create: useMutation({ mutationFn: (input: MsSegmentInput) => api<{ id: string }>('/market-sphere/segments', { method: 'POST', json: input }), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, input }: { id: string; input: MsSegmentUpdate }) => api<{ id: string }>(`/market-sphere/segments/${id}`, { method: 'PUT', json: input }), onSuccess: refresh }),
    duplicate: useMutation({ mutationFn: (id: string) => api<{ id: string }>(`/market-sphere/segments/${id}/duplicate`, { method: 'POST' }), onSuccess: refresh }),
  };
}

/** Where Campaigns picks the people up (agreed with the campaign engine, ADR 0132/0134). */
export const CAMPAIGN_CREATE_URL = '/app/campaigns?view=create&audience=marketsphere';

/** Hands the eligible people to Campaigns: no email is sent from MarketSphere. */
export function handOffToCampaigns(h: Omit<MsCampaignHandoff, 'source'>) {
  sessionStorage.setItem(MS_CAMPAIGN_HANDOFF_KEY, JSON.stringify({ ...h, source: 'marketsphere' } satisfies MsCampaignHandoff));
}
