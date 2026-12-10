'use client';

import type {
  ClientAccountRow,
  ClientMeetingStatus,
  MeetingCalendarView,
  MeetingCenterRow,
  MeetingConflict,
  MeetingCreateInput,
  MeetingDetail,
  MeetingListScope,
  MeetingOverview,
  MeetingRescheduleInput,
  MeetingStatusInput,
  MeetingSyncLogRow,
  MeetingSyncResult,
  MomContentInput,
  MomEmailDefaults,
  MomEmailInput,
  MomEmailRow,
  MomOrganiseResult,
  MomRow,
  MeetingUpdateInput,
} from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

/** Meetings (ADR 0146): the team's meeting calendar on the meeting record shared with Client Workspace and SampConnect. */

const B = '/meeting-center';
const qs = (q: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return s ? `?${s}` : '';
};

export interface MeetingFilters {
  q?: string;
  status?: ClientMeetingStatus | '';
  companyId?: string;
  ownerId?: string;
}

export function useMeetingOverview() {
  return useQuery({ queryKey: ['meeting-center', 'overview'], queryFn: () => api<MeetingOverview>(`${B}/overview`), refetchInterval: 60_000 });
}

export function useMeetingCalendar(from: string, to: string, f: MeetingFilters = {}) {
  return useQuery({
    queryKey: ['meeting-center', 'calendar', from, to, f],
    queryFn: () => api<MeetingCalendarView>(`${B}/calendar${qs({ from, to, q: f.q, status: f.status, companyId: f.companyId, ownerId: f.ownerId })}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

export function useMeetingList(scope: MeetingListScope, f: MeetingFilters & { limit?: number } = {}, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['meeting-center', 'list', scope, f],
    queryFn: () => api<MeetingCenterRow[]>(`${B}${qs({ scope, q: f.q, status: f.status, companyId: f.companyId, ownerId: f.ownerId, limit: f.limit })}`),
    placeholderData: keepPreviousData,
  });
}

export function useMeeting(id: string | null) {
  return useQuery({ enabled: !!id, queryKey: ['meeting-center', 'detail', id], queryFn: () => api<MeetingDetail>(`${B}/${id}`) });
}

export function useMeetingConflicts(q: { startAt: string; endAt: string; excludeId?: string; ownerId?: string; teamUserIds: string[] } | null) {
  return useQuery({
    enabled: !!q && new Date(q.endAt).getTime() > new Date(q.startAt).getTime(),
    queryKey: ['meeting-center', 'conflicts', q],
    queryFn: () => api<MeetingConflict[]>(`${B}/conflicts`, { method: 'POST', json: q }),
    staleTime: 15_000,
  });
}

/** Client Workspace logins of a company, for "show it in the client's portal". Empty when the person has no access. */
export function useCompanyClientLogins(companyId: string | null) {
  return useQuery({
    enabled: !!companyId,
    queryKey: ['meeting-center', 'client-logins', companyId],
    queryFn: async () => {
      try {
        const rows = await api<ClientAccountRow[]>('/client-workspace-admin/accounts');
        return rows.filter((a) => a.company?.id === companyId && a.status === 'ACTIVE');
      } catch {
        return [] as ClientAccountRow[];
      }
    },
    staleTime: 60_000,
  });
}

export function useMeetingMutations() {
  const qc = useQueryClient();
  const done = async (row?: MeetingDetail) => {
    if (row) qc.setQueryData(['meeting-center', 'detail', row.id], row);
    await Promise.all([qc.invalidateQueries({ queryKey: ['meeting-center'] }), qc.invalidateQueries({ queryKey: ['cw'] })]);
  };
  return {
    create: useMutation({ mutationFn: (body: MeetingCreateInput) => api<MeetingDetail>(B, { method: 'POST', json: body }), onSuccess: done }),
    update: useMutation({ mutationFn: ({ id, ...body }: MeetingUpdateInput & { id: string }) => api<MeetingDetail>(`${B}/${id}`, { method: 'PATCH', json: body }), onSuccess: done }),
    reschedule: useMutation({ mutationFn: ({ id, ...body }: MeetingRescheduleInput & { id: string }) => api<MeetingDetail>(`${B}/${id}/reschedule`, { method: 'POST', json: body }), onSuccess: done }),
    status: useMutation({ mutationFn: ({ id, ...body }: MeetingStatusInput & { id: string }) => api<MeetingDetail>(`${B}/${id}/status`, { method: 'POST', json: body }), onSuccess: done }),
  };
}

/** The SampConnect sync log (ADR 0146): every send and every webhook, newest first. */
export function useMeetingSyncLog(f: { meetingId?: string; status?: 'OK' | 'FAILED' | 'SKIPPED' | ''; limit?: number } = {}, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['meeting-center', 'sync-log', f],
    queryFn: () => api<MeetingSyncLogRow[]>(`${B}/sync-log${qs({ meetingId: f.meetingId, status: f.status, limit: f.limit })}`),
  });
}

/** "Sync now": reads SampConnect again and sends every meeting still waiting or failed. */
export function useMeetingSyncNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<MeetingSyncResult>(`${B}/sync`, { method: 'POST', json: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['meeting-center'] }),
  });
}

// ─── Universal MOM ───

export function useMom(meetingId: string) {
  return useQuery({ enabled: !!meetingId, queryKey: ['meeting-center', 'mom', meetingId], queryFn: () => api<MomRow>(`${B}/${meetingId}/mom`) });
}

export function useMomPreview(meetingId: string, version: 'client' | 'internal', enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ['meeting-center', 'mom-preview', meetingId, version],
    queryFn: () => api<{ html: string }>(`${B}/${meetingId}/mom/preview?version=${version}`),
  });
}

export const momPdfUrl = (meetingId: string, version: 'client' | 'internal') => `/api/v1${B}/${meetingId}/mom/pdf?version=${version}`;

export function useMomMutations(meetingId: string) {
  const qc = useQueryClient();
  const done = async (row: MomRow) => {
    qc.setQueryData(['meeting-center', 'mom', meetingId], row);
    await qc.invalidateQueries({ queryKey: ['meeting-center', 'detail', meetingId] });
    await qc.invalidateQueries({ queryKey: ['meeting-center', 'mom-preview', meetingId] });
  };
  return {
    save: useMutation({ mutationFn: (body: MomContentInput & { version?: number }) => api<MomRow>(`${B}/${meetingId}/mom`, { method: 'PUT', json: body }), onSuccess: done }),
    organise: useMutation({ mutationFn: (body: { notes: string; useAi: boolean }) => api<MomOrganiseResult>(`${B}/${meetingId}/mom/organise`, { method: 'POST', json: body }) }),
    final: useMutation({ mutationFn: () => api<MomRow>(`${B}/${meetingId}/mom/final`, { method: 'POST', json: {} }), onSuccess: done }),
    reopen: useMutation({ mutationFn: () => api<MomRow>(`${B}/${meetingId}/mom/reopen`, { method: 'POST', json: {} }), onSuccess: done }),
  };
}

// ───────────── Sending the MOM to the client ─────────────

export function useMomEmailDefaults(meetingId: string, enabled: boolean) {
  return useQuery({ queryKey: ['meeting-center', 'mom-email-defaults', meetingId], queryFn: () => api<MomEmailDefaults>(`${B}/${meetingId}/mom/email-defaults`), enabled });
}

export function useMomEmails(meetingId: string) {
  return useQuery({ queryKey: ['meeting-center', 'mom-emails', meetingId], queryFn: () => api<MomEmailRow[]>(`${B}/${meetingId}/mom/emails`) });
}

export function useMomEmailMutations(meetingId: string) {
  const qc = useQueryClient();
  const done = async () => {
    await qc.invalidateQueries({ queryKey: ['meeting-center', 'mom-emails', meetingId] });
    await qc.invalidateQueries({ queryKey: ['meeting-center', 'detail', meetingId] });
  };
  return {
    save: useMutation({
      mutationFn: ({ id, ...body }: MomEmailInput & { id?: string }) =>
        id ? api<MomEmailRow>(`${B}/${meetingId}/mom/emails/${id}`, { method: 'PUT', json: body }) : api<MomEmailRow>(`${B}/${meetingId}/mom/emails`, { method: 'POST', json: body }),
      onSettled: done,
    }),
    send: useMutation({ mutationFn: (id: string) => api<MomEmailRow>(`${B}/${meetingId}/mom/emails/${id}/send`, { method: 'POST', json: {} }), onSettled: done }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`${B}/${meetingId}/mom/emails/${id}`, { method: 'DELETE' }), onSettled: done }),
  };
}
