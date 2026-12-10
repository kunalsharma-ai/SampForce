import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { nextSequenceValue, Prisma, type TenantTx } from '@dealflow/database';
import {
  BILLING_REQUEST_KIND_LABEL,
  type BillingChanges,
  type BillingInvoiceDocument,
  type BillingPaymentRow,
  type BillingRequestCreateInput,
  type BillingRequestDetail,
  type BillingRequestEventRow,
  type BillingRequestKind,
  type BillingRequestRow,
  type BillingRequestStatus,
  customerIdOf,
  FEATURE_BY_KEY,
  type OperatorBillingRequestDetail,
  type OperatorBillingRequestRow,
  type PaymentChannel,
  type PaymentState,
  type PaymentSubmitInput,
  type QuotationInput,
  type QuotationRow,
  quotationTotals,
  billingRequestCreateSchema,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ConsoleNotifier } from '../operator/console-notifications.service';
import type { OperatorContext } from '../operator/operator-auth';
import { writePlatformAudit } from '../operator/platform-audit';
import { recordSubscriptionChange } from '../operator/subscription-events';
import { addMonths } from './billing.service';
import { entitlementsFor, planDefinitions } from './entitlements';
import { planDisplayName } from './plan-terms';
import { UsageLimitsBridge } from './usage-bridge';

type RequestRow = Prisma.BillingRequestGetPayload<object>;
type PaymentRowDb = Prisma.BillingPaymentGetPayload<object>;
type Actor = { kind: 'USER'; userId: string; name: string } | { kind: 'OPERATOR'; op: OperatorContext } | { kind: 'SYSTEM' };

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Billing request not found.' };
/** A client may have this many requests open at once. */
export const MAX_OPEN_REQUESTS = 10;
const DAY = 86_400_000;

/** The request has moved past the step asked for (or not reached it yet). */
const wrongStatus = (status: string, action: string) =>
  new ConflictException({ code: 'BILLING_REQUEST_STATUS', message: 'This request is not at a step where that can be done. Refresh to see where it stands.', details: [{ path: 'status', message: status }, { path: 'action', message: action }] });

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Billing requests (ADR 0147): what a Super Workspace asks the Sampledge billing team for, the quotation it gets
 * back, the invoice and payments against it, and the change applied at the end. Every step is written to the
 * request's timeline; the client's audit log and (for Console actions) the platform audit log record it too.
 */
