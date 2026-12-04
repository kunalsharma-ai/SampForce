import type { LinkedinTargets, LinkedinTargetsInput } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

/** The person's target roles for LinkedIn (ADR 0121), shared with the browser extension. */
const KEY = ['linkedin-targets'] as const;

export function useLinkedinTargets(enabled = true) {
  return useQuery({ enabled, queryKey: KEY, queryFn: () => api<LinkedinTargets>('/linkedin-targets') });
}

export function useSaveLinkedinTargets() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: LinkedinTargetsInput) => api<LinkedinTargets>('/linkedin-targets', { method: 'PUT', json: body }),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
}
