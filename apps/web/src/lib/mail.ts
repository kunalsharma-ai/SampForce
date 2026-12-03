'use client';

import type { MailFolderRow, MailListQuery, MailMessageDetail, MailMessageRow, MailStatus } from '@dealflow/types';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from './api';

/** A person's own mailbox (ADR 0111) and the shared accounts given to them (ADR 0116). */
export function useMailStatus() {
  return useQuery({ queryKey: ['mail', 'status'], queryFn: () => api<MailStatus>('/mail/status') });
}

/**
 * `?account=<id>` for a shared email account from Communication Settings (ADR 0116); nothing for the person's own
 * mailbox. Every Mail request carries it, and the server checks the permission on each one.
 */
export function withAccount(path: string, accountId: string | null | undefined): string {
  if (!accountId) return path;
  return `${path}${path.includes('?') ? '&' : '?'}account=${encodeURIComponent(accountId)}`;
}

export function useMailFolders(enabled: boolean, accountId: string | null = null) {
  return useQuery({ enabled, queryKey: ['mail', 'folders', accountId], queryFn: () => api<MailFolderRow[]>(withAccount('/mail/folders', accountId)) });
}

export function useMailMessages(q: Omit<MailListQuery, 'cursor' | 'limit'> | null, accountId: string | null = null) {
  return useInfiniteQuery({
    enabled: !!q?.folderId,
    queryKey: ['mail', 'messages', q, accountId],
    initialPageParam: '' as string,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ folderId: q!.folderId, filter: q!.filter ?? 'all', limit: '50' });
      if (q!.q) params.set('q', q!.q);
      if (pageParam) params.set('cursor', pageParam);
      if (accountId) params.set('account', accountId);
      return api<{ items: MailMessageRow[]; nextCursor: string | null; folder: MailFolderRow }>(`/mail/messages?${params}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useMailMessage(id: string | null, accountId: string | null = null) {
  return useQuery({ enabled: !!id, queryKey: ['mail', 'message', id, accountId], queryFn: () => api<MailMessageDetail>(withAccount(`/mail/messages/${id}`, accountId)) });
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
