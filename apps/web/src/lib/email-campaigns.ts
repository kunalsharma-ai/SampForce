'use client';

import type {
  EmailCampaignAudience,
  EmailCampaignAudienceQuery,
  EmailCampaignDefaults,
  EmailCampaignDetail,
  EmailCampaignEmailRow,
  EmailCampaignInput,
  EmailCampaignOverview,
  EmailCampaignPlanInput,
  EmailCampaignRow,
  EmailCampaignSender,
  EmailCampaignTimeline,
  Plan,
} from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

/** Email campaigns in batches (ADR 0132). */
const KEY = ['email-campaigns'] as const;

export function useCampaignOverview(range: { from?: string; to?: string } = {}) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const q = new URLSearchParams({ tz });
  if (range.from) q.set('from', range.from);
  if (range.to) q.set('to', range.to);
  return useQuery({ queryKey: [...KEY, 'overview', q.toString()], queryFn: () => api<EmailCampaignOverview>(`/email-campaigns/overview?${q}`), refetchInterval: 30_000, placeholderData: keepPreviousData });
}

export function useCampaignList() {
  return useQuery({ queryKey: [...KEY, 'list'], queryFn: () => api<EmailCampaignRow[]>('/email-campaigns'), refetchInterval: 20_000 });
}

export function useCampaign(id: string) {
  return useQuery({ queryKey: [...KEY, 'detail', id], queryFn: () => api<EmailCampaignDetail>(`/email-campaigns/${id}`), refetchInterval: 10_000 });
}

export function useCampaignSenders() {
  return useQuery({ queryKey: [...KEY, 'senders'], queryFn: () => api<EmailCampaignSender[]>('/email-campaigns/senders'), staleTime: 60_000 });
}

export function useCampaignSettings() {
  const qc = useQueryClient();
  return {
    query: useQuery({ queryKey: [...KEY, 'settings'], queryFn: () => api<EmailCampaignDefaults>('/email-campaigns/settings'), staleTime: 60_000 }),
    save: useMutation({
      mutationFn: (input: EmailCampaignDefaults) => api<EmailCampaignDefaults>('/email-campaigns/settings', { method: 'PUT', json: input }),
      onSuccess: (data) => qc.setQueryData([...KEY, 'settings'], data),
    }),
  };
}

export function useCampaignAudience(q: EmailCampaignAudienceQuery, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'audience', q],
    queryFn: () => api<EmailCampaignAudience>('/email-campaigns/audience', { method: 'POST', json: q }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function usePlanPreview(plan: EmailCampaignPlanInput | null, count: number, provider: string | null) {
  return useQuery({
    queryKey: [...KEY, 'preview', plan, count, provider],
    queryFn: () => api<Plan>('/email-campaigns/preview', { method: 'POST', json: { plan, count, provider } }),
    enabled: !!plan && count > 0,
    placeholderData: keepPreviousData,
  });
}

export type EmailsView = 'scheduled' | 'sent' | 'failed' | 'skipped' | 'replied' | 'all';

export function emailsQuery(f: { campaignId?: string; view?: EmailsView; batchNo?: number; q?: string; offset?: number; limit?: number }): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
}

export function useCampaignEmails(f: Parameters<typeof emailsQuery>[0]) {
  const q = emailsQuery(f);
  return useQuery({
    queryKey: [...KEY, 'emails', q],
    queryFn: () => api<{ rows: EmailCampaignEmailRow[]; total: number }>(`/email-campaigns/emails?${q}`),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
  });
}

export function useEmailTimeline(id: string | null) {
  return useQuery({ queryKey: [...KEY, 'timeline', id], queryFn: () => api<EmailCampaignTimeline>(`/email-campaigns/emails/${id}/timeline`), enabled: !!id });
}

/** Everything that changes a campaign refreshes every campaign view. */
export function useCampaignActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const post = <T>(path: string, json?: unknown) => api<T>(path, { method: 'POST', json: json ?? {} });
  return {
    create: useMutation({ mutationFn: (input: EmailCampaignInput) => post<EmailCampaignDetail>('/email-campaigns', input), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, input }: { id: string; input: EmailCampaignInput }) => api<EmailCampaignDetail>(`/email-campaigns/${id}`, { method: 'PUT', json: input }), onSuccess: refresh }),
    launch: useMutation({ mutationFn: (id: string) => post<EmailCampaignDetail>(`/email-campaigns/${id}/launch`), onSuccess: refresh }),
    pause: useMutation({ mutationFn: (id: string) => post<EmailCampaignDetail>(`/email-campaigns/${id}/pause`), onSuccess: refresh }),
    resume: useMutation({ mutationFn: (id: string) => post<EmailCampaignDetail>(`/email-campaigns/${id}/resume`), onSuccess: refresh }),
    cancel: useMutation({ mutationFn: (id: string) => post<EmailCampaignDetail>(`/email-campaigns/${id}/cancel`), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`/email-campaigns/${id}`, { method: 'DELETE' }), onSuccess: refresh }),
    test: useMutation({ mutationFn: ({ id, to }: { id: string; to: string }) => post<{ ok: true; response: string | null }>(`/email-campaigns/${id}/test`, { to }) }),
    reschedule: useMutation({ mutationFn: ({ id, plan }: { id: string; plan: EmailCampaignPlanInput }) => post<EmailCampaignDetail>(`/email-campaigns/${id}/reschedule`, { plan }), onSuccess: refresh }),
    batch: useMutation({
      mutationFn: ({ id, batchNo, action }: { id: string; batchNo: number; action: 'pause' | 'resume' | 'cancel' }) => post<EmailCampaignDetail>(`/email-campaigns/${id}/batches/${batchNo}`, { action }),
      onSuccess: refresh,
    }),
    retry: useMutation({ mutationFn: (emailId: string) => post<EmailCampaignEmailRow>(`/email-campaigns/emails/${emailId}/retry`), onSuccess: refresh }),
  };
}

export const exportHref = (f: Parameters<typeof emailsQuery>[0], format: 'csv' | 'xlsx') => `/api/v1/email-campaigns/emails/export?${emailsQuery({ ...f, limit: undefined, offset: undefined })}&format=${format}`;