@Injectable()
export class BillingRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly console: ConsoleNotifier,
    private readonly usage: UsageLimitsBridge,
  ) {}

  // ───────────── Client side ─────────────

  list(auth: AuthContext): Promise<BillingRequestRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.billingRequest.findMany({ where: { tenantId: auth.tenantId }, orderBy: { createdAt: 'desc' }, take: 200 });
      return this.rows(tx, rows);
    });
  }

  detail(auth: AuthContext, id: string): Promise<BillingRequestDetail> {
    return this.prisma.run(auth, async (tx) => this.detailOf(tx, await this.find(tx, auth.tenantId, id), false));
  }

  async create(auth: AuthContext, raw: BillingRequestCreateInput, meta: RequestMeta): Promise<BillingRequestDetail> {
    const input = billingRequestCreateSchema.parse(raw);
    const created = await this.prisma.run(auth, async (tx) => {
      const open = await tx.billingRequest.count({ where: { tenantId: auth.tenantId, status: { in: [...openStatuses()] } } });
      if (open >= MAX_OPEN_REQUESTS) throw new ConflictException({ code: 'TOO_MANY_OPEN_REQUESTS', message: `You already have ${open} open requests. Wait for one to finish or withdraw one first.` });
      const plans = await planDefinitions(tx);
      if (input.planCode && !plans[input.planCode]) throw new BadRequestException({ code: 'UNKNOWN_PLAN', message: 'That plan is not offered.', details: [{ path: 'planCode', message: input.planCode }] });
      if (input.kind === 'UPGRADE_PLAN') {
        const sub = await tx.subscription.findUnique({ where: { tenantId: auth.tenantId }, select: { planCode: true } });
        if (sub?.planCode === input.planCode) throw new BadRequestException({ code: 'SAME_PLAN', message: 'You are already on that plan. Ask to extend limits or add features instead.', details: [{ path: 'planCode', message: 'Current plan' }] });
      }
      if (input.limits?.length) await this.usage.assertMeters(input.limits.map((l) => l.meter), { request: true });
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { name: true } });
      const n = await nextSequenceValue(tx, 'billing_request_number');
      const row = await tx.billingRequest.create({
        data: {
          tenantId: auth.tenantId, number: `BR-${String(n).padStart(6, '0')}`, kind: input.kind, status: 'SUBMITTED',
          title: await this.titleOf(tx, input), details: input as unknown as Prisma.InputJsonValue,
          requestedById: auth.userId, requestedByName: user.name,
        },
      });
      await this.event(tx, row, { kind: 'STATUS', status: 'SUBMITTED', body: input.message || null }, { kind: 'USER', userId: auth.userId, name: user.name });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'billing.request_submitted', entityType: 'billing_request', entityId: row.id, metadata: { number: row.number, kind: input.kind }, meta });
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId }, select: { name: true } });
      return { row, tenant: tenant.name };
    });
    await this.console.deliver({
      type: 'billing.request', key: `billing.request:${created.row.id}`, tenantId: auth.tenantId,
      title: `${created.tenant}: ${created.row.title}`, body: `Billing request ${created.row.number} is waiting for review.`, link: `/operator/billing?request=${created.row.id}`,
    });
    return this.detail(auth, created.row.id);
  }

  async message(auth: AuthContext, id: string, body: string): Promise<BillingRequestDetail> {
    const out = await this.prisma.run(auth, async (tx) => {
      const row = await this.find(tx, auth.tenantId, id);
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { name: true } });
      await this.event(tx, row, { kind: 'MESSAGE', body }, { kind: 'USER', userId: auth.userId, name: user.name });
      return row;
    });
    await this.console.deliver({ type: 'billing.request', key: `billing.request.message:${randomUUID()}`, tenantId: auth.tenantId, title: `New message on ${out.number}`, body: body.slice(0, 200), link: `/operator/billing?request=${id}` });
    return this.detail(auth, id);
  }

  /** The client opened the quotation: Sampledge can see it is being considered. */
  async seen(auth: AuthContext, id: string): Promise<BillingRequestDetail> {
    await this.prisma.run(auth, async (tx) => {
      const row = await this.find(tx, auth.tenantId, id);
      if (row.status !== 'QUOTATION_SHARED') return;
      const q = quotationOf(row);
      await tx.billingRequest.update({ where: { id }, data: { status: 'AWAITING_CUSTOMER_APPROVAL', quotation: { ...q, seenAt: new Date().toISOString() } as unknown as Prisma.InputJsonValue, lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: 'STATUS', status: 'AWAITING_CUSTOMER_APPROVAL', body: 'Quotation opened by the client' }, { kind: 'SYSTEM' });
    });
    return this.detail(auth, id);
  }

  /** Accepting the quotation issues its invoice and asks for payment; a free quotation goes straight to approval. */
  async accept(auth: AuthContext, id: string, meta: RequestMeta): Promise<BillingRequestDetail> {
    const out = await this.prisma.run(auth, async (tx) => {
      const row = await this.find(tx, auth.tenantId, id);
      if (row.status !== 'QUOTATION_SHARED' && row.status !== 'AWAITING_CUSTOMER_APPROVAL') throw wrongStatus(row.status, 'accepted');
      const q = quotationOf(row)!;
      if (q.validUntil < today()) throw new ConflictException({ code: 'QUOTATION_EXPIRED', message: `This quotation was valid until ${q.validUntil}. Ask Sampledge for a new one.` });
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { name: true } });
      const actor: Actor = { kind: 'USER', userId: auth.userId, name: user.name };
      const accepted = { ...q, acceptedAt: new Date().toISOString() };
      if (q.totalCents === 0) {
        await tx.billingRequest.update({ where: { id }, data: { status: 'PAYMENT_RECEIVED', quotation: accepted as unknown as Prisma.InputJsonValue, lastActivityAt: new Date() } });
        await this.event(tx, row, { kind: 'STATUS', status: 'PAYMENT_RECEIVED', body: `Quotation v${q.version} accepted. Nothing to pay.` }, actor);
      } else {
        const n = await nextSequenceValue(tx, 'offline_invoice_number');
        const now = new Date();
        const inv = await tx.invoice.create({
          data: {
            tenantId: auth.tenantId, provider: 'QUOTATION', providerInvoiceId: randomUUID(), number: `DF-${String(n).padStart(6, '0')}`,
            status: 'OPEN', currency: q.currency, subtotalCents: q.subtotalCents, discountCents: q.discountCents, taxCents: q.taxCents, totalCents: q.totalCents,
            taxLabel: q.taxLabel || null, lines: q.lines as unknown as Prisma.InputJsonValue, issuedAt: now, dueAt: new Date(now.getTime() + q.paymentDueDays * DAY),
            planCode: q.changes.planCode ?? null, billingInterval: q.changes.interval ?? null, requestedById: auth.userId, billingRequestId: row.id,
          },
        });
        await tx.billingPayment.create({ data: { tenantId: auth.tenantId, invoiceId: inv.id, requestId: row.id, amountCents: q.totalCents, currency: q.currency, status: 'REQUESTED' } });
        await tx.billingRequest.update({ where: { id }, data: { status: 'PAYMENT_PENDING', quotation: accepted as unknown as Prisma.InputJsonValue, invoiceId: inv.id, lastActivityAt: now } });
        await this.event(tx, row, { kind: 'STATUS', status: 'PAYMENT_PENDING', body: `Quotation v${q.version} accepted. Invoice ${inv.number} issued for payment.` }, actor);
      }
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'billing.quotation_accepted', entityType: 'billing_request', entityId: id, metadata: { number: row.number, version: q.version, totalCents: q.totalCents, currency: q.currency }, meta });
      return row;
    });
    await this.console.deliver({ type: 'billing.request', key: `billing.request.accepted:${id}:${randomUUID()}`, tenantId: auth.tenantId, title: `Quotation accepted on ${out.number}`, body: out.title, link: `/operator/billing?request=${id}` });
    return this.detail(auth, id);
  }

  /** The client wants a different quotation: back to review with its note. */
  async askChanges(auth: AuthContext, id: string, reason: string): Promise<BillingRequestDetail> {
    const out = await this.prisma.run(auth, async (tx) => {
      const row = await this.find(tx, auth.tenantId, id);
      if (row.status !== 'QUOTATION_SHARED' && row.status !== 'AWAITING_CUSTOMER_APPROVAL') throw wrongStatus(row.status, 'sent back');
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { name: true } });
      await tx.billingRequest.update({ where: { id }, data: { status: 'UNDER_REVIEW', lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: 'STATUS', status: 'UNDER_REVIEW', body: `Changes asked to the quotation: ${reason}` }, { kind: 'USER', userId: auth.userId, name: user.name });
      return row;
    });
    await this.console.deliver({ type: 'billing.request', key: `billing.request.changes:${randomUUID()}`, tenantId: auth.tenantId, title: `Changes asked on ${out.number}`, body: reason.slice(0, 200), link: `/operator/billing?request=${id}` });
    return this.detail(auth, id);
  }

  /** The client withdraws a request nothing has been paid for; its open invoice is voided. */
  async withdraw(auth: AuthContext, id: string, reason: string, meta: RequestMeta): Promise<BillingRequestDetail> {
    await this.prisma.run(auth, async (tx) => {
      const row = await this.find(tx, auth.tenantId, id);
      if (!['SUBMITTED', 'UNDER_REVIEW', 'QUOTATION_SHARED', 'AWAITING_CUSTOMER_APPROVAL', 'PAYMENT_PENDING'].includes(row.status)) throw wrongStatus(row.status, 'withdrawn');
      if (await tx.billingPayment.count({ where: { requestId: id, status: { in: ['UNDER_VERIFICATION', 'SUCCESSFUL'] } } })) {
        throw new ConflictException({ code: 'PAYMENT_IN_PROGRESS', message: 'A payment for this request is being verified or was received. Message Sampledge to cancel it.' });
      }
      await this.closeMoney(tx, row);
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { name: true } });
      await tx.billingRequest.update({ where: { id }, data: { status: 'WITHDRAWN', lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: 'STATUS', status: 'WITHDRAWN', body: reason || null }, { kind: 'USER', userId: auth.userId, name: user.name });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'billing.request_withdrawn', entityType: 'billing_request', entityId: id, metadata: { number: row.number }, meta });
    });
    return this.detail(auth, id);
  }

  /** "We have paid": recorded as under verification. Only Sampledge (or a gateway) can make it successful. */
  async submitPayment(auth: AuthContext, invoiceId: string, input: PaymentSubmitInput, meta: RequestMeta): Promise<BillingPaymentRow> {
    if (input.paidOn > today()) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The payment date cannot be in the future.', details: [{ path: 'paidOn', message: 'Not in the future' }] });
    const out = await this.prisma.run(auth, async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id: invoiceId, tenantId: auth.tenantId } });
      if (!inv) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Invoice not found.' });
      if (inv.status !== 'OPEN' || (inv.provider !== 'QUOTATION' && inv.provider !== 'OFFLINE')) throw new ConflictException({ code: 'INVOICE_NOT_OPEN', message: 'Only an open invoice can be paid.' });
      if (await tx.billingPayment.count({ where: { invoiceId, status: 'UNDER_VERIFICATION' } })) {
        throw new ConflictException({ code: 'PAYMENT_UNDER_VERIFICATION', message: 'A payment for this invoice is already being verified.' });
      }
      const outstanding = inv.totalCents - inv.amountPaidCents;
      const data = {
        amountCents: input.amountCents ?? outstanding, currency: inv.currency, channel: input.channel, status: 'UNDER_VERIFICATION', reference: input.reference,
        note: input.note || null, paidOn: new Date(`${input.paidOn}T12:00:00Z`), submittedById: auth.userId, submittedAt: new Date(),
      };
      const placeholder = await tx.billingPayment.findFirst({ where: { invoiceId, status: 'REQUESTED' } });
      const p = placeholder
        ? await tx.billingPayment.update({ where: { id: placeholder.id }, data })
        : await tx.billingPayment.create({ data: { tenantId: auth.tenantId, invoiceId, requestId: inv.billingRequestId, ...data } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { name: true } });
      if (inv.billingRequestId) {
        const row = await tx.billingRequest.findFirst({ where: { id: inv.billingRequestId, tenantId: auth.tenantId } });
        if (row) {
          await tx.billingRequest.update({ where: { id: row.id }, data: { lastActivityAt: new Date() } });
          await this.event(tx, row, { kind: 'PAYMENT', body: `Payment of ${money(data.amountCents, inv.currency)} sent by ${channelLabel(input.channel)}, reference ${input.reference}. Waiting for Sampledge to verify it.` }, { kind: 'USER', userId: auth.userId, name: user.name });
        }
      }
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'billing.payment_submitted', entityType: 'invoice', entityId: invoiceId, metadata: { number: inv.number, amountCents: data.amountCents, channel: input.channel, reference: input.reference }, meta });
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId }, select: { name: true } });
      return { p, inv, tenant: tenant.name };
    });
    await this.console.deliver({
      type: 'billing.payment_submitted', key: `billing.payment:${out.p.id}:${out.p.submittedAt?.getTime()}`, tenantId: auth.tenantId,
      title: `${out.tenant} sent a payment for ${out.inv.number}`, body: `${money(out.p.amountCents, out.p.currency)}, reference ${out.p.reference}. Verify it in Billing requests.`,
      link: out.inv.billingRequestId ? `/operator/billing?request=${out.inv.billingRequestId}` : '/operator/billing?tab=payments',
    });
    return paymentRow(out.p);
  }

  payments(auth: AuthContext): Promise<BillingPaymentRow[]> {
    return this.prisma.run(auth, async (tx) => (await tx.billingPayment.findMany({ where: { tenantId: auth.tenantId, status: { not: 'REQUESTED' } }, orderBy: { createdAt: 'desc' }, take: 200 })).map(paymentRow));
  }

  // ───────────── Console side ─────────────

  async operatorList(q: { status?: string; search?: string }): Promise<OperatorBillingRequestRow[]> {
    const where: Prisma.BillingRequestWhereInput = {};
    if (q.status === 'open') where.status = { in: [...openStatuses()] };
    else if (q.status === 'closed') where.status = { in: ['COMPLETED', 'REJECTED', 'WITHDRAWN'] };
    else if (q.status) where.status = q.status;
    const rows = await this.prisma.run({ operatorScan: true }, async (tx) => {
      if (q.search) {
        const s = q.search.trim();
        const tenants = await tx.tenant.findMany({ where: { name: { contains: s, mode: 'insensitive' } }, select: { id: true }, take: 200 });
        where.OR = [{ number: { contains: s, mode: 'insensitive' } }, { title: { contains: s, mode: 'insensitive' } }, { tenantId: { in: tenants.map((t) => t.id) } }];
      }
      const list = await tx.billingRequest.findMany({ where, orderBy: { lastActivityAt: 'desc' }, take: 300 });
      const tenants = await tx.tenant.findMany({ where: { id: { in: [...new Set(list.map((r) => r.tenantId))] } }, select: { id: true, name: true, customerNumber: true } });
      return { list, tenants: new Map(tenants.map((t) => [t.id, t])), rows: await this.rows(tx, list) };
    });
    const ops = await this.operatorNames(rows.list.map((r) => r.assignedOperatorId));
    return rows.rows.map((r, i) => {
      const t = rows.tenants.get(rows.list[i]!.tenantId);
      const a = rows.list[i]!.assignedOperatorId;
      return { ...r, tenant: { id: rows.list[i]!.tenantId, name: t?.name ?? '—', customerNumber: customerIdOf(t?.customerNumber) }, assignedTo: a ? { id: a, name: ops.get(a) ?? a } : null };
    });
  }

  async operatorDetail(id: string): Promise<OperatorBillingRequestDetail> {
    const tenantId = await this.tenantOf(id);
    const detail = await this.prisma.run({ tenantId }, async (tx) => {
      const row = await this.find(tx, tenantId, id);
      const [base, tenant, sub, ent] = await Promise.all([
        this.detailOf(tx, row, true),
        tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, customerNumber: true, contactEmail: true } }),
        tx.subscription.findUnique({ where: { tenantId } }),
        entitlementsFor(tx, tenantId),
      ]);
      return { base, tenant, sub, ent, row, planName: await planDisplayName(tx, ent.planCode) };
    });
    const a = detail.row.assignedOperatorId;
    const names = await this.operatorNames([a]);
    return {
      ...detail.base,
      tenant: { id: tenantId, name: detail.tenant.name, customerNumber: customerIdOf(detail.tenant.customerNumber), contactEmail: detail.tenant.contactEmail },
      assignedTo: a ? { id: a, name: names.get(a) ?? a } : null,
      current: {
        planCode: detail.ent.planCode, planName: detail.planName, interval: detail.sub?.billingInterval ?? 'MONTH',
        maxManagerWorkspaces: detail.sub?.maxManagerWorkspaces ?? detail.ent.entitlements.maxManagerWorkspaces,
        maxExecutiveWorkspaces: detail.sub?.maxExecutiveWorkspaces ?? detail.ent.entitlements.maxExecutiveWorkspaces,
        features: detail.ent.features,
      },
    };
  }

  async review(op: OperatorContext, id: string, ip: string | null): Promise<OperatorBillingRequestDetail> {
    await this.operatorChange(op, id, ip, 'billing_request.review', async (tx, row) => {
      if (row.status !== 'SUBMITTED') throw wrongStatus(row.status, 'taken for review');
      await tx.billingRequest.update({ where: { id }, data: { status: 'UNDER_REVIEW', assignedOperatorId: row.assignedOperatorId ?? op.id, lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: 'STATUS', status: 'UNDER_REVIEW' }, { kind: 'OPERATOR', op });
      await this.notifyClient(tx, row, `Billing request ${row.number} is under review`, 'The Sampledge billing team is looking at your request.');
      return { before: { status: row.status }, after: { status: 'UNDER_REVIEW' } };
    });
    return this.operatorDetail(id);
  }

  async assign(op: OperatorContext, id: string, operatorId: string | null, ip: string | null): Promise<OperatorBillingRequestDetail> {
    if (operatorId) {
      const target = await this.prisma.platformOperator.findUnique({ where: { id: operatorId }, select: { status: true } });
      if (!target || target.status !== 'ACTIVE') throw new BadRequestException({ code: 'UNKNOWN_OPERATOR', message: 'Pick an active Console user.' });
    }
    await this.operatorChange(op, id, ip, 'billing_request.assigned', async (tx, row) => {
      await tx.billingRequest.update({ where: { id }, data: { assignedOperatorId: operatorId } });
      const name = operatorId ? ((await this.operatorNames([operatorId])).get(operatorId) ?? operatorId) : 'nobody';
      await this.event(tx, row, { kind: 'NOTE', body: `Assigned to ${name}`, internal: true }, { kind: 'OPERATOR', op });
      return { before: { assignedOperatorId: row.assignedOperatorId }, after: { assignedOperatorId: operatorId } };
    });
    return this.operatorDetail(id);
  }

  async note(op: OperatorContext, id: string, body: string, internal: boolean, ip: string | null): Promise<OperatorBillingRequestDetail> {
    await this.operatorChange(op, id, ip, internal ? 'billing_request.note' : 'billing_request.message', async (tx, row) => {
      await tx.billingRequest.update({ where: { id }, data: { lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: internal ? 'NOTE' : 'MESSAGE', body, internal }, { kind: 'OPERATOR', op });
      if (!internal) await this.notifyClient(tx, row, `Sampledge replied on ${row.number}`, body.slice(0, 200));
      return {};
    });
    return this.operatorDetail(id);
  }

  /** Shares (or revises) the quotation. Validates the plan, features and meters it would apply. */
  async quote(op: OperatorContext, id: string, q: QuotationInput, ip: string | null): Promise<OperatorBillingRequestDetail> {
    if (q.validUntil < today()) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The quotation must be valid until today or later.', details: [{ path: 'validUntil', message: 'In the past' }] });
    await this.assertChanges(q.changes);
    await this.operatorChange(op, id, ip, 'billing_request.quotation_shared', async (tx, row) => {
      if (!['SUBMITTED', 'UNDER_REVIEW', 'QUOTATION_SHARED', 'AWAITING_CUSTOMER_APPROVAL'].includes(row.status)) throw wrongStatus(row.status, 'quoted');
      if (q.changes.planCode && !(await planDefinitions(tx))[q.changes.planCode]) throw new BadRequestException({ code: 'UNKNOWN_PLAN', message: 'That plan does not exist.', details: [{ path: 'changes.planCode', message: q.changes.planCode }] });
      const version = row.quotationVersion + 1;
      const totals = quotationTotals(q);
      const quotation: QuotationRow = { ...q, ...totals, version, sharedAt: new Date().toISOString(), sharedBy: op.name, seenAt: null, acceptedAt: null };
      await tx.billingRequest.update({
        where: { id },
        data: { status: 'QUOTATION_SHARED', quotation: quotation as unknown as Prisma.InputJsonValue, quotationVersion: version, totalCents: totals.totalCents, currency: q.currency, assignedOperatorId: row.assignedOperatorId ?? op.id, lastActivityAt: new Date() },
      });
      await this.event(tx, row, { kind: 'QUOTATION', status: 'QUOTATION_SHARED', body: `Quotation v${version}: ${money(totals.totalCents, q.currency)}, valid until ${q.validUntil}.` }, { kind: 'OPERATOR', op });
      await this.notifyClient(tx, row, `Quotation ready for ${row.number}`, `${money(totals.totalCents, q.currency)}, valid until ${q.validUntil}. Review and accept it on the Billing page.`, true);
      return { before: { status: row.status, quotationVersion: row.quotationVersion, totalCents: row.totalCents }, after: { status: 'QUOTATION_SHARED', quotationVersion: version, totalCents: totals.totalCents } };
    });
    return this.operatorDetail(id);
  }

  async reject(op: OperatorContext, id: string, reason: string, ip: string | null): Promise<OperatorBillingRequestDetail> {
    await this.operatorChange(op, id, ip, 'billing_request.rejected', async (tx, row) => {
      if (!['SUBMITTED', 'UNDER_REVIEW', 'QUOTATION_SHARED', 'AWAITING_CUSTOMER_APPROVAL', 'PAYMENT_PENDING'].includes(row.status)) throw wrongStatus(row.status, 'rejected');
      if (await tx.billingPayment.count({ where: { requestId: id, status: 'SUCCESSFUL' } })) throw new ConflictException({ code: 'PAYMENT_RECEIVED', message: 'A payment was received for this request. Refund it before rejecting the request.' });
      await this.closeMoney(tx, row);
      await tx.billingRequest.update({ where: { id }, data: { status: 'REJECTED', rejectionReason: reason, lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: 'STATUS', status: 'REJECTED', body: reason }, { kind: 'OPERATOR', op });
      await this.notifyClient(tx, row, `Billing request ${row.number} was not approved`, reason.slice(0, 200));
      return { before: { status: row.status }, after: { status: 'REJECTED', reason } };
    });
    return this.operatorDetail(id);
  }

  /** Confirms a payment the client reported: the money has arrived. */
  async verifyPayment(op: OperatorContext, paymentId: string, input: { reference: string; receivedOn: string; amountCents?: number; note: string }, ip: string | null) {
    if (input.receivedOn > today()) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The payment date cannot be in the future.', details: [{ path: 'receivedOn', message: 'Not in the future' }] });
    const tenantId = await this.tenantOfPayment(paymentId);
    const requestId = await this.prisma.run({ tenantId }, async (tx) => {
      const p = await tx.billingPayment.findFirst({ where: { id: paymentId, tenantId } });
      if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
      if (p.status !== 'UNDER_VERIFICATION') throw new ConflictException({ code: 'PAYMENT_STATUS', message: 'Only a payment under verification can be verified.' });
      const amount = input.amountCents ?? p.amountCents;
      const updated = await tx.billingPayment.update({
        where: { id: p.id },
        data: { status: 'SUCCESSFUL', amountCents: amount, gatewayRef: input.reference, verifiedById: op.id, verifiedByEmail: op.email, verifiedAt: new Date(), note: input.note ? [p.note, `Sampledge: ${input.note}`].filter(Boolean).join('\n') : p.note },
      });
      await this.settle(tx, op, updated, new Date(`${input.receivedOn}T12:00:00Z`));
      return p.requestId;
    });
    await writePlatformAudit(this.prisma, { operatorId: op.id, action: 'billing.payment_verified', tenantId, metadata: { paymentId, reference: input.reference, amountCents: input.amountCents ?? null, receivedOn: input.receivedOn }, ip, before: { status: 'UNDER_VERIFICATION' }, after: { status: 'SUCCESSFUL' } });
    return requestId ? this.operatorDetail(requestId) : null;
  }

  /** The billing team records a payment it received directly (no submission from the client). */
  async recordPayment(op: OperatorContext, requestId: string, input: { channel: PaymentChannel; reference: string; receivedOn: string; amountCents?: number; note: string }, ip: string | null) {
    if (input.receivedOn > today()) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The payment date cannot be in the future.', details: [{ path: 'receivedOn', message: 'Not in the future' }] });
    await this.operatorChange(op, requestId, ip, 'billing.payment_recorded', async (tx, row) => {
      if (row.status !== 'PAYMENT_PENDING' || !row.invoiceId) throw wrongStatus(row.status, 'paid');
      const inv = await tx.invoice.findFirstOrThrow({ where: { id: row.invoiceId, tenantId: row.tenantId } });
      const amount = input.amountCents ?? inv.totalCents - inv.amountPaidCents;
      const placeholder = await tx.billingPayment.findFirst({ where: { invoiceId: inv.id, status: 'REQUESTED' } });
      const data = {
        amountCents: amount, currency: inv.currency, channel: input.channel, status: 'SUCCESSFUL', reference: input.reference, gatewayRef: input.reference,
        note: input.note || null, paidOn: new Date(`${input.receivedOn}T12:00:00Z`), verifiedById: op.id, verifiedByEmail: op.email, verifiedAt: new Date(),
      };
      const p = placeholder ? await tx.billingPayment.update({ where: { id: placeholder.id }, data }) : await tx.billingPayment.create({ data: { tenantId: row.tenantId, invoiceId: inv.id, requestId, ...data } });
      await this.settle(tx, op, p, data.paidOn);
      return { after: { paymentId: p.id, amountCents: amount, reference: input.reference } };
    });
    return this.operatorDetail(requestId);
  }

  async failPayment(op: OperatorContext, paymentId: string, reason: string, ip: string | null) {
    const tenantId = await this.tenantOfPayment(paymentId);
    const requestId = await this.prisma.run({ tenantId }, async (tx) => {
      const p = await tx.billingPayment.findFirst({ where: { id: paymentId, tenantId } });
      if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
      if (p.status !== 'UNDER_VERIFICATION' && p.status !== 'PENDING') throw new ConflictException({ code: 'PAYMENT_STATUS', message: 'Only a payment under verification can be marked failed.' });
      await tx.billingPayment.update({ where: { id: p.id }, data: { status: 'FAILED', failureReason: reason, verifiedById: op.id, verifiedByEmail: op.email, verifiedAt: new Date() } });
      const row = p.requestId ? await tx.billingRequest.findFirst({ where: { id: p.requestId, tenantId } }) : null;
      if (row) {
        await tx.billingRequest.update({ where: { id: row.id }, data: { lastActivityAt: new Date() } });
        await this.event(tx, row, { kind: 'PAYMENT', body: `Payment ${p.reference ?? ''} could not be verified: ${reason}` }, { kind: 'OPERATOR', op });
        await this.notifyClient(tx, row, `Payment for ${row.number} could not be verified`, reason.slice(0, 200), true);
      }
      return p.requestId;
    });
    await writePlatformAudit(this.prisma, { operatorId: op.id, action: 'billing.payment_failed', tenantId, metadata: { paymentId, reason }, ip, before: { status: 'UNDER_VERIFICATION' }, after: { status: 'FAILED' } });
    return requestId ? this.operatorDetail(requestId) : null;
  }

  /** Records a refund (money already sent back outside SampForce). Entitlements already applied are not undone. */
  async refundPayment(op: OperatorContext, paymentId: string, reason: string, ip: string | null) {
    const tenantId = await this.tenantOfPayment(paymentId);
    const requestId = await this.prisma.run({ tenantId }, async (tx) => {
      const p = await tx.billingPayment.findFirst({ where: { id: paymentId, tenantId } });
      if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
      if (p.status !== 'SUCCESSFUL') throw new ConflictException({ code: 'PAYMENT_STATUS', message: 'Only a successful payment can be refunded.' });
      await tx.billingPayment.update({ where: { id: p.id }, data: { status: 'REFUNDED', refundedAt: new Date(), failureReason: reason } });
      if (p.invoiceId) {
        const inv = await tx.invoice.findFirst({ where: { id: p.invoiceId, tenantId } });
        if (inv) await tx.invoice.update({ where: { id: inv.id }, data: { amountPaidCents: Math.max(0, inv.amountPaidCents - p.amountCents) } });
      }
      const row = p.requestId ? await tx.billingRequest.findFirst({ where: { id: p.requestId, tenantId } }) : null;
      if (row) {
        await this.event(tx, row, { kind: 'PAYMENT', body: `Refund of ${money(p.amountCents, p.currency)} recorded: ${reason}` }, { kind: 'OPERATOR', op });
        await this.notifyClient(tx, row, `Refund recorded for ${row.number}`, `${money(p.amountCents, p.currency)}: ${reason}`.slice(0, 200));
      }
      return p.requestId;
    });
    await writePlatformAudit(this.prisma, { operatorId: op.id, action: 'billing.payment_refunded', tenantId, metadata: { paymentId, reason }, ip, before: { status: 'SUCCESSFUL' }, after: { status: 'REFUNDED' } });
    return requestId ? this.operatorDetail(requestId) : null;
  }

  async approve(op: OperatorContext, id: string, ip: string | null): Promise<OperatorBillingRequestDetail> {
    await this.operatorChange(op, id, ip, 'billing_request.approved', async (tx, row) => {
      if (row.status !== 'PAYMENT_RECEIVED') throw wrongStatus(row.status, 'approved');
      await tx.billingRequest.update({ where: { id }, data: { status: 'APPROVED', approvedAt: new Date(), approvedBy: op.email, lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: 'STATUS', status: 'APPROVED' }, { kind: 'OPERATOR', op });
      await this.notifyClient(tx, row, `Billing request ${row.number} is approved`, 'The changes will be applied to your plan shortly.');
      return { before: { status: row.status }, after: { status: 'APPROVED' } };
    });
    return this.operatorDetail(id);
  }

  /** Applies the accepted quotation's changes to the client's subscription and limits, then completes the request. */
  async apply(op: OperatorContext, id: string, ip: string | null): Promise<OperatorBillingRequestDetail> {
    const tenantId = await this.tenantOf(id);
    const pre = await this.prisma.run({ tenantId }, (tx) => this.find(tx, tenantId, id));
    if (pre.status !== 'APPROVED') throw wrongStatus(pre.status, 'applied');
    const changes = quotationOf(pre)?.changes ?? {};
    await this.assertChanges(changes);
    // Limits first: setting them again is harmless, so a failure below leaves the request APPROVED to apply again.
    if (changes.limits?.length) await this.usage.applyClientLimits(op, tenantId, changes.limits, `Billing request ${pre.number}`, ip);
    let lines: string[] = [];
    await this.operatorChange(op, id, ip, 'billing_request.applied', async (tx, row) => {
      if (row.status !== 'APPROVED') throw wrongStatus(row.status, 'applied');
      lines = await this.applyChanges(tx, op, row, changes);
      await tx.billingRequest.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date(), appliedChanges: lines, lastActivityAt: new Date() } });
      await this.event(tx, row, { kind: 'STATUS', status: 'COMPLETED', body: lines.length ? lines.join('\n') : 'No subscription change was needed.' }, { kind: 'OPERATOR', op });
      await this.notifyClient(tx, row, `Your plan was updated (${row.number})`, (lines.join('; ') || row.title).slice(0, 200), true);
      return { before: { status: row.status }, after: { status: 'COMPLETED', applied: lines } };
    });
    return this.operatorDetail(id);
  }

  /** Requests and payments waiting for the billing team, for the Console's counters. */
  async operatorCounts(): Promise<{ open: number; submitted: number; paymentsToVerify: number; readyToApply: number }> {
    return this.prisma.run({ operatorScan: true }, async (tx) => {
      const [open, submitted, paymentsToVerify, readyToApply] = await Promise.all([
        tx.billingRequest.count({ where: { status: { in: [...openStatuses()] } } }),
        tx.billingRequest.count({ where: { status: 'SUBMITTED' } }),
        tx.billingPayment.count({ where: { status: 'UNDER_VERIFICATION' } }),
        tx.billingRequest.count({ where: { status: { in: ['PAYMENT_RECEIVED', 'APPROVED'] } } }),
      ]);
      return { open, submitted, paymentsToVerify, readyToApply };
    });
  }

  async paymentsToVerify(): Promise<(BillingPaymentRow & { tenant: { id: string; name: string }; invoiceNumber: string | null; requestNumber: string | null })[]> {
    return this.prisma.run({ operatorScan: true }, async (tx) => {
      const rows = await tx.billingPayment.findMany({ where: { status: 'UNDER_VERIFICATION' }, orderBy: { submittedAt: 'asc' }, take: 200 });
      const [tenants, invoices, requests] = await Promise.all([
        tx.tenant.findMany({ where: { id: { in: rows.map((r) => r.tenantId) } }, select: { id: true, name: true } }),
        tx.invoice.findMany({ where: { id: { in: rows.map((r) => r.invoiceId).filter((x): x is string => !!x) } }, select: { id: true, number: true } }),
        tx.billingRequest.findMany({ where: { id: { in: rows.map((r) => r.requestId).filter((x): x is string => !!x) } }, select: { id: true, number: true } }),
      ]);
      const tn = new Map(tenants.map((t) => [t.id, t.name]));
      const inv = new Map(invoices.map((i) => [i.id, i.number]));
      const req = new Map(requests.map((r) => [r.id, r.number]));
      return rows.map((r) => ({ ...paymentRow(r), tenant: { id: r.tenantId, name: tn.get(r.tenantId) ?? '—' }, invoiceNumber: r.invoiceId ? (inv.get(r.invoiceId) ?? null) : null, requestNumber: r.requestId ? (req.get(r.requestId) ?? null) : null }));
    });
  }

  /** An invoice with everything needed to print it, for the client (its own) or the Console. */
  invoiceDocument(tenantId: string, id: string): Promise<BillingInvoiceDocument> {
    return this.prisma.run({ tenantId }, async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id, tenantId } });
      if (!inv) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Invoice not found.' });
      const [tenant, payments, req] = await Promise.all([
        tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, legalName: true, addressLine1: true, addressLine2: true, city: true, postalCode: true, countryCode: true, contactEmail: true, customerNumber: true } }),
        tx.billingPayment.findMany({ where: { invoiceId: id, tenantId, status: { not: 'REQUESTED' } }, orderBy: { createdAt: 'asc' } }),
        inv.billingRequestId ? tx.billingRequest.findFirst({ where: { id: inv.billingRequestId, tenantId }, select: { number: true } }) : Promise.resolve(null),
      ]);
      const stored = Array.isArray(inv.lines) ? (inv.lines as { label: string; quantity: number; unitCents: number }[]) : null;
      const planName = inv.planCode ? await planDisplayName(tx, inv.planCode) : null;
      const lines = stored?.length
        ? stored.map((l) => ({ ...l, amountCents: l.quantity * l.unitCents }))
        : [{ label: planName ? `${planName}${inv.seats ? `, ${inv.seats} seat${inv.seats === 1 ? '' : 's'}` : ''}${inv.billingInterval ? `, ${inv.billingInterval === 'YEAR' ? '12 months' : '1 month'}` : ''}` : 'SampForce subscription', quantity: 1, unitCents: inv.subtotalCents, amountCents: inv.subtotalCents }];
      return {
        id: inv.id, number: inv.number, status: inv.status, provider: inv.provider, issuedAt: iso(inv.issuedAt), dueAt: iso(inv.dueAt), paidAt: iso(inv.paidAt),
        periodStart: iso(inv.periodStart), periodEnd: iso(inv.periodEnd), currency: inv.currency, lines, subtotalCents: inv.subtotalCents, discountCents: inv.discountCents,
        taxLabel: inv.taxLabel, taxCents: inv.taxCents, totalCents: inv.totalCents, amountPaidCents: inv.amountPaidCents, outstandingCents: inv.status === 'OPEN' ? Math.max(0, inv.totalCents - inv.amountPaidCents) : 0,
        planName,
        billedTo: {
          name: tenant.name, legalName: tenant.legalName, email: tenant.contactEmail, customerNumber: customerIdOf(tenant.customerNumber),
          address: [tenant.addressLine1, tenant.addressLine2, [tenant.postalCode, tenant.city].filter(Boolean).join(' '), tenant.countryCode].filter((x): x is string => !!x),
        },
        requestNumber: req?.number ?? null,
        payments: payments.map(paymentRow),
      };
    });
  }

  // ───────────── Inside ─────────────

  private async applyChanges(tx: TenantTx, op: OperatorContext, row: RequestRow, c: BillingChanges): Promise<string[]> {
    const lines: string[] = [];
    const before = await tx.subscription.findUnique({ where: { tenantId: row.tenantId } });
    if (!before) throw new ConflictException({ code: 'NO_SUBSCRIPTION', message: 'The client has no subscription.' });
    const data: Prisma.SubscriptionUpdateInput = {};
    if (c.planCode && c.planCode !== before.planCode) {
      if ((before.provider === 'STRIPE' || before.provider === 'RAZORPAY') && before.providerSubscriptionId && ['ACTIVE', 'TRIALING', 'PAST_DUE'].includes(before.status)) {
        throw new ConflictException({ code: 'ONLINE_SUBSCRIPTION', message: 'This client pays online through a provider. Change the plan there, or cancel the online subscription first.' });
      }
      data.plan = { connect: { code: c.planCode } };
      lines.push(`Plan: ${await planDisplayName(tx, before.planCode)} → ${await planDisplayName(tx, c.planCode)}`);
    }
    if (c.interval && c.interval !== before.billingInterval) {
      data.billingInterval = c.interval;
      lines.push(`Billing cycle: ${before.billingInterval === 'YEAR' ? 'yearly' : 'monthly'} → ${c.interval === 'YEAR' ? 'yearly' : 'monthly'}`);
    }
    if (c.planCode || c.periodMonths) {
      const months = c.periodMonths ?? ((c.interval ?? before.billingInterval) === 'YEAR' ? 12 : 1);
      const now = new Date();
      // A renewal of the same plan continues from the end of the paid period; anything else starts today.
      const start = !c.planCode || c.planCode === before.planCode ? (before.currentPeriodEnd && before.currentPeriodEnd > now ? before.currentPeriodEnd : now) : now;
      const end = addMonths(start, months);
      Object.assign(data, { status: 'ACTIVE', currentPeriodStart: start, currentPeriodEnd: end, pastDueSince: null, trialEndsAt: null, cancelAtPeriodEnd: false, paymentStatus: 'PAID', durationMonths: months });
      if (before.provider === 'NONE' || before.provider === 'OFFLINE') data.provider = before.provider;
      lines.push(`Paid period: ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`);
    }
    if (c.seats !== undefined && c.seats !== before.seats) {
      data.seats = c.seats;
      lines.push(`Seats: ${before.seats} → ${c.seats}`);
    }
    if (c.maxManagerWorkspaces !== undefined && c.maxManagerWorkspaces !== before.maxManagerWorkspaces) {
      data.maxManagerWorkspaces = c.maxManagerWorkspaces;
      lines.push(`Manager Workspaces allowed: ${c.maxManagerWorkspaces ?? 'unlimited'}`);
    }
    if (c.maxExecutiveWorkspaces !== undefined && c.maxExecutiveWorkspaces !== before.maxExecutiveWorkspaces) {
      data.maxExecutiveWorkspaces = c.maxExecutiveWorkspaces;
      lines.push(`Executive Workspaces allowed: ${c.maxExecutiveWorkspaces ?? 'unlimited'}`);
    }
    if (Object.keys(data).length) await tx.subscription.update({ where: { tenantId: row.tenantId }, data });
    for (const f of c.enableFeatures ?? []) {
      await tx.tenantFeatureOverride.upsert({
        where: { tenantId_feature: { tenantId: row.tenantId, feature: f } },
        create: { tenantId: row.tenantId, feature: f, enabled: true, reason: `Billing request ${row.number}`, updatedBy: op.email },
        update: { enabled: true, reason: `Billing request ${row.number}`, updatedBy: op.email },
      });
      lines.push(`Feature added: ${FEATURE_BY_KEY[f].label}`);
    }
    for (const l of c.limits ?? []) lines.push(`Limit: ${await this.usage.meterLabel(l.meter)} ${l.limit ?? 'unlimited'} per ${l.period === 'total' ? 'lifetime' : l.period}`);
    await recordSubscriptionChange(tx, { tenantId: row.tenantId, before, kind: lines.length ? undefined : 'TERMS_CHANGED', changes: lines.filter((l) => !l.startsWith('Plan:') && !l.startsWith('Seats:')), reason: `Billing request ${row.number}`, operator: { id: op.id, email: op.email } });
    await this.audit.record(tx, { tenantId: row.tenantId, actorUserId: null, actorType: 'PLATFORM_ADMIN', action: 'billing.request_applied', entityType: 'billing_request', entityId: row.id, metadata: { operator: op.email, number: row.number, changes: lines } });
    return lines;
  }

  private async assertChanges(c: BillingChanges): Promise<void> {
    if (c.limits?.length) await this.usage.assertMeters(c.limits.map((l) => l.meter));
  }

  /** A verified payment adds to the invoice; once it is covered the invoice is paid and the request moves on. */
  private async settle(tx: TenantTx, op: OperatorContext, p: PaymentRowDb, receivedAt: Date): Promise<void> {
    if (!p.invoiceId) return;
    const inv = await tx.invoice.findFirstOrThrow({ where: { id: p.invoiceId, tenantId: p.tenantId } });
    const paid = inv.amountPaidCents + p.amountCents;
    const covered = paid >= inv.totalCents;
    await tx.invoice.update({ where: { id: inv.id }, data: { amountPaidCents: paid, ...(covered ? { status: 'PAID', paidAt: receivedAt, paymentReference: p.reference } : {}) } });
    const row = p.requestId ? await tx.billingRequest.findFirst({ where: { id: p.requestId, tenantId: p.tenantId } }) : null;
    if (row) {
      await this.event(tx, row, { kind: 'PAYMENT', status: covered ? 'PAYMENT_RECEIVED' : null, body: `Payment of ${money(p.amountCents, p.currency)} verified (${p.reference ?? ''}).${covered ? '' : ` ${money(inv.totalCents - paid, inv.currency)} still to pay.`}` }, { kind: 'OPERATOR', op });
      if (covered && row.status === 'PAYMENT_PENDING') await tx.billingRequest.update({ where: { id: row.id }, data: { status: 'PAYMENT_RECEIVED', lastActivityAt: new Date() } });
      await this.notifyClient(tx, row, `Payment received for ${inv.number}`, covered ? 'Thank you. Sampledge will now approve and apply the change.' : `${money(inv.totalCents - paid, inv.currency)} is still to pay.`);
    }
    await this.audit.record(tx, { tenantId: p.tenantId, actorUserId: null, actorType: 'PLATFORM_ADMIN', action: 'billing.payment_verified', entityType: 'invoice', entityId: inv.id, metadata: { operator: op.email, number: inv.number, amountCents: p.amountCents, reference: p.reference } });
  }

  /** Voids the request's open invoice and drops placeholder payments. */
  private async closeMoney(tx: TenantTx, row: RequestRow): Promise<void> {
    if (row.invoiceId) await tx.invoice.updateMany({ where: { id: row.invoiceId, tenantId: row.tenantId, status: 'OPEN' }, data: { status: 'VOID' } });
    await tx.billingPayment.deleteMany({ where: { requestId: row.id, tenantId: row.tenantId, status: 'REQUESTED' } });
  }

  private async operatorChange(
    op: OperatorContext,
    id: string,
    ip: string | null,
    action: string,
    fn: (tx: TenantTx, row: RequestRow) => Promise<{ before?: Record<string, unknown>; after?: Record<string, unknown> }>,
  ): Promise<void> {
    const tenantId = await this.tenantOf(id);
    const res = await this.prisma.run({ tenantId }, async (tx) => fn(tx, await this.find(tx, tenantId, id)));
    await writePlatformAudit(this.prisma, { operatorId: op.id, action, tenantId, metadata: { requestId: id }, ip, ...(res.before ? { before: res.before } : {}), ...(res.after ? { after: res.after } : {}) });
  }

  private async tenantOf(id: string): Promise<string> {
    const row = await this.prisma.run({ operatorScan: true }, (tx) => tx.billingRequest.findUnique({ where: { id }, select: { tenantId: true } }));
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row.tenantId;
  }

  private async tenantOfPayment(id: string): Promise<string> {
    const row = await this.prisma.run({ operatorScan: true }, (tx) => tx.billingPayment.findUnique({ where: { id }, select: { tenantId: true } }));
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Payment not found.' });
    return row.tenantId;
  }

  private async find(tx: TenantTx, tenantId: string, id: string): Promise<RequestRow> {
    const row = await tx.billingRequest.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  private async event(tx: TenantTx, row: RequestRow, e: { kind: BillingRequestEventRow['kind']; status?: BillingRequestStatus | null; body?: string | null; internal?: boolean }, actor: Actor): Promise<void> {
    await tx.billingRequestEvent.create({
      data: {
        tenantId: row.tenantId, requestId: row.id, kind: e.kind, status: e.status ?? null, body: e.body ?? null, internal: e.internal ?? false,
        authorKind: actor.kind, authorName: actor.kind === 'USER' ? actor.name : actor.kind === 'OPERATOR' ? `${actor.op.name} (Sampledge)` : 'SampForce',
      },
    });
  }

  private async notifyClient(tx: TenantTx, row: RequestRow, title: string, body: string, actionRequired = false): Promise<void> {
    const people = await tx.membership.findMany({ where: { tenantId: row.tenantId, status: 'ACTIVE', role: { permissions: { has: 'billing:manage' } } }, select: { userId: true } });
    await this.notifications.send(tx, row.tenantId, [row.requestedById, ...people.map((p) => p.userId)], { type: 'billing.request_updated', title, body, link: `/app/billing?request=${row.id}`, actionRequired });
  }

  private async operatorNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    if (!list.length) return new Map();
    const ops = await this.prisma.platformOperator.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
    return new Map(ops.map((o) => [o.id, o.name]));
  }

  private async titleOf(tx: TenantTx, i: BillingRequestCreateInput): Promise<string> {
    switch (i.kind) {
      case 'UPGRADE_PLAN':
        return `Upgrade to ${await planDisplayName(tx, i.planCode!)}${i.interval === 'YEAR' ? ' (yearly)' : ''}`;
      case 'ADD_FEATURE':
        return `Add ${i.features!.length === 1 ? FEATURE_BY_KEY[i.features![0]!].label : `${i.features!.length} features`}`;
      case 'EXTEND_LIMIT': {
        const first = i.limits![0]!;
        return i.limits!.length === 1 ? `Raise ${await this.usage.meterLabel(first.meter)} to ${first.requested} per ${first.period === 'total' ? 'lifetime' : first.period}` : `Raise ${i.limits!.length} limits`;
      }
      case 'ADD_WORKSPACES': {
        const parts = [i.extraManagerWorkspaces ? `${i.extraManagerWorkspaces} Manager` : '', i.extraExecutiveWorkspaces ? `${i.extraExecutiveWorkspaces} Executive` : ''].filter(Boolean);
        return `Add ${parts.join(' and ')} Workspace${(i.extraManagerWorkspaces ?? 0) + (i.extraExecutiveWorkspaces ?? 0) > 1 ? 's' : ''}`;
      }
      case 'RENEWAL':
        return 'Renew subscription';
      default:
        return i.message.length > 70 ? `${i.message.slice(0, 67)}…` : i.message || BILLING_REQUEST_KIND_LABEL.OTHER;
    }
  }

  private async rows(tx: TenantTx, list: RequestRow[]): Promise<BillingRequestRow[]> {
    const invIds = list.map((r) => r.invoiceId).filter((x): x is string => !!x);
    const [invoices, payments] = await Promise.all([
      invIds.length ? tx.invoice.findMany({ where: { id: { in: invIds } }, select: { id: true, number: true } }) : Promise.resolve([]),
      list.length ? tx.billingPayment.findMany({ where: { requestId: { in: list.map((r) => r.id) } }, orderBy: { createdAt: 'desc' }, select: { requestId: true, status: true } }) : Promise.resolve([]),
    ]);
    const inv = new Map(invoices.map((i) => [i.id, i.number]));
    return list.map((r) => toRow(r, r.invoiceId ? (inv.get(r.invoiceId) ?? null) : null, payments.filter((p) => p.requestId === r.id).map((p) => p.status)));
  }

  private async detailOf(tx: TenantTx, row: RequestRow, operator: boolean): Promise<BillingRequestDetail> {
    const [events, payments, inv] = await Promise.all([
      tx.billingRequestEvent.findMany({ where: { requestId: row.id, tenantId: row.tenantId, ...(operator ? {} : { internal: false }) }, orderBy: { createdAt: 'asc' } }),
      tx.billingPayment.findMany({ where: { requestId: row.id, tenantId: row.tenantId }, orderBy: { createdAt: 'desc' } }),
      row.invoiceId ? tx.invoice.findFirst({ where: { id: row.invoiceId, tenantId: row.tenantId }, select: { number: true } }) : Promise.resolve(null),
    ]);
    return {
      ...toRow(row, inv?.number ?? null, payments.map((p) => p.status)),
      quotation: quotationOf(row),
      events: events.map((e) => ({ id: e.id, kind: e.kind as BillingRequestEventRow['kind'], status: (e.status as BillingRequestStatus | null) ?? null, body: e.body, author: e.authorName, authorKind: e.authorKind as BillingRequestEventRow['authorKind'], internal: e.internal, createdAt: e.createdAt.toISOString() })),
      payments: payments.map(paymentRow),
      rejectionReason: row.rejectionReason,
      appliedChanges: row.appliedChanges,
    };
  }
}

