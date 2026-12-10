'use client';

import type {
  ClientAccountInput,
  ClientAccountRow,
  ClientAccountUpdate,
  ClientActivityRow,
  ClientCalendarBlockRow,
  ClientCalendarView,
  ClientCommentRow,
  ClientConversationRow,
  ClientCredentials,
  ClientMe,
  ClientMeetingRow,
  ClientMeetingStatus,
  ClientMessageRow,
  ClientPresentation,
  ClientReactionKind,
  ClientReactionSummary,
  ClientSection,
  ClientSlotDay,
  ClientSubjectType,
  ClientWorkspaceOverview,
  ClientWorkspaceSettings,
  ClientEvent,
} from '@dealflow/types';
import { PASSWORD_CONFIRMATION_HEADER } from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, languageHeader } from './api';

/** Client Workspace (ADR 0134): the team's side under /app/client-workspace and the client's own pages. */

const passHeader = (pass?: string): Record<string, string> => (pass ? { [PASSWORD_CONFIRMATION_HEADER]: pass } : {});
const qs = (q: Record<string, string | undefined | null>) => {
  const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '') as [string, string][]).toString();
  return s ? `?${s}` : '';
};

// ───────────── The team ─────────────

const A = '/client-workspace-admin';

export function useClientOverview() {
  return useQuery({ queryKey: ['cw', 'overview'], queryFn: () => api<ClientWorkspaceOverview>(`${A}/overview`), refetchInterval: 30_000 });
}

export function useClientAccounts(enabled = true) {
  return useQuery({ enabled, queryKey: ['cw', 'accounts'], queryFn: () => api<ClientAccountRow[]>(`${A}/accounts`), refetchInterval: 30_000 });
}

export function useClientTeam() {
  return useQuery({ queryKey: ['cw', 'team'], queryFn: () => api<{ id: string; name: string; email: string }[]>(`${A}/team`), staleTime: 60_000 });
}

export interface ActivityFilter {
  accountId?: string;
  type?: string;
  from?: string;
  to?: string;
  q?: string;
}

export function useClientActivity(f: ActivityFilter) {
  return useQuery({ queryKey: ['cw', 'activity', f], queryFn: () => api<ClientActivityRow[]>(`${A}/activity${qs({ ...f, limit: '300' })}`), placeholderData: keepPreviousData });
}
export const activityExportUrl = (f: ActivityFilter) => `/api/v1${A}/activity/export${qs({ ...f })}`;

export function useClientComments(f: { accountId?: string; status?: string; q?: string }) {
  return useQuery({ queryKey: ['cw', 'comments', f], queryFn: () => api<ClientCommentRow[]>(`${A}/comments${qs(f)}`), placeholderData: keepPreviousData });
}
export const commentsExportUrl = (f: { accountId?: string; status?: string; q?: string }) => `/api/v1${A}/comments/export${qs(f)}`;

export function useClientReactions() {
  return useQuery({ queryKey: ['cw', 'reactions'], queryFn: () => api<ClientReactionSummary[]>(`${A}/reactions`) });
}

export function useClientChats() {
  return useQuery({ queryKey: ['cw', 'chats'], queryFn: () => api<ClientConversationRow[]>(`${A}/chats`), refetchInterval: 10_000 });
}

export function useClientThread(accountId: string | null) {
  return useQuery({ enabled: !!accountId, queryKey: ['cw', 'thread', accountId], queryFn: () => api<ClientMessageRow[]>(`${A}/chats/${accountId}/messages`), refetchInterval: 5_000 });
}

export function useClientMeetings(status?: ClientMeetingStatus) {
  return useQuery({ queryKey: ['cw', 'meetings', status ?? 'all'], queryFn: () => api<ClientMeetingRow[]>(`${A}/meetings${qs({ status })}`), refetchInterval: 30_000 });
}

export function useClientCalendar(from: string, to: string) {
  return useQuery({ queryKey: ['cw', 'calendar', from, to], queryFn: () => api<ClientCalendarView>(`${A}/calendar${qs({ from, to })}`), placeholderData: keepPreviousData, refetchInterval: 60_000 });
}

export function useClientSettings() {
  return useQuery({ queryKey: ['cw', 'settings'], queryFn: () => api<ClientWorkspaceSettings>(`${A}/settings`) });
}

