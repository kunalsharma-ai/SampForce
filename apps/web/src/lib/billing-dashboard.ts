import type {
  BillingDashboard,
  BillingInvoiceDocument,
  BillingPaymentRow,
  BillingRequestCreateInput,
  BillingRequestDetail,
  BillingRequestRow,
  InvoiceRow,
  PaymentSubmitInput,
  BillingUsageHistory,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { fmtLocale } from '@/lib/i18n/locale';

/** Data hooks for the Super Workspace billing dashboard and its requests to Sampledge (ADR 0147). */

export function useBillingDashboard() {
  return useQuery({ queryKey: ['billing', 'dashboard'], queryFn: () => api<BillingDashboard>('/billing/dashboard') });
}

export function useUsageHistory(from: string, to: string) {
  return useQuery({ queryKey: ['billing', 'usage-history', from, to], queryFn: () => api<BillingUsageHistory>(`/billing/usage-history?from=${from}&to=${to}`), enabled: !!from && !!to && from <= to });
}

export function useBillingRequests() {
  return useQuery({ queryKey: ['billing', 'requests'], queryFn: () => api<BillingRequestRow[]>('/billing/requests') });
}

export function useBillingRequest(id: string | null) {
  return useQuery({ enabled: !!id, queryKey: ['billing', 'requests', id], queryFn: () => api<BillingRequestDetail>(`/billing/requests/${id}`) });
}

export function useBillingPayments() {
  return useQuery({ queryKey: ['billing', 'payments'], queryFn: () => api<BillingPaymentRow[]>('/billing/payments') });
}

export function useAllInvoices() {
  return useQuery({ queryKey: ['billing', 'invoices'], queryFn: () => api<InvoiceRow[]>('/billing/invoices') });
}

export function useInvoiceDocument(id: string) {
  return useQuery({ queryKey: ['billing', 'invoice', id], queryFn: () => api<BillingInvoiceDocument>(`/billing/invoices/${id}/document`) });
}

/** Every billing change refreshes the whole billing page: dashboard, requests, invoices and payments. */
export function useBillingRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['billing'] });
}

export function useCreateBillingRequest() {
  const refresh = useBillingRefresh();
  return useMutation({ mutationFn: (input: BillingRequestCreateInput) => api<BillingRequestDetail>('/billing/requests', { method: 'POST', json: input }), onSuccess: () => refresh() });
}

export function useBillingRequestAction(id: string) {
  const refresh = useBillingRefresh();
  return useMutation({
    mutationFn: ({ path, body }: { path: 'messages' | 'quotation/seen' | 'quotation/accept' | 'quotation/changes' | 'withdraw'; body?: object }) =>
      api<BillingRequestDetail>(`/billing/requests/${id}/${path}`, { method: 'POST', json: body ?? {} }),
    onSuccess: () => refresh(),
  });
}

export function useSubmitPayment(invoiceId: string) {
  const refresh = useBillingRefresh();
  return useMutation({ mutationFn: (input: PaymentSubmitInput) => api<BillingPaymentRow>(`/billing/invoices/${invoiceId}/payments`, { method: 'POST', json: input }), onSuccess: () => refresh() });
}

export function formatMoney(cents: number | null | undefined, currency: string): string {
  if (cents === null || cents === undefined) return '—';
  try {
    return new Intl.NumberFormat(fmtLocale(), { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}

export const formatNumber = (n: number) => new Intl.NumberFormat(fmtLocale()).format(n);

export const formatDay = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(fmtLocale(), { year: 'numeric', month: 'short', day: 'numeric' }) : '—';

export const formatDayTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(fmtLocale(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

/** Share used, 0-100, of a limit; null when unlimited. */
export function shareUsed(used: number, limit: number | null): number | null {
  if (limit === null) return null;
  if (limit <= 0) return used > 0 ? 100 : 100;
  return Math.min(100, Math.round((used / limit) * 100));
}

/** The alert band a share falls in: the thresholds people are warned at. */
export function band(share: number | null): 'ok' | 'notice' | 'warning' | 'full' {
  if (share === null) return 'ok';
  if (share >= 100) return 'full';
  if (share >= 90) return 'warning';
  if (share >= 75) return 'notice';
  return 'ok';
}
