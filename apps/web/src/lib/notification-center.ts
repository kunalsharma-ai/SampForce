'use client';

import {
  type CenterNotification,
  type MeResponse,
  DEFAULT_NOTIFICATION_PREFERENCES,
  notificationCategoryOf,
  notificationChimes,
  notificationPopsUp,
  type NotificationFilter,
  type NotificationPage,
  type NotificationPreferences,
  type NotificationSectionKey,
  type NotificationSummary,
  notificationTone,
  type SoundEvent,
  soundEventOf,
} from '@dealflow/types';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { api } from './api';
import { playSoundEvents, setSoundPreferences } from './sound-effects';
import { BURST, type OnScreenCard, onScreenKindOf, onScreenTestsOptedOut, useOnScreen } from './on-screen';

/*
 * The Notification Center in the browser (ADR 0075). One summary query feeds the bell, the home card and every
 * section's badge; one tab at a time holds the live connection and tells the others, so a new notification chimes
 * once, however many tabs are open, and never for what was already there when SampForce opened.
 */

export const SUMMARY_KEY = ['notifications', 'summary'] as const;
const PREFS_KEY = ['notifications', 'preferences'] as const;
const CHANNEL = 'sampforce-notifications';
const LOCK = 'sampforce-notifications-live';
/** The newest notification this browser has already announced, shared by its tabs. */
const HEARD_KEY = 'sampforce:notifications:heard';

/** Counts each arrival so the bell can swing once per new notification. */
export const useArrivals = create<{ count: number; bump: () => void }>((set) => ({ count: 0, bump: () => set((s) => ({ count: s.count + 1 })) }));

export function useNotificationSummary(enabled = true) {
  return useQuery({ enabled, queryKey: SUMMARY_KEY, queryFn: () => api<NotificationSummary>('/notifications/summary'), refetchInterval: 60_000, refetchOnWindowFocus: true });
}

export interface ListParams {
  filter?: NotificationFilter;
  section?: NotificationSectionKey;
  link?: string;
  limit?: number;
}

function listPath(p: ListParams, before?: string | null): string {
  const q = new URLSearchParams();
  if (p.filter && p.filter !== 'all') q.set('filter', p.filter);
  if (p.section) q.set('section', p.section);
  if (p.link) q.set('link', p.link);
  q.set('limit', String(p.limit ?? 20));
  if (before) q.set('before', before);
  return `/notifications?${q.toString()}`;
}

/** One list of notifications (the bell's tab, the history page, a section's strip), with "load more". */
export function useNotificationList(p: ListParams, enabled = true) {
  return useInfiniteQuery({
    enabled,
    queryKey: ['notifications', 'list', p.filter ?? 'all', p.section ?? null, p.link ?? null, p.limit ?? 20],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<NotificationPage>(listPath(p, pageParam)),
    getNextPageParam: (last) => last.next,
  });
}

export function useNotificationActions() {
  const qc = useQueryClient();
  // Reading notifications never changes the person's preferences, so those are left alone.
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'], predicate: (q) => q.queryKey[1] !== 'preferences' });
  // Mutation keys under ['notifications', ...] tell the workspace's mutation sounds to stay quiet for these.
  const read = useMutation({ mutationKey: ['notifications', 'read'], mutationFn: (ids: string[] | 'all') => api<{ updated: number }>('/notifications/read', { method: 'POST', json: { ids } }), onSuccess: refresh });
  const readSection = useMutation({ mutationKey: ['notifications', 'read-section'], mutationFn: (section: NotificationSectionKey) => api<{ updated: number }>('/notifications/read', { method: 'POST', json: { section } }), onSuccess: refresh });
  const unread = useMutation({ mutationKey: ['notifications', 'unread'], mutationFn: (id: string) => api<{ updated: number }>(`/notifications/${id}/unread`, { method: 'POST' }), onSuccess: refresh });
  return { read, readSection, unread };
}

export function useNotificationPreferences(enabled = true) {
  return useQuery({ enabled, queryKey: PREFS_KEY, queryFn: () => api<NotificationPreferences>('/notifications/preferences'), staleTime: 5 * 60_000 });
}

