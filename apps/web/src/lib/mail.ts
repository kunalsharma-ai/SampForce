'use client';

import type { MailFolderRow, MailListQuery, MailMessageDetail, MailMessageRow, MailStatus } from '@dealflow/types';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from './api';

/** A person's own mailbox (ADR 0111). */
export function useMailStatus() {
  return useQuery({ queryKey: ['mail', 'status'], queryFn: () => api<MailStatus>('/mail/status') });
}

export function useMailFolders(enabled: boolean) {
  return useQuery({ enabled, queryKey: ['mail', 'folders'], queryFn: () => api<MailFolderRow[]>('/mail/folders') });
}

export function useMailMessages(q: Omit<MailListQuery, 'cursor' | 'limit'> | null) {
  return useInfiniteQuery({
    enabled: !!q?.folderId,
    queryKey: ['mail', 'messages', q],
    initialPageParam: '' as string,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ folderId: q!.folderId, filter: q!.filter ?? 'all', limit: '50' });
      if (q!.q) params.set('q', q!.q);
      if (pageParam) params.set('cursor', pageParam);
      return api<{ items: MailMessageRow[]; nextCursor: string | null; folder: MailFolderRow }>(`/mail/messages?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useMailMessage(id: string | null) {
  return useQuery({ enabled: !!id, queryKey: ['mail', 'message', id], queryFn: () => api<MailMessageDetail>(`/mail/messages/${id}`) });
}

/** Reads a chosen file as base64 (without the data: prefix) for /mail/send. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error ?? new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

/** "Ana Lopez <ana@x.com>" or the address alone. */
export const showAddress = (a: { name: string | null; address: string }) => (a.name ? `${a.name} <${a.address}>` : a.address);

/** Splits what someone typed in To / Cc into addresses. */
export function splitAddresses(text: string): string[] {
  return text
    .split(/[,;\s]+/)
    .map((s) => s.replace(/^.*<|>$/g, '').trim().toLowerCase())
    .filter(Boolean);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
