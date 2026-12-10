import type { TenantTx } from '@dealflow/database';
import { type ConsolePlanTerms, PLAN_CATALOG, SUPPORT_LEVELS } from '@dealflow/types';

/**
 * A plan's sales terms as the Console Admin stored them (ADR 0071), with the shipped values for anything not set.
 * Same reading as the Console's own plan list.
 */
export function planTermsOf(code: string, terms: unknown): ConsolePlanTerms {
  const s = (terms && typeof terms === 'object' ? terms : {}) as Partial<ConsolePlanTerms>;
  const shipped = PLAN_CATALOG.find((p) => p.code === code);
  return {
    description: typeof s.description === 'string' ? s.description : (shipped?.audience ?? null),
    priceCents: typeof s.priceCents === 'number' ? s.priceCents : s.priceCents === null ? null : shipped?.monthly !== null && shipped?.monthly !== undefined ? shipped.monthly * 100 : null,
    currency: typeof s.currency === 'string' ? s.currency : 'USD',
    billingFrequency: s.billingFrequency === 'YEAR' ? 'YEAR' : 'MONTH',
    supportLevel: SUPPORT_LEVELS.includes(s.supportLevel as never) ? s.supportLevel! : 'STANDARD',
    durationMonths: typeof s.durationMonths === 'number' && s.durationMonths >= 1 ? s.durationMonths : s.billingFrequency === 'YEAR' ? 12 : 1,
    autoRenew: typeof s.autoRenew === 'boolean' ? s.autoRenew : true,
    upgradeTo: Array.isArray(s.upgradeTo) ? s.upgradeTo.filter((x): x is string => typeof x === 'string') : [],
    available: typeof s.available === 'boolean' ? s.available : true,
  };
}

/** The name people see for a plan: the shipped catalogue name, else the Console's. */
export async function planDisplayName(tx: Pick<TenantTx, 'plan'>, code: string): Promise<string> {
  const shipped = PLAN_CATALOG.find((p) => p.code === code)?.name;
  if (shipped) return shipped;
  return (await tx.plan.findUnique({ where: { code }, select: { name: true } }))?.name ?? code;
}
