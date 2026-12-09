import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  assignBillingRequestSchema,
  type BillingPoliciesInput,
  billingPoliciesSchema,
  type BillingRequestCreateInput,
  billingRequestCreateSchema,
  billingRequestMessageSchema,
  billingRequestOptionalReasonSchema,
  billingRequestReasonSchema,
  BILLING_REQUEST_STATUSES,
  paymentMethodsSchema,
  type PaymentSubmitInput,
  paymentSubmitSchema,
  type QuotationInput,
  quotationSchema,
  recordPaymentSchema,
  type BillingUsageHistoryQuery,
  billingUsageHistoryQuerySchema,
  verifyPaymentSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, Public, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../common/prisma.service';
import { Operator, type OperatorContext, operatorContext, OperatorGuard, OperatorPermission } from '../operator/operator-auth';
import { BillingDashboardService } from './billing-dashboard.service';
import { BillingRequestsService } from './billing-requests.service';
import { BillingSettingsService } from './billing-settings.service';

const ip = (req: Request) => req.ip ?? null;
const uuid = new ParseUUIDPipe();

/** The Super Workspace's billing dashboard and its requests to the Sampledge billing team (ADR 0143). */
@Controller('billing')
export class BillingRequestsController {
  constructor(
    private readonly requests: BillingRequestsService,
    private readonly dashboard: BillingDashboardService,
  ) {}

  @Get('dashboard')
  @RequirePermissions('billing:read')
  board(@Auth() auth: AuthContext) {
    return this.dashboard.dashboard(auth);
  }

  @Get('usage-history')
  @RequirePermissions('billing:read')
  usageHistory(@Auth() auth: AuthContext, @Query(new ZodPipe(billingUsageHistoryQuerySchema)) q: BillingUsageHistoryQuery) {
    return this.dashboard.usageHistory(auth, q);
  }

  @Get('requests')
  @RequirePermissions('billing:read')
  list(@Auth() auth: AuthContext) {
    return this.requests.list(auth);
  }

  @Get('requests/:id')
  @RequirePermissions('billing:read')
  detail(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.requests.detail(auth, id);
  }

  @Post('requests')
  @RequirePermissions('billing:manage')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(billingRequestCreateSchema)) body: BillingRequestCreateInput, @Meta() meta: RequestMeta) {
    return this.requests.create(auth, body, meta);
  }

  @Post('requests/:id/messages')
  @HttpCode(200)
  @RequirePermissions('billing:manage')
  message(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(billingRequestMessageSchema)) body: { body: string }) {
    return this.requests.message(auth, id, body.body);
  }

  @Post('requests/:id/quotation/seen')
  @HttpCode(200)
  @RequirePermissions('billing:manage')
  seen(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.requests.seen(auth, id);
  }

  @Post('requests/:id/quotation/accept')
  @HttpCode(200)
  @RequirePermissions('billing:manage')
  accept(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.requests.accept(auth, id, meta);
  }

  @Post('requests/:id/quotation/changes')
  @HttpCode(200)
  @RequirePermissions('billing:manage')
  changes(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(billingRequestReasonSchema)) body: { reason: string }) {
    return this.requests.askChanges(auth, id, body.reason);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  @RequirePermissions('billing:manage')
  withdraw(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(billingRequestOptionalReasonSchema)) body: { reason: string }, @Meta() meta: RequestMeta) {
    return this.requests.withdraw(auth, id, body.reason, meta);
  }

  @Get('payments')
  @RequirePermissions('billing:read')
  payments(@Auth() auth: AuthContext) {
    return this.requests.payments(auth);
  }

  @Post('invoices/:id/payments')
  @RequirePermissions('billing:manage')
  pay(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(paymentSubmitSchema)) body: PaymentSubmitInput, @Meta() meta: RequestMeta) {
    return this.requests.submitPayment(auth, id, body, meta);
  }

  @Get('invoices/:id/document')
  @RequirePermissions('billing:read')
  document(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.requests.invoiceDocument(auth.tenantId, id);
  }
}

const listQuery = z.object({ status: z.union([z.enum(BILLING_REQUEST_STATUSES), z.enum(['open', 'closed'])]).optional(), search: z.string().trim().max(100).optional() }).strict();
const noteSchema = z.object({ body: z.string().trim().min(1).max(4000), internal: z.boolean().default(false) }).strict();

