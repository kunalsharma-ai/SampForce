import type {
  DiscoveredStatus,
  DiscoveryConvertResult,
  DiscoveryFeed,
  DiscoveryHistoryPage,
  DiscoveryOptionInput,
  DiscoveryOptions,
  DiscoveryOptionUpdate,
  DiscoveryProfileInput,
  DiscoveryProfileRow,
  DiscoverySearchResult,
  DiscoverySettingsInput,
  DiscoverySettingsView,
  DiscoverySourceTest,
  DiscoverySourceTestInput,
} from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { api } from './api';

/** Company Discovery (ADR 0119): profiles, the list of 20, decisions, filter options and settings. */

const KEY = ['company-discovery'] as const;

export function useDiscoveryProfiles() {
  return useQuery({ queryKey: [...KEY, 'profiles'], queryFn: () => api<DiscoveryProfileRow[]>('/company-discovery/profiles') });
}

export function useDiscoveryFeed(profileId: string | null) {
  return useQuery({ enabled: !!profileId, queryKey: [...KEY, 'feed', profileId], queryFn: () => api<DiscoveryFeed>(`/company-discovery/profiles/${profileId}/feed`) });
}

export function useDiscoveryHistory(profileId: string | null, status: DiscoveredStatus, q: string, limit: number) {
  const qs = new URLSearchParams({ status, limit: String(limit), ...(q.trim() ? { q: q.trim() } : {}) }).toString();
  return useQuery({
    enabled: !!profileId,
    queryKey: [...KEY, 'history', profileId, qs],
    queryFn: () => api<DiscoveryHistoryPage>(`/company-discovery/profiles/${profileId}/companies?${qs}`),
    placeholderData: keepPreviousData,
  });
}

export function useDiscoveryOptions() {
  return useQuery({ queryKey: [...KEY, 'options'], queryFn: () => api<DiscoveryOptions>('/company-discovery/options') });
}

export function useDiscoverySettings() {
  return useQuery({ queryKey: [...KEY, 'settings'], queryFn: () => api<DiscoverySettingsView>('/company-discovery/settings') });
}

/** How long a converted or dismissed card takes to leave (discovery.css cd-leave); the list changes after it. */
const LEAVE_MS = 450;
const afterLeave = <T,>(p: Promise<T>): Promise<T> => Promise.all([p, new Promise((r) => setTimeout(r, LEAVE_MS))]).then(([v]) => v);

export function useDiscoveryMutations(profileId: string | null) {
  const qc = useQueryClient();
  const setFeed = (feed: DiscoveryFeed) => {
    if (feed.profileRemoved) {
      // Every company of the profile was decided and some converted: the server removed the profile, so it leaves.
      qc.setQueryData<DiscoveryProfileRow[]>([...KEY, 'profiles'], (rows) => rows?.filter((r) => r.id !== feed.profile.id));
      qc.removeQueries({ queryKey: [...KEY, 'feed', feed.profile.id] });
      announceRemoved(feed.profile.name);
      void qc.invalidateQueries({ queryKey: [...KEY, 'settings'] });
      return;
    }
    qc.setQueryData([...KEY, 'feed', feed.profile.id], feed);
    qc.setQueryData<DiscoveryProfileRow[]>([...KEY, 'profiles'], (rows) => rows?.map((r) => (r.id === feed.profile.id ? feed.profile : r)));
    void qc.invalidateQueries({ queryKey: [...KEY, 'history'] });
    void qc.invalidateQueries({ queryKey: [...KEY, 'settings'] });
  };
  const base = `/company-discovery/profiles/${profileId}`;
  return {
    search: useMutation({
      mutationFn: () => api<DiscoverySearchResult>(`${base}/search`, { method: 'POST' }),
      onSuccess: (r) => setFeed(r.feed),
    }),
    convert: useMutation({
      mutationFn: (ids: string[]) => afterLeave(api<DiscoveryConvertResult>(`${base}/convert`, { method: 'POST', json: { ids } })),
      onSuccess: (r) => {
        setFeed(r.feed);
        void qc.invalidateQueries({ queryKey: ['companies'] });
      },
    }),
    dismiss: useMutation({
      mutationFn: (ids: string[]) => afterLeave(api<DiscoveryFeed>(`${base}/dismiss`, { method: 'POST', json: { ids } })),
      onSuccess: setFeed,
    }),
    restore: useMutation({
      mutationFn: (ids: string[]) => api<DiscoveryFeed>(`${base}/restore`, { method: 'POST', json: { ids } }),
      onSuccess: setFeed,
    }),
  };
}

// ─── "Profile done" notice ───

let removedName: string | null = null;
const removedListeners = new Set<() => void>();
function announceRemoved(name: string | null) {
  removedName = name;
  for (const l of removedListeners) l();
}

/** The name of the profile that was just removed because all its companies were decided, and a way to clear it. */
export function useRemovedProfileNotice(): [string | null, () => void] {
  const name = React.useSyncExternalStore(
    (l) => {
      removedListeners.add(l);
      return () => removedListeners.delete(l);
    },
    () => removedName,
    () => null,
  );
  return [name, () => announceRemoved(null)];
}

export function useProfileMutations() {
  const qc = useQueryClient();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: [...KEY, 'profiles'] }), qc.invalidateQueries({ queryKey: [...KEY, 'options'] }), qc.invalidateQueries({ queryKey: [...KEY, 'feed'] })]);
  return {
    save: useMutation({
      mutationFn: ({ id, body }: { id: string | null; body: DiscoveryProfileInput }) =>
        api<DiscoveryProfileRow>(id ? `/company-discovery/profiles/${id}` : '/company-discovery/profiles', { method: id ? 'PUT' : 'POST', json: body }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<void>(`/company-discovery/profiles/${id}`, { method: 'DELETE' }),
      onSuccess: refresh,
    }),
  };
}

export function useOptionMutations() {
  const qc = useQueryClient();
  const set = (o: DiscoveryOptions) => qc.setQueryData([...KEY, 'options'], o);
  return {
    add: useMutation({ mutationFn: (body: DiscoveryOptionInput) => api<DiscoveryOptions>('/company-discovery/options', { method: 'POST', json: body }), onSuccess: set }),
    update: useMutation({ mutationFn: ({ id, body }: { id: string; body: DiscoveryOptionUpdate }) => api<DiscoveryOptions>(`/company-discovery/options/${id}`, { method: 'PUT', json: body }), onSuccess: set }),
    remove: useMutation({ mutationFn: (id: string) => api<DiscoveryOptions>(`/company-discovery/options/${id}`, { method: 'DELETE' }), onSuccess: set }),
  };
}

export function useSettingsMutations() {
  const qc = useQueryClient();
  return {
    save: useMutation({
      mutationFn: (body: DiscoverySettingsInput) => api<DiscoverySettingsView>('/company-discovery/settings', { method: 'PUT', json: body }),
      onSuccess: (s) => {
        qc.setQueryData([...KEY, 'settings'], s);
        void qc.invalidateQueries({ queryKey: [...KEY, 'feed'] });
      },
    }),
    test: useMutation({ mutationFn: (body: DiscoverySourceTestInput) => api<DiscoverySourceTest>('/company-discovery/settings/test', { method: 'POST', json: body }) }),
  };
}

/** Deterministic colours for a company's monogram, so the same company always looks the same. */
export function monogramHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s&]/gu, ' ').split(/\s+/).filter((w) => w && !/^(the|of|and|&)$/i.test(w));
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || name.slice(0, 2).toUpperCase();
}
