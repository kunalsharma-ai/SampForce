import { z } from 'zod';
import { FEATURE_KEYS, type FeatureKey } from './features';

/**
 * Billing requests (ADR 0147): a Super Workspace asks the Sampledge billing team for a higher plan, more of a limit,
 * extra features or more workspaces; the team answers with a quotation, the client accepts it, pays against the
 * invoice it creates, the team verifies the payment and applies the change. No payment gateway yet: payments are
 * recorded by the client and verified by a person, and the gateway slot is kept open (BillingPayment.gateway).
 */

export const BILLING_REQUEST_KINDS = ['UPGRADE_PLAN', 'EXTEND_LIMIT', 'ADD_FEATURE', 'ADD_WORKSPACES', 'RENEWAL', 'OTHER'] as const;
export type BillingRequestKind = (typeof BILLING_REQUEST_KINDS)[number];

export const BILLING_REQUEST_KIND_LABEL: Record<BillingRequestKind, string> = {
  UPGRADE_PLAN: 'Upgrade plan',
  EXTEND_LIMIT: 'Extend a limit',
  ADD_FEATURE: 'Add features',
  ADD_WORKSPACES: 'More workspaces',
  RENEWAL: 'Renew subscription',
  OTHER: 'Something else',
};

export const BILLING_REQUEST_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'QUOTATION_SHARED',
  'AWAITING_CUSTOMER_APPROVAL',
  'PAYMENT_PENDING',
  'PAYMENT_RECEIVED',
  'APPROVED',
  'COMPLETED',
  'REJECTED',
  'WITHDRAWN',
] as const;
export type BillingRequestStatus = (typeof BILLING_REQUEST_STATUSES)[number];

export const BILLING_REQUEST_STATUS_LABEL: Record<BillingRequestStatus, string> = {
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  QUOTATION_SHARED: 'Quotation shared',
  AWAITING_CUSTOMER_APPROVAL: 'Awaiting your approval',
  PAYMENT_PENDING: 'Payment pending',
  PAYMENT_RECEIVED: 'Payment received',
  APPROVED: 'Approved',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};

/** The happy path, in order, for the progress tracker. */
export const BILLING_REQUEST_FLOW: readonly BillingRequestStatus[] = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'QUOTATION_SHARED',
  'AWAITING_CUSTOMER_APPROVAL',
  'PAYMENT_PENDING',
  'PAYMENT_RECEIVED',
  'APPROVED',
  'COMPLETED',
];
export const OPEN_BILLING_REQUEST_STATUSES: readonly BillingRequestStatus[] = BILLING_REQUEST_FLOW.filter((s) => s !== 'COMPLETED');
export const isOpenBillingRequest = (s: BillingRequestStatus) => OPEN_BILLING_REQUEST_STATUSES.includes(s);

/** Which status a step of the tracker has reached: done, current, or still to come. */
export function billingRequestProgress(status: BillingRequestStatus): { step: BillingRequestStatus; state: 'done' | 'current' | 'todo' }[] {
  const at = BILLING_REQUEST_FLOW.indexOf(status);
  return BILLING_REQUEST_FLOW.map((step, i) => ({ step, state: at < 0 ? 'todo' : i < at ? 'done' : i === at ? (status === 'COMPLETED' ? 'done' : 'current') : 'todo' }));
}

export const PAYMENT_STATES = ['NOT_INITIATED', 'REQUESTED', 'PENDING', 'UNDER_VERIFICATION', 'SUCCESSFUL', 'FAILED', 'REFUNDED'] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];
export const PAYMENT_STATE_LABEL: Record<PaymentState, string> = {
  NOT_INITIATED: 'Payment not initiated',
  REQUESTED: 'Payment requested',
  PENDING: 'Payment pending',
  UNDER_VERIFICATION: 'Payment under verification',
  SUCCESSFUL: 'Payment successful',
  FAILED: 'Payment failed',
  REFUNDED: 'Payment refunded',
};

/** How the money was sent. GATEWAY is reserved for the payment gateway when it is connected. */
export const PAYMENT_CHANNELS = ['BANK_TRANSFER', 'UPI', 'CARD', 'CHEQUE', 'CASH', 'WALLET', 'GATEWAY', 'OTHER'] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];
export const PAYMENT_CHANNEL_LABEL: Record<PaymentChannel, string> = {
  BANK_TRANSFER: 'Bank transfer',
  UPI: 'UPI',
  CARD: 'Card',
  CHEQUE: 'Cheque',
  CASH: 'Cash',
  WALLET: 'Wallet',
  GATEWAY: 'Online payment',
  OTHER: 'Other',
};