export function useClientWorkspaceMutations() {
  const qc = useQueryClient();
  const opts = { onSuccess: () => qc.invalidateQueries({ queryKey: ['cw'] }) };
  return {
    create: useMutation({ mutationFn: (input: ClientAccountInput) => api<ClientCredentials>(`${A}/accounts`, { method: 'POST', json: input }), ...opts }),
    update: useMutation({ mutationFn: ({ id, input }: { id: string; input: ClientAccountUpdate }) => api<ClientAccountRow>(`${A}/accounts/${id}`, { method: 'PATCH', json: input }), ...opts }),
    resetPassword: useMutation({ mutationFn: ({ id, password, regenerateUsername }: { id: string; password?: string; regenerateUsername?: boolean }) => api<ClientCredentials>(`${A}/accounts/${id}/password`, { method: 'POST', json: { ...(password ? { password } : {}), ...(regenerateUsername ? { regenerateUsername } : {}) } }), ...opts }),
    passwordLink: useMutation({ mutationFn: ({ id, email }: { id: string; email: boolean }) => api<ClientCredentials & { emailed: boolean }>(`${A}/accounts/${id}/password-link`, { method: 'POST', json: { email } }), ...opts }),
    endSessions: useMutation({ mutationFn: (id: string) => api<{ ended: number }>(`${A}/accounts/${id}/end-sessions`, { method: 'POST' }), ...opts }),
    remove: useMutation({ mutationFn: ({ id, pass }: { id: string; pass?: string }) => api<void>(`${A}/accounts/${id}`, { method: 'DELETE', headers: passHeader(pass) }), ...opts }),
    reply: useMutation({ mutationFn: ({ id, body, resolve }: { id: string; body: string; resolve?: boolean }) => api<ClientCommentRow>(`${A}/comments/${id}/replies`, { method: 'POST', json: { body, resolve } }), ...opts }),
    setCommentStatus: useMutation({ mutationFn: ({ id, status }: { id: string; status: 'PENDING' | 'RESOLVED' }) => api<ClientCommentRow>(`${A}/comments/${id}`, { method: 'PATCH', json: { status } }), ...opts }),
    removeComment: useMutation({ mutationFn: ({ id, pass }: { id: string; pass?: string }) => api<void>(`${A}/comments/${id}`, { method: 'DELETE', headers: passHeader(pass) }), ...opts }),
    send: useMutation({ mutationFn: ({ accountId, body }: { accountId: string; body: string }) => api<ClientMessageRow>(`${A}/chats/${accountId}/messages`, { method: 'POST', json: { body } }), ...opts }),
    sendFile: useMutation({
      mutationFn: ({ accountId, file, body }: { accountId: string; file: File; body?: string }) => rawUpload<ClientMessageRow>(`${A}/chats/${accountId}/files${qs({ name: file.name, body })}`, file),
      ...opts,
    }),
    updateChat: useMutation({ mutationFn: ({ accountId, input }: { accountId: string; input: { status?: string; priority?: string; assigneeId?: string | null } }) => api<ClientConversationRow>(`${A}/chats/${accountId}`, { method: 'PATCH', json: input }), ...opts }),
    meeting: useMutation({ mutationFn: ({ id, input }: { id: string; input: { action: string; meetingLink?: string | null; note?: string | null; startAt?: string; assignedUserIds?: string[] } }) => api<ClientMeetingRow>(`${A}/meetings/${id}`, { method: 'PATCH', json: input }), ...opts }),
    addBlock: useMutation({ mutationFn: (input: { title?: string | null; startAt: string; endAt: string; allDay?: boolean; userId?: string | null }) => api<ClientCalendarBlockRow>(`${A}/calendar/blocks`, { method: 'POST', json: input }), ...opts }),
    removeBlock: useMutation({ mutationFn: (id: string) => api<void>(`${A}/calendar/blocks/${id}`, { method: 'DELETE' }), ...opts }),
    sync: useMutation({ mutationFn: () => api<{ ok: boolean; sent: number; error: string | null }>(`${A}/calendar/sync`, { method: 'POST' }), ...opts }),
    saveSettings: useMutation({ mutationFn: (input: Partial<ClientWorkspaceSettings>) => api<ClientWorkspaceSettings>(`${A}/settings`, { method: 'PUT', json: input }), ...opts }),
  };
}

export async function checkUsername(username: string): Promise<{ username: string; available: boolean; suggestion: string }> {
  return api(`${A}/usernames/check${qs({ username })}`);
}

export const teamMessageFileUrl = (accountId: string, id: string) => `/api/v1${A}/chats/${accountId}/messages/${id}/file`;

async function rawUpload<T>(path: string, file: File): Promise<T> {
  const res = await fetch(`/api/v1${path}`, { method: 'POST', credentials: 'include', headers: { ...languageHeader(), 'content-type': file.type || 'application/octet-stream' }, body: file });
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? 'Something went wrong. Please try again.');
  return body as T;
}

// ───────────── The client ─────────────

const C = '/client-workspace';

export function useClientMe() {
  // Signed out answers null rather than an error, so the page shows the sign-in form.
  return useQuery({
    queryKey: ['cwc', 'me'],
    queryFn: () =>
      api<ClientMe>(`${C}/me`).catch((e: unknown) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return null;
        throw e;
      }),
    retry: false,
  });
}

export function useClientPresentation(enabled: boolean) {
  return useQuery({ enabled, queryKey: ['cwc', 'presentation'], queryFn: () => api<ClientPresentation>(`${C}/presentation`) });
}

export function usePortalComments(type: ClientSubjectType, id: string | null) {
  return useQuery({ enabled: !!id, queryKey: ['cwc', 'comments', type, id], queryFn: () => api<ClientCommentRow[]>(`${C}/comments/${type}/${id}`) });
}

