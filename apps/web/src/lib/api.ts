import { type ApiErrorBody, type DuplicateMatch, APPROVAL_REQUIRED, PASSWORD_CONFIRMATION_HEADER, PASSWORD_CONFIRMATION_REQUIRED } from '@dealflow/types';
import { approvalAsker, approvalAskOf } from './approval-asker';
import { passwordConfirmationAsker } from './password-confirmation';
import { soundForOwnRequest } from './sound-effects';
import { useRegional } from '@/stores/regional';

/**
 * The API writes its messages (errors, validation problems, sentences it composes) in the language this header
 * names, so they match the interface the person chose rather than the browser's own preference.
 */
export function languageHeader(): { 'accept-language': string } {
  return { 'accept-language': useRegional.getState().regional.language };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: { path: string; message: string }[],
    /** DUPLICATE_COMPANY / DUPLICATE_EMPLOYEE (ADR 0118): the saved records that already hold these details. */
    readonly duplicates?: DuplicateMatch[],
  ) {
    super(message);
  }
}

let refreshing: Promise<boolean> | null = null;

/** Sign-in steps answer 401 for wrong credentials; refreshing the session would not help them. */
const NO_REFRESH = /^\/(operator\/|client-portal\/|client-workspace\/|auth\/(login|register|refresh|logout|invitations|mfa\/verify))/;

/** Single-flight refresh so parallel 401s trigger one token rotation, not many. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/**
 * Calls the SampForce API through the same-origin proxy. On 401 it rotates the refresh token
 * once and retries; if that fails the caller receives the 401 and the shell redirects to sign-in.
 */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  const { json, headers, ...rest } = init;
  const res = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    ...rest,
    headers: { ...languageHeader(), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });

  // Operator sessions have no refresh token; only workspace sessions are refreshed.
  if (res.status === 401 && retry && !NO_REFRESH.test(path)) {
    if (await refreshSession()) return api<T>(path, init, false);
  }
  if (res.status === 204) {
    soundForOwnRequest(init.method ?? 'GET', path, json);
    return undefined as T;
  }

  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    // A destructive request needs the person's password first: ask, then send it again with the one-time pass.
    const ask = passwordConfirmationAsker();
    if (res.status === 403 && err?.code === PASSWORD_CONFIRMATION_REQUIRED && ask) {
      const pass = await ask({ method: (init.method ?? 'GET').toUpperCase(), path, message: err.message });
      if (!pass) throw new ApiError(0, 'CONFIRMATION_CANCELLED', 'Nothing was deleted.');
      return api<T>(path, { ...init, headers: { ...headers, [PASSWORD_CONFIRMATION_HEADER]: pass } }, retry);
    }
    // An Executive Workspace's delete needs the manager's approval first (ADR 0098): offer to ask for it. Nothing is
    // deleted either way; once approved, the Approvals page sends this same request again.
    const askApproval = approvalAsker();
    if (res.status === 403 && err?.code === APPROVAL_REQUIRED && askApproval) {
      const sent = await askApproval(approvalAskOf((init.method ?? 'GET').toUpperCase(), path, json, err.message, err.details));
      throw new ApiError(0, sent ? 'APPROVAL_REQUESTED' : 'APPROVAL_NOT_REQUESTED', sent ? 'Sent to your manager for approval. Nothing was deleted yet.' : 'Nothing was deleted.');
    }
    // A usage limit the Console set is used up (ADR 0140): buttons of that action lock until it resets.
    if (res.status === 429 && err?.code === 'USAGE_LIMIT_REACHED' && typeof window !== 'undefined') window.dispatchEvent(new Event('sampforce:usage'));
    throw new ApiError(
      res.status,
      err?.code ?? 'ERROR',
      err?.message ?? 'Something went wrong. Please try again.',
      err?.details,
      err?.duplicates,
    );
  }
  // A change went through: tell the celebration host, which asks the API whether it earned an achievement (ADR 0090).
  const method = (init.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && typeof window !== 'undefined' && !QUIET_CHANGES.test(path)) window.dispatchEvent(new Event(CHANGE_EVENT));
  // The person's own finished actions (a task completed, a work status submitted...) make their sound (ADR 0143).
  if (method !== 'GET') soundForOwnRequest(method, path, json);
  // A counted action went through (ADR 0140): what is left changed, so the usage notes read it again.
  if (method !== 'GET' && typeof window !== 'undefined' && COUNTED.test(path)) window.dispatchEvent(new Event('sampforce:usage'));
  return body as T;
}

/** Fired on window after every successful change (POST, PUT, PATCH, DELETE) made through api(). */
export const CHANGE_EVENT = 'sampforce:changed';
/** Calls that change nothing a person would celebrate (presence beats, reading notifications, the claim itself). */
/** The counted actions' paths (apps/api/src/usage/usage-routes.ts). */
const COUNTED = /^\/(companies\/[^/]+\/(enrich|find-people)|companies\/autofill-preview|company-discovery\/profiles\/[^/]+\/(search|convert)|email-verifier\/(check|verify)|email-campaigns\/[^/]+\/launch)(\?|$)/;
const QUIET_CHANGES = /^\/(achievements\/claim|availability\/beat|notifications\/|chat\/|auth\/)/;

/** Downloads a CSV export through the same refresh-aware path as JSON calls. */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  let res = await fetch(`/api/v1${path}`, { credentials: 'include', headers: languageHeader() });
  if (res.status === 401 && (await refreshSession())) res = await fetch(`/api/v1${path}`, { credentials: 'include', headers: languageHeader() });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? 'Download failed.');
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