const money = z.number().int().min(0).max(1_000_000_000_00);
const currency = z.string().trim().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code, such as USD or INR.');
const note = (max: number) => z.string().trim().max(max);
/** A usage meter key from the Console limits engine (ADR 0140). Checked against the live meter list by the server. */
const meterKey = z.string().trim().regex(/^[a-z][a-z0-9_]{1,48}$/);
export const LIMIT_PERIODS = ['day', 'week', 'month', 'total'] as const;
export type LimitPeriod = (typeof LIMIT_PERIODS)[number];

// ───────────── What the client asks for ─────────────

export const billingRequestCreateSchema = z
  .object({
    kind: z.enum(BILLING_REQUEST_KINDS),
    /** UPGRADE_PLAN: the plan wanted. */
    planCode: z.string().trim().min(1).max(60).optional(),
    interval: z.enum(['MONTH', 'YEAR']).optional(),
    /** ADD_FEATURE: features not in the plan now. */
    features: z.array(z.enum(FEATURE_KEYS)).max(FEATURE_KEYS.length).optional(),
    /** EXTEND_LIMIT: the limits wanted, e.g. Company Discovery 50 a day. */
    limits: z.array(z.object({ meter: meterKey, period: z.enum(LIMIT_PERIODS), requested: z.number().int().min(1).max(10_000_000) }).strict()).max(20).optional(),
    /** ADD_WORKSPACES: how many more of each. */
    extraManagerWorkspaces: z.number().int().min(0).max(1000).optional(),
    extraExecutiveWorkspaces: z.number().int().min(0).max(10_000).optional(),
    message: note(2000).default(''),
  })
  .strict()
  .superRefine((v, ctx) => {
    const need = (ok: boolean, path: string, message: string) => ok || ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    if (v.kind === 'UPGRADE_PLAN') need(!!v.planCode, 'planCode', 'Choose the plan you want.');
    if (v.kind === 'ADD_FEATURE') need(!!v.features?.length, 'features', 'Choose at least one feature.');
    if (v.kind === 'EXTEND_LIMIT') need(!!v.limits?.length, 'limits', 'Choose at least one limit to raise.');
    if (v.kind === 'ADD_WORKSPACES') need((v.extraManagerWorkspaces ?? 0) + (v.extraExecutiveWorkspaces ?? 0) > 0, 'extraManagerWorkspaces', 'Ask for at least one workspace.');
    if (v.kind === 'OTHER') need(v.message.length >= 10, 'message', 'Tell us what you need (at least 10 characters).');
  });
export type BillingRequestCreateInput = z.infer<typeof billingRequestCreateSchema>;

export const billingRequestMessageSchema = z.object({ body: note(4000).min(1) }).strict();
export const billingRequestReasonSchema = z.object({ reason: note(1000).min(3) }).strict();
export const billingRequestOptionalReasonSchema = z.object({ reason: note(1000).default('') }).strict();

/** The client says it has paid: recorded as "under verification", never as paid. */
export const paymentSubmitSchema = z
  .object({
    channel: z.enum(PAYMENT_CHANNELS).refine((c) => c !== 'GATEWAY', 'Online payment is not available yet.'),
    reference: note(120).min(2),
    paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    amountCents: money.optional(),
    note: note(1000).default(''),
  })
  .strict();
export type PaymentSubmitInput = z.infer<typeof paymentSubmitSchema>;

// ───────────── What Sampledge offers ─────────────

export const quotationLineSchema = z.object({ label: note(200).min(1), quantity: z.number().int().min(1).max(100_000), unitCents: money }).strict();

/** What applying the request changes; every part optional. Limits use the Console limits engine's meters. */
export const billingChangesSchema = z
  .object({
    planCode: z.string().trim().min(1).max(60).optional(),
    interval: z.enum(['MONTH', 'YEAR']).optional(),
    /** Months the paid period runs from the day the change is applied. */
    periodMonths: z.number().int().min(1).max(120).optional(),
    /** Seats (people who can sign in), for plans limited by seats. */
    seats: z.number().int().min(1).max(100_000).optional(),
    maxManagerWorkspaces: z.number().int().min(0).max(100_000).nullable().optional(),
    maxExecutiveWorkspaces: z.number().int().min(0).max(1_000_000).nullable().optional(),
    enableFeatures: z.array(z.enum(FEATURE_KEYS)).max(FEATURE_KEYS.length).optional(),
    limits: z.array(z.object({ meter: meterKey, period: z.enum(LIMIT_PERIODS), limit: z.number().int().min(0).max(100_000_000).nullable() }).strict()).max(40).optional(),
  })
  .strict();
