'use client';

import type {
  PulseCategory,
  WorkActivityInput,
  WorkAnalytics,
  WorkAttachmentRow,
  WorkCalendar,
  WorkCategoryCreateInput,
  WorkCategoryUpdateInput,
  WorkExceptionInput,
  WorkExceptionRow,
  WorkHistory,
  WorkHistoryQuery,
  WorkHistoryRow,
  WorkNotes,
  WorkOverview,
  WorkPolicy,
  WorkReminderCard,
  WorkReportDetail,
  WorkReviewInput,
  WorkSchedule,
  WorkSettingsView,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

/** WorkPulse – Daily Work Status (ADR 0126). Everything is stored and decided on the server. */

const ROOT = ['workpulse'] as const;
const MY = (day: string | null) => [...ROOT, 'my', day ?? 'today'] as const;

/** The dashboard card: refreshed every minute, so the time left moves by itself. */
export function useWorkCard(enabled = true) {
  return useQuery({ queryKey: [...ROOT, 'card'], queryFn: () => api<WorkReminderCard>('/workpulse/card'), enabled, refetchInterval: 60_000, refetchOnWindowFocus: true });
}

export function useWorkOverview(day: string | null) {
  return useQuery({ queryKey: [...ROOT, 'overview', day ?? 'today'], queryFn: () => api<WorkOverview>(`/workpulse/overview${day ? `?day=${day}` : ''}`), refetchInterval: 60_000, refetchOnWindowFocus: true });
}

export function useWorkInbox(enabled = true) {
  return useQuery({ queryKey: [...ROOT, 'inbox'], queryFn: () => api<WorkHistoryRow[]>('/workpulse/inbox'), enabled, refetchOnWindowFocus: true });
}

export function useMyWorkDay(day: string | null) {
  return useQuery({ queryKey: MY(day), queryFn: () => api<WorkReportDetail>(`/workpulse/my${day ? `?day=${day}` : ''}`) });
}

export function useWorkReport(id: string | null) {
  return useQuery({ queryKey: [...ROOT, 'report', id], queryFn: () => api<WorkReportDetail>(`/workpulse/reports/${id}`), enabled: !!id });
}

export function usePersonWorkDay(userId: string | null, day: string | null) {
  return useQuery({ queryKey: [...ROOT, 'person', userId, day ?? 'today'], queryFn: () => api<WorkReportDetail>(`/workpulse/people/${userId}${day ? `?day=${day}` : ''}`), enabled: !!userId });
}

/** The query string the history, calendar, analytics and exports share. */
export function historyQuery(q: Partial<WorkHistoryQuery>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function useWorkHistory(q: Partial<WorkHistoryQuery>, enabled = true) {
  return useQuery({ queryKey: [...ROOT, 'history', q], queryFn: () => api<WorkHistory>(`/workpulse/history${historyQuery(q)}`), enabled });
}

export function useWorkCalendar(q: Partial<WorkHistoryQuery>) {
  return useQuery({ queryKey: [...ROOT, 'calendar', q], queryFn: () => api<WorkCalendar>(`/workpulse/calendar${historyQuery(q)}`) });
}

export function useWorkAnalytics(q: Partial<WorkHistoryQuery>) {
  return useQuery({ queryKey: [...ROOT, 'analytics', q], queryFn: () => api<WorkAnalytics>(`/workpulse/analytics${historyQuery(q)}`) });
}

export function useWorkSettings(enabled = true) {
  return useQuery({ queryKey: [...ROOT, 'settings'], queryFn: () => api<WorkSettingsView>('/workpulse/settings'), enabled });
}

export function useWorkCategories() {
  return useQuery({ queryKey: [...ROOT, 'categories'], queryFn: () => api<PulseCategory[]>('/workpulse/categories'), staleTime: 60_000 });
}

/** Changes to a report. Each returns the report as it now stands, which replaces the cached copy. */
export function useWorkReportMutations(day: string | null) {
  const qc = useQueryClient();
  const put = (d: WorkReportDetail) => {
    if (d.id) qc.setQueryData([...ROOT, 'report', d.id], d);
    // Every cached copy of the same person's day (own status by date or as "today", a person page) takes the new one.
    for (const key of [[...ROOT, 'my'], [...ROOT, 'person']])
      qc.setQueriesData({ queryKey: key }, (old: WorkReportDetail | undefined) => (old && old.header.day === d.header.day && old.header.person.id === d.header.person.id ? d : old));
    void qc.invalidateQueries({ queryKey: ROOT, predicate: (q) => !['my', 'report', 'person', 'categories'].includes(String(q.queryKey[1])) });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  const post = <T,>(path: string, json: unknown) => api<T>(path, { method: 'POST', json });
  const dayQ = day ? `?day=${day}` : '';
  return {
    saveNotes: useMutation({ mutationFn: (notes: WorkNotes) => api<WorkReportDetail>(`/workpulse/my/notes${dayQ}`, { method: 'PUT', json: { notes } }), onSuccess: put }),
    addActivity: useMutation({ mutationFn: (input: WorkActivityInput) => post<WorkReportDetail>(`/workpulse/my/activities${dayQ}`, input), onSuccess: put }),
    updateActivity: useMutation({ mutationFn: ({ id, input }: { id: string; input: WorkActivityInput }) => api<WorkReportDetail>(`/workpulse/activities/${id}`, { method: 'PATCH', json: input }), onSuccess: put }),
    removeActivity: useMutation({ mutationFn: (id: string) => api<WorkReportDetail>(`/workpulse/activities/${id}`, { method: 'DELETE' }), onSuccess: put }),
    submit: useMutation({ mutationFn: (id: string) => post<WorkReportDetail>(`/workpulse/reports/${id}/submit`, {}), onSuccess: put }),
    amend: useMutation({
      mutationFn: ({ id, notes, reason, activities }: { id: string; notes: WorkNotes; reason: string; activities: (WorkActivityInput & { id?: string })[] }) =>
        post<WorkReportDetail>(`/workpulse/reports/${id}/amend`, { notes, reason, activities }),
      onSuccess: put,
    }),
    review: useMutation({ mutationFn: ({ id, input }: { id: string; input: WorkReviewInput }) => post<WorkReportDetail>(`/workpulse/reports/${id}/review`, input), onSuccess: put }),
    reply: useMutation({ mutationFn: ({ id, body }: { id: string; body: string }) => post<WorkReportDetail>(`/workpulse/reports/${id}/reply`, { body }), onSuccess: put }),
  };
}

/** Files on an activity: sent as the raw body, the name in the query string. */
export function useWorkFiles() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ROOT });
  return {
    upload: useMutation({
      mutationFn: ({ activityId, file }: { activityId: string; file: File }) =>
        api<WorkAttachmentRow>(`/workpulse/activities/${activityId}/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'content-type': file.type || 'application/octet-stream' } }),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: string) => api<void>(`/workpulse/files/${id}`, { method: 'DELETE' }), onSuccess: done }),
  };
}

export function useWorkSettingsMutations() {
  const qc = useQueryClient();
  const put = (v: WorkSettingsView) => {
    qc.setQueryData([...ROOT, 'settings'], v);
    return qc.invalidateQueries({ queryKey: ROOT });
  };
  const done = () => qc.invalidateQueries({ queryKey: ROOT });
  return {
    policy: useMutation({ mutationFn: (p: WorkPolicy) => api<WorkSettingsView>('/workpulse/settings/policy', { method: 'PUT', json: p }), onSuccess: put }),
    team: useMutation({ mutationFn: (schedule: WorkSchedule | null) => api<WorkSettingsView>('/workpulse/settings/team', { method: 'PUT', json: { schedule } }), onSuccess: put }),
    addException: useMutation({ mutationFn: (input: WorkExceptionInput) => api<WorkExceptionRow>('/workpulse/exceptions', { method: 'POST', json: input }), onSuccess: done }),
    removeException: useMutation({ mutationFn: (id: string) => api<void>(`/workpulse/exceptions/${id}`, { method: 'DELETE' }), onSuccess: done }),
    addCategory: useMutation({ mutationFn: (input: WorkCategoryCreateInput) => api<PulseCategory>('/workpulse/categories', { method: 'POST', json: input }), onSuccess: done }),
    updateCategory: useMutation({ mutationFn: ({ key, input }: { key: string; input: WorkCategoryUpdateInput }) => api<PulseCategory>(`/workpulse/categories/${key}`, { method: 'PATCH', json: input }), onSuccess: done }),
  };
}

/** "Daily Work Status – 09 December 2026" in the reader's language. */
export function dayTitle(day: string, locale: string, prefix: string): string {
  return `${prefix} – ${longDay(day, locale)}`;
}

export function longDay(day: string, locale: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function weekdayName(day: string, locale: string, style: 'long' | 'short' = 'long'): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + by)).toISOString().slice(0, 10);
}

export function timeOf(iso: string | null, locale: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function dateTimeOf(iso: string | null, locale: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** "2 h 15 min" from minutes. */
export function hoursOf(minutes: number): { h: number; m: number } {
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}