function openStatuses(): readonly BillingRequestStatus[] {
  return ['SUBMITTED', 'UNDER_REVIEW', 'QUOTATION_SHARED', 'AWAITING_CUSTOMER_APPROVAL', 'PAYMENT_PENDING', 'PAYMENT_RECEIVED', 'APPROVED'];
}

function quotationOf(row: RequestRow): QuotationRow | null {
  return row.quotation && typeof row.quotation === 'object' ? (row.quotation as unknown as QuotationRow) : null;
}

/** The request's payment state: the latest payment's, or "not initiated" before an invoice exists. */
function paymentStateOf(statuses: string[], row: RequestRow): PaymentState {
  if (statuses.includes('SUCCESSFUL') && ['PAYMENT_RECEIVED', 'APPROVED', 'COMPLETED'].includes(row.status)) return 'SUCCESSFUL';
  if (statuses.includes('UNDER_VERIFICATION')) return 'UNDER_VERIFICATION';
  return (statuses[0] as PaymentState | undefined) ?? (row.status === 'PAYMENT_RECEIVED' || row.status === 'APPROVED' || row.status === 'COMPLETED' ? 'SUCCESSFUL' : 'NOT_INITIATED');
}

function toRow(r: RequestRow, invoiceNumber: string | null, paymentStatuses: string[]): BillingRequestRow {
  return {
    id: r.id, number: r.number, kind: r.kind as BillingRequestKind, status: r.status as BillingRequestStatus, title: r.title,
    details: r.details as unknown as BillingRequestCreateInput, requestedBy: r.requestedByName, createdAt: r.createdAt.toISOString(), updatedAt: r.lastActivityAt.toISOString(),
    totalCents: r.totalCents, currency: r.currency, paymentStatus: paymentStateOf(paymentStatuses, r), invoiceId: r.invoiceId, invoiceNumber,
  };
}

export function paymentRow(p: PaymentRowDb): BillingPaymentRow {
  return {
    id: p.id, invoiceId: p.invoiceId, requestId: p.requestId, amountCents: p.amountCents, currency: p.currency, channel: (p.channel as PaymentChannel | null) ?? null,
    gateway: p.gateway, status: p.status as PaymentState, reference: p.reference, note: p.note, paidOn: iso(p.paidOn)?.slice(0, 10) ?? null,
    submittedAt: iso(p.submittedAt), verifiedAt: iso(p.verifiedAt), verifiedBy: p.verifiedByEmail ? 'Sampledge billing team' : null, failureReason: p.failureReason, refundedAt: iso(p.refundedAt), createdAt: p.createdAt.toISOString(),
  };
}

export function money(cents: number, currency: string): string {
  return `${currency} ${(cents / 100).toFixed(2)}`;
}

const channelLabel = (c: PaymentChannel) => c.toLowerCase().replace(/_/g, ' ');

