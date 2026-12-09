import { Injectable } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  BILLING_POLICY_SECTIONS,
  type BillingPolicies,
  type BillingPoliciesInput,
  type BillingPolicyKey,
  billingPoliciesSchema,
  type PaymentMethodInput,
  type PaymentMethodRow,
  paymentMethodSchema,
} from '@dealflow/types';
import { PrismaService } from '../common/prisma.service';
import type { OperatorContext } from '../operator/operator-auth';
import { writePlatformAudit } from '../operator/platform-audit';
import { BillingService } from './billing.service';

export const BILLING_POLICIES_KEY = 'billing_policies';
export const PAYMENT_METHODS_KEY = 'billing_payment_methods';

/**
 * What the Console Admin tells clients about billing (ADR 0147): the policy sections it wrote and the ways it accepts
 * payment. Nothing here has a default text: a section nobody wrote is not shown, so no policy is ever made up.
 */
@Injectable()
export class BillingSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
  ) {}

  async policies(): Promise<BillingPolicies> {
    const row = await this.prisma.platformSetting.findUnique({ where: { key: BILLING_POLICIES_KEY } });
    const parsed = row ? billingPoliciesSchema.safeParse(safeJson(row.value)) : null;
    const v = parsed?.success ? parsed.data : { sections: {} as Partial<Record<BillingPolicyKey, string>>, agreementUrl: null };
    return {
      sections: BILLING_POLICY_SECTIONS.map((s) => ({ key: s.key, title: s.title, body: (v.sections as Partial<Record<BillingPolicyKey, string>>)[s.key]?.trim() ?? '' })).filter((s) => s.body),
      agreementUrl: v.agreementUrl ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  async setPolicies(op: OperatorContext, input: BillingPoliciesInput, ip: string | null): Promise<BillingPolicies> {
    const before = await this.policies();
    const clean = { sections: Object.fromEntries(Object.entries(input.sections).filter(([, v]) => v.trim())), agreementUrl: input.agreementUrl };
    await this.prisma.platformSetting.upsert({ where: { key: BILLING_POLICIES_KEY }, create: { key: BILLING_POLICIES_KEY, value: JSON.stringify(clean), updatedById: op.id }, update: { value: JSON.stringify(clean), updatedById: op.id } });
    const after = await this.policies();
    await writePlatformAudit(this.prisma, {
      operatorId: op.id, action: 'settings.billing_policies_updated', tenantId: null, metadata: { sections: after.sections.map((s) => s.key) }, ip,
      before: { sections: Object.fromEntries(before.sections.map((s) => [s.key, s.body])), agreementUrl: before.agreementUrl },
      after: { sections: Object.fromEntries(after.sections.map((s) => [s.key, s.body])), agreementUrl: after.agreementUrl },
    });
    return after;
  }

  /**
   * The payment methods the Console set up. Before any is set up, the offline payment instructions (ADR 0013), when
   * there are any, are offered as a bank transfer, so clients see the same details as before.
   */
  async paymentMethods(tx?: TenantTx): Promise<PaymentMethodRow[]> {
    const row = await this.prisma.platformSetting.findUnique({ where: { key: PAYMENT_METHODS_KEY } });
    if (row) {
      const list = safeJson(row.value);
      return Array.isArray(list) ? list.map((m) => paymentMethodSchema.safeParse(m)).filter((r) => r.success).map((r) => r.data as PaymentMethodRow) : [];
    }
    const instructions = await this.billing.paymentInstructions((tx ?? this.prisma) as unknown as TenantTx);
    return instructions ? [{ id: 'bank-transfer', channel: 'BANK_TRANSFER', label: 'Bank transfer', details: instructions, enabled: true }] : [];
  }

  async setPaymentMethods(op: OperatorContext, methods: PaymentMethodInput[], ip: string | null): Promise<PaymentMethodRow[]> {
    const before = await this.paymentMethods();
    const ids = new Set<string>();
    const list = methods.filter((m) => !ids.has(m.id) && ids.add(m.id));
    await this.prisma.platformSetting.upsert({ where: { key: PAYMENT_METHODS_KEY }, create: { key: PAYMENT_METHODS_KEY, value: JSON.stringify(list), updatedById: op.id }, update: { value: JSON.stringify(list), updatedById: op.id } });
    const after = await this.paymentMethods();
    // Full details are kept in the log so a changed bank account can always be traced.
    await writePlatformAudit(this.prisma, { operatorId: op.id, action: 'settings.payment_methods_updated', tenantId: null, metadata: { count: after.length }, ip, before: { methods: before }, after: { methods: after } });
    return after;
  }
}

function safeJson(v: string): unknown {
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}
