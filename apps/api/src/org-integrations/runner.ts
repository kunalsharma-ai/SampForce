import { Inject, Injectable } from '@nestjs/common';
import { buildTestRequest, type IntegrationEntry, IntegrationTemplateError, type IntegrationTestResult, type IntegrationValues, readPath } from '@dealflow/types';
import { API_ENV, type ApiEnv } from '../common/env';
import { UnsafeTargetError } from '../common/net-guard';
import { explainNetworkError } from '../common/network-error';
import { workspaceFetch } from '../common/trusted-targets';

const TIMEOUT_MS = 15_000;

/** The provider's own reason in an error answer, when it gives one in a common shape. */
function providerReason(json: unknown, text: string): string | null {
  const pick = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  if (json && typeof json === 'object') {
    const j = json as Record<string, unknown>;
    const nested = j.error && typeof j.error === 'object' ? (j.error as Record<string, unknown>) : null;
    const r = pick(nested?.message) ?? pick(j.error_description) ?? pick(j.message) ?? pick(j.error) ?? pick(j.detail) ?? pick(j.title) ?? pick((j.errors as { message?: unknown }[] | undefined)?.[0]?.message);
    if (r) return r.slice(0, 200);
  }
  const t = text.trim();
  return t && t.length < 200 && !t.startsWith('<') ? t : null;
}

/**
 * Sends a catalogue entry's connection test (ADR 0104). Only to servers a workspace may reach (public addresses, or
 * private ones the operator approved), never following redirects, and never logging the keys.
 */
@Injectable()
export class IntegrationRunner {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  /** Whether the entry has a test with these values (custom REST without a test path has none). */
  testable(entry: IntegrationEntry, values: IntegrationValues): boolean {
    try {
      return buildTestRequest(entry, values) !== null;
    } catch {
      return true;
    }
  }

  async test(entry: IntegrationEntry, values: IntegrationValues): Promise<IntegrationTestResult> {
    let req;
    try {
      req = buildTestRequest(entry, values);
    } catch (err) {
      if (err instanceof IntegrationTemplateError) return { ok: false, status: null, message: err.message, account: null, request: null };
      throw err;
    }
    if (!req) return { ok: false, status: null, message: 'There is nothing to test for this connection yet.', account: null, request: null };
    const url = new URL(req.url);
    const shown = `${req.method} ${url.origin}${url.pathname}`;
    const name = entry.name;
    let res: Response;
    try {
      res = await workspaceFetch(this.env, req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      const e = err as { name?: string };
      const message =
        err instanceof UnsafeTargetError ? err.message
        : e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `${name} did not answer within ${TIMEOUT_MS / 1000} seconds.`
        : explainNetworkError(err, name, url.hostname, url.port);
      return { ok: false, status: null, message, account: null, request: shown };
    }
    const text = (await res.text().catch(() => '')).slice(0, 100_000);
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    const reason = providerReason(json, text);
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: res.status, message: `${name} refused the keys (HTTP ${res.status})${reason ? `: ${reason}` : ''}. Check them and test again.`, account: null, request: shown };
    }
    if (res.status === 404) {
      return { ok: false, status: 404, message: `${name} answered HTTP 404: the address or account name looks wrong.`, account: null, request: shown };
    }
    if (res.status < 200 || res.status >= 300) {
      return { ok: false, status: res.status, message: `${name} answered HTTP ${res.status}${reason ? `: ${reason}` : ''}.`, account: null, request: shown };
    }
    const okPath = entry.test?.okPath;
    if (okPath && readPath(json, okPath) !== true) {
      return { ok: false, status: res.status, message: `${name} answered but did not accept the keys${reason ? `: ${reason}` : ''}.`, account: null, request: shown };
    }
    const accountPath = entry.test?.accountPath;
    const raw = accountPath ? readPath(json, accountPath) : null;
    const account = typeof raw === 'string' || typeof raw === 'number' ? String(raw).slice(0, 120) : null;
    return { ok: true, status: res.status, message: `${name} answered with these keys (HTTP ${res.status}).`, account, request: shown };
  }
}