export type BillingChanges = z.infer<typeof billingChangesSchema>;

export const quotationSchema = z
  .object({
    lines: z.array(quotationLineSchema).min(1).max(30),
    currency,
    discountCents: money.default(0),
    /** Tax in basis points (1800 = 18%). */
    taxBasisPoints: z.number().int().min(0).max(10_000).default(0),
    taxLabel: note(40).default(''),
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Days the client has to pay once it accepts. */
    paymentDueDays: z.number().int().min(0).max(120).default(7),
    notes: note(3000).default(''),
    changes: billingChangesSchema,
  })
  .strict();
export type QuotationInput = z.infer<typeof quotationSchema>;

export interface QuotationTotals {
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
}

/** Subtotal, discount (never more than the subtotal), tax on what remains (rounded half up) and the total. */
export function quotationTotals(q: Pick<QuotationInput, 'lines' | 'discountCents' | 'taxBasisPoints'>): QuotationTotals {
  const subtotalCents = q.lines.reduce((s, l) => s + l.quantity * l.unitCents, 0);
  const discountCents = Math.min(q.discountCents ?? 0, subtotalCents);
  const taxable = subtotalCents - discountCents;
  const taxCents = Math.round((taxable * (q.taxBasisPoints ?? 0)) / 10_000);
  return { subtotalCents, discountCents, taxCents, totalCents: taxable + taxCents };
}

export const verifyPaymentSchema = z
  .object({
    reference: note(120).min(2),
    receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    amountCents: money.optional(),
    note: note(1000).default(''),
  })
  .strict();
export const recordPaymentSchema = verifyPaymentSchema.extend({ channel: z.enum(PAYMENT_CHANNELS) }).strict();
export const assignBillingRequestSchema = z.object({ operatorId: z.string().uuid().nullable() }).strict();

// ───────────── Console-configured policies and payment methods ─────────────

/** The sections a Console Admin may write. Only written sections are shown to clients; nothing is made up. */
export const BILLING_POLICY_SECTIONS = [
  { key: 'payment_terms', title: 'Payment terms and due dates' },
  { key: 'renewal', title: 'Renewal' },
  { key: 'taxes', title: 'Taxes and charges' },
  { key: 'upgrade_downgrade', title: 'Upgrades and downgrades' },
  { key: 'usage', title: 'Usage restrictions and fair use' },
  { key: 'quota_reset', title: 'Quota resets and unused credits' },
  { key: 'additional_charges', title: 'Additional usage charges' },
  { key: 'cancellation', title: 'Cancellation' },
  { key: 'refunds', title: 'Refunds and adjustments' },
  { key: 'suspension', title: 'Suspension and termination' },
  { key: 'agreement', title: 'Subscription agreement' },
] as const;
export type BillingPolicyKey = (typeof BILLING_POLICY_SECTIONS)[number]['key'];
const POLICY_KEYS = BILLING_POLICY_SECTIONS.map((s) => s.key) as [BillingPolicyKey, ...BillingPolicyKey[]];

export const billingPoliciesSchema = z
  .object({
    sections: z.record(z.enum(POLICY_KEYS), note(6000)),
    /** Optional link to the signed agreement or full terms (https only). */
    agreementUrl: z.string().trim().url().max(500).refine((u) => u.startsWith('https://'), 'Use an https link.').nullable().default(null),
  })
  .strict();
export type BillingPoliciesInput = z.infer<typeof billingPoliciesSchema>;

export const paymentMethodSchema = z
  .object({
    id: z.string().trim().regex(/^[a-z0-9-]{2,40}$/),
    channel: z.enum(PAYMENT_CHANNELS).refine((c) => c !== 'GATEWAY', 'Online payment is connected separately.'),
    label: note(80).min(2),
    details: note(2000).min(2),
    enabled: z.boolean().default(true),
  })
  .strict();
