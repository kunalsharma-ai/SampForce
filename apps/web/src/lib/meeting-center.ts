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
    queryFn: () => api<MeetingConflict[]>(`${B}/conflicts`, { method: 'POST', body: JSON.stringify(q) }),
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
    create: useMutation({ mutationFn: (body: MeetingCreateInput) => api<MeetingDetail>(B, { method: 'POST', body: JSON.stringify(body) }), onSuccess: done }),
    update: useMutation({ mutationFn: ({ id, ...body }: MeetingUpdateInput & { id: string }) => api<MeetingDetail>(`${B}/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), onSuccess: done }),
    reschedule: useMutation({ mutationFn: ({ id, ...body }: MeetingRescheduleInput & { id: string }) => api<MeetingDetail>(`${B}/${id}/reschedule`, { method: 'POST', body: JSON.stringify(body) }), onSuccess: done }),
    status: useMutation({ mutationFn: ({ id, ...body }: MeetingStatusInput & { id: string }) => api<MeetingDetail>(`${B}/${id}/status`, { method: 'POST', body: JSON.stringify(body) }), onSuccess: done }),
  };
}
