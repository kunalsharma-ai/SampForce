'use client';

import { type UsageMeterKey, type UsageMeterStatus, type UsageStatusResponse } from '@dealflow/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { api, CHANGE_EVENT } from './api';

/** Fired on window when the API refuses a counted action because a usage limit is used up (ADR 0140). */
export const USAGE_EVENT = 'sampforce:usage';

/**
 * What the caller's organisation and workspace have left of every counted action (ADR 0140). Read again after any
 * change goes through, after a refusal, and at the moment a used-up limit starts again, so a locked button opens by
 * itself when the day turns.
 */
export function useUsage(enabled = true) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['usage'],
    queryFn: () => api<UsageStatusResponse>('/usage'),
    enabled,
    staleTime: 30_000,
    refetchInterval: 5 * 60_000,
  });
  React.useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: ['usage'] }), 400);
    };
    window.addEventListener(CHANGE_EVENT, again);
    window.addEventListener(USAGE_EVENT, again);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(CHANGE_EVENT, again);
      window.removeEventListener(USAGE_EVENT, again);
    };
  }, [enabled, qc]);
  // Open again when the soonest used-up limit resets (timers longer than a day are left to the regular refetch).
  const next = query.data?.meters
    .map((m) => (m.blocked && m.unlocksAt ? new Date(m.unlocksAt).getTime() : null))
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b)[0];
  React.useEffect(() => {
    if (!next) return;
    const wait = next - Date.now() + 1_000;
    if (wait > 24 * 60 * 60 * 1000) return;
    const timer = setTimeout(() => void qc.invalidateQueries({ queryKey: ['usage'] }), Math.max(1_000, wait));
    return () => clearTimeout(timer);
  }, [next, qc]);
  return query;
}

/** One counted action's status; null until loaded or when it has no limits. */
export function useUsageMeter(meter: UsageMeterKey, enabled = true): UsageMeterStatus | null {
  const { data } = useUsage(enabled);
  const m = data?.meters.find((x) => x.meter === meter) ?? null;
  return m && (m.organisation.length || m.workspace.length) ? m : null;
}