export function useSaveNotificationPreferences() {
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationKey: ['notifications', 'preferences'],
    mutationFn: (prefs: NotificationPreferences) => api<NotificationPreferences>('/notifications/preferences', { method: 'PUT', json: prefs }),
    onSuccess: (saved) => qc.setQueryData(PREFS_KEY, saved),
  });
  // The switch moves at once (a controlled checkbox must see its new value in the same click, so this is not left to
  // the mutation's own onMutate, which runs a moment later); if saving fails it goes back to what is stored.
  const mutate = (prefs: NotificationPreferences, opts?: { onSettled?: () => void }) => {
    // A refresh already on its way would bring back the old choice over the new one.
    void qc.cancelQueries({ queryKey: PREFS_KEY }, { revert: false });
    const before = qc.getQueryData<NotificationPreferences>(PREFS_KEY);
    qc.setQueryData(PREFS_KEY, prefs);
    mutation.mutate(prefs, { onError: () => before && qc.setQueryData(PREFS_KEY, before), onSettled: opts?.onSettled });
  };
  return { ...mutation, mutate };
}

/** Opens a notification: marks it read and goes to its page. */
export function useOpenNotification() {
  const router = useRouter();
  const { read } = useNotificationActions();
  return (n: CenterNotification) => {
    if (!n.readAt) read.mutate([n.id]);
    if (n.link) router.push(n.link);
  };
}

function readHeard(): number {
  try {
    return Number(localStorage.getItem(HEARD_KEY) ?? 0) || 0;
  } catch {
    return 0;
  }
}
function writeHeard(ms: number) {
  try {
    if (ms > readHeard()) localStorage.setItem(HEARD_KEY, String(ms));
  } catch {
    // Private windows may refuse storage; the tab still remembers for itself.
  }
}

type Message = { kind: 'summary'; summary: NotificationSummary } | { kind: 'arrived' } | { kind: 'cards'; cards: OnScreenCard[] };

/** The on-screen cards for notifications that just arrived, by the person's preferences (spec section 9). */
export function cardsFor(fresh: CenterNotification[], prefs: NotificationPreferences): OnScreenCard[] {
  const popping = fresh.filter((n) => notificationPopsUp(prefs, n.type, notificationCategoryOf));
  const cards: OnScreenCard[] = popping.map((n) => ({
    id: n.id,
    notificationId: n.id,
    kind: onScreenKindOf(n.type),
    title: n.title,
    body: n.body,
    href: n.link,
    from: n.sender?.name ?? null,
    sticky: notificationTone(n) === 'action',
  }));
  // A burst (a day's recurring tasks, a teammate's busy minute) shows the newest few and one card for the rest, so
  // nobody is buried in pop-ups. The rest are in the bell as always.
  if (cards.length <= BURST) return cards;
  const rest = cards.slice(0, cards.length - (BURST - 1));
  return [{ id: `burst:${rest.map((c) => c.id).join(',').slice(0, 200)}`, kind: 'summary', title: '', count: rest.length, href: '/app/notifications' }, ...cards.slice(-(BURST - 1))];
}

/**
 * The kind of event a notification sounds like (ADR 0143). An urgent or action-required notice that no rule knows
 * sounds like a warning rather than the quiet "everything else" sound.
 */
export function notificationSoundEvent(n: Pick<CenterNotification, 'type' | 'priority' | 'actionRequired'>): SoundEvent {
  const event = soundEventOf(n.type);
  return event === 'general' && notificationTone(n) !== 'normal' ? 'warning' : event;
}

/** Shows cards in this tab, when the tab is the one on screen (a hidden tab shows nothing, and never later). */
function showCards(cards: OnScreenCard[]) {
  if (!cards.length || document.visibilityState !== 'visible' || onScreenTestsOptedOut()) return;
  useOnScreen.getState().push(cards);
}

/**
 * Keeps the summary live. Mounted once, in the header. The tab holding the lock waits on the server; when something
 * new arrives it refreshes every tab, rings the chime (once, by the person's preferences) and, with SampForce in the
 * background, shows the browser's own notification.
 */
