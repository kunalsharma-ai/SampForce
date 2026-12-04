import Constants from 'expo-constants';
import { getLocales } from 'expo-localization';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { deviceInfo } from './device';
import { currentLanguage, pickLanguage, setLanguage } from './i18n';
import { effectiveLook, LookStore, type PersonalLook } from './look';
import { RememberingTokens } from './api';
import { SessionController, type SessionState, type SyncInfo } from './session-controller';
import { plainStore, secureTokens } from './storage';
import { type Theme, themeFor } from './theme';

setLanguage(pickLanguage(getLocales().map((l) => l.languageTag)));

const DEFAULT_SERVER = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? 'https://app.sampforce.com';

const tokens = new RememberingTokens(secureTokens);
const controller = new SessionController({ tokens, kv: plainStore, device: deviceInfo, defaultServer: DEFAULT_SERVER, language: currentLanguage, remember: (r) => tokens.setRemember(r) });
/** The person's own look and sound choices on this phone (ADR 0122). */
export const lookStore = new LookStore(plainStore);

const Ctx = createContext<SessionController>(controller);

export function SessionProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    void lookStore.load();
    void controller.start();
    // Coming back to the app checks the session again: a block, a sign-out elsewhere or a new configuration version
    // shows at once. In the background the live link to the configuration stops, to save battery and data.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && controller.state.status !== 'signedOut' && controller.state.status !== 'mfa') void controller.reload();
      if (s === 'background') controller.pauseLive();
    });
    return () => sub.remove();
  }, []);
  return <Ctx.Provider value={controller}>{children}</Ctx.Provider>;
}

export function useController(): SessionController {
  return useContext(Ctx);
}

export function useSession(): SessionState {
  const c = useController();
  return useSyncExternalStore(
    (fn) => c.subscribe(fn),
    () => c.state,
  );
}

/** The signed-in state; screens under (app) only render while signed in. */
export function useSignedIn() {
  const s = useSession();
  if (s.status !== 'signedIn') throw new Error('Not signed in');
  return s;
}

export function useLook(): PersonalLook {
  return useSyncExternalStore(
    (fn) => lookStore.subscribe(fn),
    () => lookStore.current,
  );
}

export function useSync(): SyncInfo {
  const c = useController();
  return useSyncExternalStore(
    (fn) => c.subscribeSync(fn),
    () => c.sync,
  );
}

/**
 * The colours to draw with: the Super Workspace's allowed looks and default, the person's own choice among them, and
 * the phone's light/dark setting when the mode follows the phone. Before sign-in: SampForce's Ember look.
 */
export function useTheme(): Theme {
  const s = useSession();
  const mine = useLook();
  const system = useColorScheme() === 'dark';
  const c = useController();
  const signedIn = s.status === 'signedIn';
  // Before sign-in: the look of the organisation last signed in on this phone, else SampForce's Ember.
  const last = signedIn ? null : c.rememberedLook;
  const branding = useMemo(() => (signedIn ? s.config.branding : last ? { primaryColor: last.primaryColor, accentColor: last.accentColor, theme: undefined } : null), [signedIn, s, last]);
  const appearance = signedIn ? s.config.appearance : (last?.appearance ?? null);
  const look = useMemo(() => (appearance ? effectiveLook(appearance, mine, branding?.theme) : { mode: mine.mode ?? 'system', palette: mine.palette ?? 'ember' }), [appearance, mine, branding?.theme]);
  return useMemo(() => themeFor(look, branding, system), [look, branding, system]);
}

/**
 * Loads something from the API for a screen, handing blocks and sign-outs to the session so the whole app follows.
 * `reload` fetches again; `error` is the message to show.
 */
export function useApi<T>(path: string | null) {
  const c = useController();
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: !!path });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    c.api
      .get<T>(path)
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((e: unknown) => {
        if (!live || c.report(e)) return;
        setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : 'Something went wrong. Try again.' }));
      });
    return () => {
      live = false;
    };
  }, [c, path, n]);
  // A stable function, so screens can reload on focus without looping.
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { ...state, reload };
}