export const paymentMethodsSchema = z.object({ methods: z.array(paymentMethodSchema).max(12) }).strict();
export type PaymentMethodInput = z.infer<typeof paymentMethodSchema>;

export interface BillingPolicies {
  sections: { key: BillingPolicyKey; title: string; body: string }[];
  agreementUrl: string | null;
  updatedAt: string | null;
}

export interface PaymentMethodRow {
  id: string;
  channel: PaymentChannel;
  label: string;
  details: string;
  enabled: boolean;
}

// ───────────── Rows ─────────────

export interface QuotationRow extends QuotationInput, QuotationTotals {
  version: number;
  sharedAt: string;
  sharedBy: string;
  seenAt: string | null;
  acceptedAt: string | null;
}

export interface BillingPaymentRow {
  id: string;
  invoiceId: string | null;
  requestId: string | null;
  amountCents: number;
  currency: string;
  channel: PaymentChannel | null;
  /** MANUAL now; a gateway key once one is connected. */
  gateway: string;
  status: PaymentState;
  reference: string | null;
  note: string | null;
  paidOn: string | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  failureReason: string | null;
  refundedAt: string | null;
  createdAt: string;
}

export interface BillingRequestEventRow {
  id: string;
  kind: 'STATUS' | 'MESSAGE' | 'QUOTATION' | 'PAYMENT' | 'NOTE';
  status: BillingRequestStatus | null;
  body: string | null;
  author: string;
  authorKind: 'USER' | 'OPERATOR' | 'SYSTEM';
  /** Console-only notes; never sent to the client. */
  internal: boolean;
  createdAt: string;
}

export interface BillingRequestRow {
  id: string;
  number: string;
  kind: BillingRequestKind;
  status: BillingRequestStatus;
  title: string;
  details: BillingRequestCreateInput;
  requestedBy: string;
  createdAt: string;
  updatedAt: string;
  totalCents: number | null;
  currency: string | null;
  paymentStatus: PaymentState;
  invoiceId: string | null;
  invoiceNumber: string | null;
}

export interface BillingRequestDetail extends BillingRequestRow {
  quotation: QuotationRow | null;
  events: BillingRequestEventRow[];
  payments: BillingPaymentRow[];
  rejectionReason: string | null;
  appliedChanges: string[];
}

export interface OperatorBillingRequestRow extends BillingRequestRow {
  tenant: { id: string; name: string; customerNumber: string | null };
  assignedTo: { id: string; name: string } | null;
}

export interface OperatorBillingRequestDetail extends BillingRequestDetail {
  tenant: { id: string; name: string; customerNumber: string | null; contactEmail: string | null };
  assignedTo: { id: string; name: string } | null;
  current: { planCode: string; planName: string; interval: string; maxManagerWorkspaces: number | null; maxExecutiveWorkspaces: number | null; features: FeatureKey[] };
}

/** Full invoice with what is needed to print it. */
export interface BillingInvoiceDocument {
  id: string;
  number: string | null;
  status: 'DRAFT' | 'OPEN' | 'PAID' | 'VOID' | 'UNCOLLECTIBLE';
  provider: string;
  issuedAt: string | null;
  dueAt: string | null;
  paidAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  currency: string;
  lines: { label: string; quantity: number; unitCents: number; amountCents: number }[];
  subtotalCents: number;
  discountCents: number;
  taxLabel: string | null;
  taxCents: number;
  totalCents: number;
  amountPaidCents: number;
  outstandingCents: number;
  planName: string | null;
  billedTo: { name: string; legalName: string | null; address: string[]; email: string | null; customerNumber: string | null };
  requestNumber: string | null;
  payments: BillingPaymentRow[];
}

// ───────────── The Super Workspace billing dashboard (GET /billing/dashboard) ─────────────

export type FeatureAccess = 'enabled' | 'granted' | 'withheld' | 'not_in_plan' | 'paused';

export interface BillingFeatureRow {
  key: FeatureKey;
  label: string;
  description: string;
  group: string;
  /** enabled: in the plan; granted: added for this client by Sampledge; withheld: taken out for this client; not_in_plan; paused: in the plan but paid features are paused. */
  access: FeatureAccess;
  parent: FeatureKey | null;
  /** The page where it is used, when it has one. */
  href: string | null;
  /** Usage meters that limit it. */
  meters: string[];
  /** Plans (by name) that include it, for features the client does not have. */
  inPlans: string[];
}