export function usePortalMessages(enabled: boolean) {
  return useQuery({ enabled, queryKey: ['cwc', 'messages'], queryFn: () => api<ClientMessageRow[]>(`${C}/messages`), refetchInterval: 5_000 });
}

export function usePortalSlots(enabled: boolean) {
  return useQuery({ enabled, queryKey: ['cwc', 'slots'], queryFn: () => api<{ timeZone: string; slotMinutes: number; days: ClientSlotDay[] }>(`${C}/meetings/slots`), refetchInterval: 60_000 });
}

export function usePortalMeetings(enabled: boolean) {
  return useQuery({ enabled, queryKey: ['cwc', 'meetings'], queryFn: () => api<ClientMeetingRow[]>(`${C}/meetings`) });
}

export function usePortalMutations() {
  const qc = useQueryClient();
  const opts = { onSuccess: () => qc.invalidateQueries({ queryKey: ['cwc'] }) };
  return {
    login: useMutation({ mutationFn: (input: { username: string; password: string }) => api<void>(`${C}/login`, { method: 'POST', json: input }), ...opts }),
    logout: useMutation({
      mutationFn: () => api<void>(`${C}/logout`, { method: 'POST' }),
      onSuccess: () => {
        qc.removeQueries({ queryKey: ['cwc'] });
        qc.setQueryData(['cwc', 'me'], null);
      },
    }),
    forgot: useMutation({ mutationFn: (username: string) => api<{ ok: true }>(`${C}/password/forgot`, { method: 'POST', json: { username } }) }),
    reset: useMutation({ mutationFn: (input: { token: string; password: string }) => api<void>(`${C}/password/reset`, { method: 'POST', json: input }) }),
    changePassword: useMutation({ mutationFn: (input: { current: string; password: string }) => api<void>(`${C}/password/change`, { method: 'POST', json: input }) }),
    comment: useMutation({ mutationFn: (input: { subjectType: ClientSubjectType; subjectId: string; body: string }) => api<ClientCommentRow>(`${C}/comments`, { method: 'POST', json: input }), ...opts }),
    editComment: useMutation({ mutationFn: ({ id, body }: { id: string; body: string }) => api<ClientCommentRow>(`${C}/comments/${id}`, { method: 'PATCH', json: { body } }), ...opts }),
    deleteComment: useMutation({ mutationFn: (id: string) => api<void>(`${C}/comments/${id}`, { method: 'DELETE' }), ...opts }),
    react: useMutation({ mutationFn: (input: { subjectType: ClientSubjectType; subjectId: string; kind: ClientReactionKind }) => api<{ on: boolean; counts: Partial<Record<ClientReactionKind, number>> }>(`${C}/reactions`, { method: 'POST', json: input }), ...opts }),
    send: useMutation({ mutationFn: (body: string) => api<ClientMessageRow>(`${C}/messages`, { method: 'POST', json: { body } }), ...opts }),
    sendFile: useMutation({ mutationFn: ({ file, body }: { file: File; body?: string }) => rawUpload<ClientMessageRow>(`${C}/messages/files${qs({ name: file.name, body })}`, file), ...opts }),
    requestAccess: useMutation({ mutationFn: ({ id, note }: { id: string; note?: string }) => api<{ requested: true }>(`${C}/documents/${id}/access`, { method: 'POST', json: note ? { note } : {} }), ...opts }),
    requestMeeting: useMutation({ mutationFn: (input: { type: string; subject: string; description?: string | null; agenda?: string | null; preferredContact?: string | null; startAt: string; timeZone: string }) => api<ClientMeetingRow>(`${C}/meetings`, { method: 'POST', json: input }), ...opts }),
    cancelMeeting: useMutation({ mutationFn: (id: string) => api<ClientMeetingRow>(`${C}/meetings/${id}/cancel`, { method: 'POST' }), ...opts }),
  };
}

/** Fire-and-forget activity the client's browser reports (opened a section, a link, a video). */
export function reportEvent(ev: ClientEvent): void {
  void api<void>(`${C}/events`, { method: 'POST', json: ev }).catch(() => undefined);
}

export function heartbeat(section: ClientSection | null): Promise<{ unreadMessages: number } | null> {
  return api<{ unreadMessages: number }>(`${C}/heartbeat`, { method: 'POST', json: section ? { section } : {} }).catch(() => null);
}

export async function openPasswordLink(token: string): Promise<{ username: string; password: string; organization: string; loginUrl: string }> {
  return api(`${C}/password-links/${encodeURIComponent(token)}`, { method: 'POST' });
}

export const portalFileUrl = (id: string, inline = false) => `/api/v1${C}/documents/${id}/file${inline ? '?inline=1' : ''}`;
export const portalItemImageUrl = (id: string) => `/api/v1${C}/items/${id}/image`;
export const portalLogoUrl = `/api/v1${C}/logo`;
export const portalMessageFileUrl = (id: string) => `/api/v1${C}/messages/${id}/file`;