/** The Sampledge billing team's queue in the Console (ADR 0143). */
@Controller('operator/billing')
@Public()
@UseGuards(OperatorGuard)
export class ConsoleBillingController {
  constructor(
    private readonly requests: BillingRequestsService,
    private readonly settings: BillingSettingsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('requests')
  @OperatorPermission('billing.view')
  list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.requests.operatorList(q);
  }

  @Get('counts')
  @OperatorPermission('billing.view')
  counts() {
    return this.requests.operatorCounts();
  }

  @Get('requests/:id')
  @OperatorPermission('billing.view')
  detail(@Param('id', uuid) id: string) {
    return this.requests.operatorDetail(id);
  }

  @Post('requests/:id/review')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  review(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.requests.review(op, id, ip(req));
  }

  @Post('requests/:id/assign')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  assign(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(assignBillingRequestSchema)) body: { operatorId: string | null }, @Req() req: Request) {
    return this.requests.assign(op, id, body.operatorId, ip(req));
  }

  @Post('requests/:id/notes')
  @HttpCode(200)
  @OperatorPermission('billing.view')
  note(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(noteSchema)) body: z.infer<typeof noteSchema>, @Req() req: Request) {
    return this.requests.note(op, id, body.body, body.internal, ip(req));
  }

  @Post('requests/:id/quotation')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  quote(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(quotationSchema)) body: QuotationInput, @Req() req: Request) {
    return this.requests.quote(op, id, body, ip(req));
  }

  @Post('requests/:id/reject')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  reject(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(billingRequestReasonSchema)) body: { reason: string }, @Req() req: Request) {
    return this.requests.reject(op, id, body.reason, ip(req));
  }

  @Post('requests/:id/payments')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  record(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(recordPaymentSchema)) body: z.infer<typeof recordPaymentSchema>, @Req() req: Request) {
    return this.requests.recordPayment(op, id, body, ip(req));
  }

  @Post('requests/:id/approve')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  approve(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.requests.approve(op, id, ip(req));
  }

  @Post('requests/:id/apply')
  @HttpCode(200)
  @OperatorPermission('billing.manage', 'subscriptions.manage')
  apply(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Req() req: Request) {
    return this.requests.apply(op, id, ip(req));
  }

  @Get('payments')
  @OperatorPermission('billing.view')
  payments() {
    return this.requests.paymentsToVerify();
  }

  @Post('payments/:id/verify')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  verify(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(verifyPaymentSchema)) body: z.infer<typeof verifyPaymentSchema>, @Req() req: Request) {
    return this.requests.verifyPayment(op, id, body, ip(req));
  }

  @Post('payments/:id/fail')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  fail(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(billingRequestReasonSchema)) body: { reason: string }, @Req() req: Request) {
    return this.requests.failPayment(op, id, body.reason, ip(req));
  }

  @Post('payments/:id/refund')
  @HttpCode(200)
  @OperatorPermission('billing.manage')
  refund(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(billingRequestReasonSchema)) body: { reason: string }, @Req() req: Request) {
    return this.requests.refundPayment(op, id, body.reason, ip(req));
  }

  @Get('clients/:tenantId/invoices/:id')
  @OperatorPermission('billing.view')
  invoice(@Param('tenantId', uuid) tenantId: string, @Param('id', uuid) id: string) {
    return this.requests.invoiceDocument(tenantId, id);
  }

  @Get('settings')
  @OperatorPermission('billing.view')
  async getSettings() {
    return { policies: await this.settings.policies(), paymentMethods: await this.settings.paymentMethods() };
  }

  @Put('settings/policies')
  @OperatorPermission('billing.manage')
  policies(@Operator() op: OperatorContext, @Body(new ZodPipe(billingPoliciesSchema)) body: BillingPoliciesInput, @Req() req: Request) {
    return this.settings.setPolicies(op, body, ip(req));
  }

  @Put('settings/payment-methods')
  @OperatorPermission('billing.manage')
  methods(@Operator() op: OperatorContext, @Body(new ZodPipe(paymentMethodsSchema)) body: z.infer<typeof paymentMethodsSchema>, @Req() req: Request) {
    return this.settings.setPaymentMethods(op, body.methods, ip(req));
  }

  /** Console users who can handle billing requests, for assigning one. */
  @Get('team')
  @OperatorPermission('billing.view')
  async team() {
    const ops = await this.prisma.platformOperator.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' } });
    const out: { id: string; name: string; email: string }[] = [];
    for (const o of ops) if ((await operatorContext(this.prisma, o)).permissions.includes('billing.manage')) out.push({ id: o.id, name: o.name, email: o.email });
    return out;
  }
}