export interface BillingMeterPeriod {
  period: LimitPeriod;
  /** Null = unlimited. */
  limit: number | null;
  used: number;
  remaining: number | null;
  resetsAt: string | null;
  /** Where the limit comes from. */
  source: 'plan' | 'client' | 'workspace';
}

export interface BillingMeterRow {
  key: string;
  label: string;
  description: string;
  unit: string;
  feature: FeatureKey | null;
  /** Organisation-wide allowance. */
  periods: BillingMeterPeriod[];
  blocked: boolean;
  /** At or above 75% of the tightest limit. */
  nearLimit: boolean;
  unlocksAt: string | null;
  /** Plans (by name) with a higher allowance. */
  upgrade: string[];
}

export interface WorkspaceAllocation {
  allowed: number | null;
  created: number;
  active: number;
  inactive: number;
  locked: number;
  remaining: number | null;
  /** Where the number allowed comes from. */
  source: 'plan' | 'client';
}

export interface BillingPlanOption {
  code: string;
  name: string;
  description: string | null;
  priceCents: number | null;
  currency: string;
  billingFrequency: 'MONTH' | 'YEAR';
  supportLevel: string;
  current: boolean;
  /** Listed by the Console as an upgrade from the current plan. */
  suggested: boolean;
  features: FeatureKey[];
  /** Features this plan adds to what the client has now. */
  adds: FeatureKey[];
  limits: { maxUsers: number | null; maxPipelines: number | null; monthlyAiCredits: number; automationRunsPerMonth: number | null; maxManagerWorkspaces: number | null; maxExecutiveWorkspaces: number | null };
  /** Usage meter limits of the plan (Console limits engine), per meter and period; null = unlimited. */
  usageLimits: Record<string, Partial<Record<LimitPeriod, number | null>>>;
}

export interface BillingHistoryRow {
  id: string;
  at: string;
  kind: string;
  fromPlan: string | null;
  toPlan: string | null;
  changes: string[];
  reason: string | null;
}

export interface BillingDashboard {
  organisation: { name: string; customerNumber: string | null };
  subscription: {
    planCode: string;
    planName: string;
    description: string | null;
    /** The Console's word for it: ACTIVE, TRIAL, PENDING, EXPIRED, SUSPENDED, CANCELLED, PAYMENT_FAILED. */
    state: string;
    activatedAt: string | null;
    periodStart: string | null;
    renewsAt: string | null;
    expiresAt: string | null;
    trialEndsAt: string | null;
    graceEndsAt: string | null;
    autoRenew: boolean;
    cancelAtPeriodEnd: boolean;
    billingCycle: 'MONTH' | 'YEAR' | 'CUSTOM';
    termMonths: number | null;
    priceCents: number | null;
    currency: string;
    paymentStatus: string | null;
    supportLevel: string | null;
    seats: number;
    provider: string;
    /** Paid features are paused (unpaid or cancelled): Free limits apply. */
    restricted: boolean;
  };
  /** Share of the allowances in use, averaged over limited meters; null when nothing is limited. */
  utilisation: number | null;
  workspaces: { manager: WorkspaceAllocation; executive: WorkspaceAllocation; activeTotal: number; superCanCreateExecutives: boolean | null };
  features: BillingFeatureRow[];
  meters: BillingMeterRow[];
  /** Whether usage meters come from the Console limits engine; false = only the plan's built-in limits. */
  metersFromEngine: boolean;
  timeZone: string;
  plans: BillingPlanOption[];
  policies: BillingPolicies;
  paymentMethods: PaymentMethodRow[];
  outstanding: { totalCents: number; currency: string; openInvoices: number; nextDueAt: string | null };
  history: BillingHistoryRow[];
  graceDays: number;
  openRequests: number;
  canManage: boolean;
}

// ───────────── Usage history ─────────────

export const billingUsageHistoryQuerySchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict()
  .refine((v) => v.from <= v.to, { message: 'The start date must be on or before the end date.', path: ['from'] })
  .refine((v) => (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 <= 366, { message: 'Choose a range of a year or less.', path: ['to'] });
export type BillingUsageHistoryQuery = z.infer<typeof billingUsageHistoryQuerySchema>;

/** Daily use of each meter over a date range (UTC days), for the usage dashboard's filters and trend chart. */
export interface BillingUsageHistory {
  from: string;
  to: string;
  days: string[];
  series: { key: string; label: string; unit: string; total: number; daily: number[] }[];
}
