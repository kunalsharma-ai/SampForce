'use client';

import type { EmailLookupResult, EmailStatusInfo } from '@dealflow/types';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { api } from './api';

/*
 * The Email Verifier's status for any address shown in SampForce (ADR 0110). Every icon asks for its own address;
 * the asks made in the same moment are sent as one request, and each address is cached under
 * ['email-status', address], so a check finishing anywhere refreshes the icon everywhere.
 */

export const EMAIL_STATUS_KEY = 'email-status';
const BATCH_MS = 30;
const MAX_PER_REQUEST = 500;

type Waiter = { resolve: (v: EmailStatusInfo) => void; reject: (e: unknown) => void };
let waiting = new Map<string, Waiter[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

export const normEmail = (email: string | null | undefined): string | null => {
  const e = (email ?? '').trim().toLowerCase();
  return e.includes('@') ? e : null;
};

async function flush() {
  timer = null;
  const batch = waiting;
  waiting = new Map();
  const emails = [...batch.keys()];
  for (let i = 0; i < emails.length; i += MAX_PER_REQUEST) {
    const chunk = emails.slice(i, i + MAX_PER_REQUEST);
    try {
      const res = await api<EmailLookupResult>('/email-verifier/lookup', { method: 'POST', json: { emails: chunk } });
      for (const e of chunk) for (const w of batch.get(e) ?? []) w.resolve(res[e] ?? empty);
    } catch (err) {
      for (const e of chunk) for (const w of batch.get(e) ?? []) w.reject(err);
    }
  }
}

const empty: EmailStatusInfo = { status: null, reason: null, checkedAt: null, queued: false, guessed: false, guessPattern: null, guessFrom: null, role: false, disposable: false, free: false };

function load(email: string): Promise<EmailStatusInfo> {
  return new Promise((resolve, reject) => {
    waiting.set(email, [...(waiting.get(email) ?? []), { resolve, reject }]);
    timer ??= setTimeout(() => void flush(), BATCH_MS);
  });
}

/** The status of one address; undefined while loading or when there is no address. */
export function useEmailStatus(email: string | null | undefined) {
  const key = normEmail(email);
  return useQuery({
    queryKey: [EMAIL_STATUS_KEY, key],
    queryFn: () => load(key!),
    enabled: !!key,
    staleTime: 60_000,
    // A queued address is re-read until its check is done (most finish within a few seconds).
    refetchInterval: (q) => (q.state.data?.queued ? 1_500 : false),
    retry: false,
  });
}

/** After checks or new addresses: every icon reads its status again. */
export function refreshEmailStatuses(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: [EMAIL_STATUS_KEY] });
}

/** Puts statuses the page already has into the cache, so their icons need no request. */
export function primeEmailStatuses(qc: QueryClient, rows: ({ email: string } & EmailStatusInfo)[]): void {
  for (const r of rows) {
    const { email, status, reason, checkedAt, queued, guessed, guessPattern, guessFrom, role, disposable, free } = r;
    qc.setQueryData([EMAIL_STATUS_KEY, email], { status, reason, checkedAt, queued, guessed, guessPattern, guessFrom, role, disposable, free } satisfies EmailStatusInfo);
  }
}