export function useNotificationLive(enabled: boolean) {
  const qc = useQueryClient();
  const router = useRouter();
  const bump = useArrivals((s) => s.bump);
  const prefs = useNotificationPreferences(enabled).data;
  const prefsRef = useRef<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  prefsRef.current = prefs ?? DEFAULT_NOTIFICATION_PREFERENCES;
  // Every sound in the workspace (chat, own actions) plays by these preferences.
  setSoundPreferences(prefs);
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
    // Everything there when this tab took over counts as already heard: no chime on opening SampForce. Server times
    // only, so a wrong clock on the computer changes nothing.
    let heard = readHeard();
    let latest: string | null = null;

    const apply = (s: NotificationSummary) => {
      const prev = qc.getQueryData<NotificationSummary>(SUMMARY_KEY);
      // The workspace above changed what this person may use (ADR 0135): reload it, so the menu and pages follow.
      const me = qc.getQueryData<MeResponse>(['me']);
      if (s.accessStamp !== undefined && me && (s.accessStamp ?? null) !== (me.accessStamp ?? null)) {
        void qc.invalidateQueries({ queryKey: ['me'] });
        void qc.invalidateQueries({ queryKey: ['navigation'] });
        void qc.invalidateQueries({ queryKey: ['workspaces'] });
      }
      qc.setQueryData(SUMMARY_KEY, s);
      if (s.latestAt && s.latestAt !== prev?.latestAt) void qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
      latest = s.latestAt ?? latest;
    };

    const announce = async () => {
      const page = await api<NotificationPage>('/notifications?filter=unread&limit=10', { signal: stop.signal });
      const fresh = page.items.filter((n) => new Date(n.createdAt).getTime() > heard).reverse();
      if (!fresh.length) return;
      heard = Math.max(heard, ...fresh.map((n) => new Date(n.createdAt).getTime()));
      writeHeard(heard);
      bump();
      channel?.postMessage({ kind: 'arrived' } satisfies Message);
      const p = prefsRef.current;
      // The on-screen cards: in this tab and in every other open tab, which each show them only if on screen.
      const cards = cardsFor(fresh, p);
      if (cards.length) {
        showCards(cards);
        channel?.postMessage({ kind: 'cards', cards } satisfies Message);
      }
      const ringing = fresh.filter((n) => notificationChimes(p, n.type, notificationCategoryOf));
      // One sound for the batch: the most important kind of event among them (ADR 0143).
      if (ringing.length) playSoundEvents(ringing.map(notificationSoundEvent), 'notification');
      if (p.desktop && typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState === 'hidden') {
        for (const n of fresh.slice(-3)) {
          try {
            const shown = new Notification(n.title, { body: n.body ?? undefined, tag: n.id, icon: '/brand/sampforce-icon-512.png', silent: true });
            shown.onclick = () => {
              window.focus();
              if (n.link) routerRef.current.push(n.link);
              shown.close();
            };
          } catch {
            // Some browsers only allow notifications from a service worker; the bell still shows it.
          }
        }
      }
    };

    if (channel) {
      channel.onmessage = (e: MessageEvent<Message>) => {
        if (e.data.kind === 'summary') apply(e.data.summary);
        if (e.data.kind === 'cards') showCards(e.data.cards);
        if (e.data.kind === 'arrived') {
          heard = Math.max(heard, readHeard());
          bump();
        }
      };
    }

    // An automated browser (navigator.webdriver) asks without holding the request and waits between asks, so
    // "the page has settled" checks (no request open for half a second) still work; people get the held request.
    const hold = typeof navigator !== 'undefined' && navigator.webdriver ? 0 : 25;
    const loop = async () => {
      let backoff = 2_000;
      // Shares the bell's own summary read (same query), so opening a page asks for the summary once, not twice.
      latest = (await qc.fetchQuery({ queryKey: SUMMARY_KEY, queryFn: () => api<NotificationSummary>('/notifications/summary'), staleTime: 10_000 }).catch(() => null))?.latestAt ?? null;
      if (stop.signal.aborted) return;
      heard = Math.max(readHeard(), latest ? Date.parse(latest) : 0);
      while (!stop.signal.aborted) {
        try {
          const after = latest ?? '1970-01-01T00:00:00.000Z';
          const access = qc.getQueryData<MeResponse>(['me'])?.accessStamp ?? '';
          const s = await api<NotificationSummary>(`/notifications/wait?after=${encodeURIComponent(after)}&wait=${hold}&access=${encodeURIComponent(access)}`, { signal: stop.signal });
          const isNew = !!s.latestAt && s.latestAt !== latest;
          apply(s);
          channel?.postMessage({ kind: 'summary', summary: s } satisfies Message);
          if (isNew) await announce().catch(() => undefined);
          backoff = 2_000;
          if (!hold) await new Promise((r) => setTimeout(r, 2_500));
        } catch {
          if (stop.signal.aborted) return;
          await new Promise((r) => setTimeout(r, backoff));
          backoff = Math.min(backoff * 2, 30_000);
        }
      }
    };

    // One tab holds the live connection (Web Locks); without them, every tab keeps its own.
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      void navigator.locks.request(LOCK, { signal: stop.signal }, () => loop()).catch(() => undefined);
    } else {
      void loop();
    }
    return () => {
      stop.abort();
      channel?.close();
    };
  }, [enabled, qc, bump]);
}

/** Asks the browser for permission to show notifications; resolves to whether it was granted. */
export async function askDesktopPermission(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission()) === 'granted';
}
