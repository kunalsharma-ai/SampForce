import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  type ConsoleSetupInput,
  consoleSetupSchema,
  emailSchema,
  type OperatorInviteInput,
  operatorInviteSchema,
  type OperatorRoleInput,
  operatorRoleInputSchema,
  type OperatorRoleUpdate,
  operatorRoleUpdateSchema,
  type OperatorRecoveryResetInput,
  operatorRecoveryResetSchema,
  type OperatorServerKeyResetInput,
  operatorServerKeyResetSchema,
  type OperatorSetPasswordInput,
  operatorSetPasswordSchema,
  type OperatorUpdateInput,
  operatorUpdateSchema,
  z,
} from '@dealflow/types';
import { Public } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { OperatorAdminService } from './operator-admin.service';
import { OperatorSecurityService } from './operator-security.service';
import { Operator, OperatorAny, type OperatorContext, OperatorGuard, OperatorPermission, OperatorPublic, OperatorTokens } from './operator-auth';
import { NoPasswordConfirmation } from '../common/password-confirmation/password-confirmation.decorator';

const ip = (req: Request) => req.ip ?? null;
/** Sign-in and password links: the same per-address limit as workspace sign-in (10 a minute unless configured). */
const AUTH_LIMIT = { default: { limit: Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE ?? 10), ttl: 60_000 } };
const roleId = z.string().trim().min(1).max(64);

/** Operators, roles and password links of the Console (ADR 0074). `@Public()` only skips the workspace guard. */
@Controller('operator')
@Public()
@UseGuards(OperatorGuard)
export class OperatorAdminController {
  constructor(
    private readonly admin: OperatorAdminService,
    private readonly security: OperatorSecurityService,
    private readonly tokens: OperatorTokens,
  ) {}

  @Get('operators')
  @OperatorPermission('operators.manage')
  operators() {
    return this.admin.list();
  }

  @Post('operators')
  @OperatorPermission('operators.manage')
  invite(@Operator() op: OperatorContext, @Body(new ZodPipe(operatorInviteSchema)) body: OperatorInviteInput, @Req() req: Request) {
    return this.admin.invite(op, body, ip(req));
  }

  @Patch('operators/:id')
  @OperatorPermission('operators.manage')
  update(@Operator() op: OperatorContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(operatorUpdateSchema)) body: OperatorUpdateInput, @Req() req: Request) {
    return this.admin.update(op, id, body, ip(req));
  }

  /** A new link: an invitation for someone who has not joined yet, otherwise a password reset. */
  @Post('operators/:id/link')
  @OperatorPermission('operators.manage')
  @HttpCode(200)
  link(@Operator() op: OperatorContext, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request) {
    return this.admin.resetLink(op, id, ip(req));
  }

  @Get('roles')
  @OperatorPermission('operators.manage')
  roles() {
    return this.admin.roles();
  }

  @Post('roles')
  @OperatorPermission('operators.manage')
  createRole(@Operator() op: OperatorContext, @Body(new ZodPipe(operatorRoleInputSchema)) body: OperatorRoleInput, @Req() req: Request) {
    return this.admin.createRole(op, body, ip(req));
  }

  @Patch('roles/:id')
  @OperatorPermission('operators.manage')
  updateRole(@Operator() op: OperatorContext, @Param('id', new ZodPipe(roleId)) id: string, @Body(new ZodPipe(operatorRoleUpdateSchema)) body: OperatorRoleUpdate, @Req() req: Request) {
    return this.admin.updateRole(op, id, body, ip(req));
  }

  @Delete('roles/:id')
  @NoPasswordConfirmation('Only an unused custom role can be deleted; its permissions are kept in the audit entry')
  @OperatorPermission('operators.manage')
  @HttpCode(204)
  deleteRole(@Operator() op: OperatorContext, @Param('id', new ZodPipe(roleId)) id: string, @Req() req: Request) {
    return this.admin.deleteRole(op, id, ip(req));
  }

  // ───── Choosing a password from a link (signed out) ─────

  @Post('password/forgot')
  @OperatorPublic()
  @HttpCode(204)
  @Throttle(AUTH_LIMIT)
  forgot(@Body(new ZodPipe(z.object({ email: emailSchema }).strict())) body: { email: string }, @Req() req: Request) {
    return this.admin.forgot(body.email, ip(req));
  }

  @Get('password/link')
  @OperatorPublic()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  linkInfo(@Query(new ZodPipe(z.object({ token: z.string().min(20).max(200) }).strict())) q: { token: string }) {
    return this.admin.tokenInfo(q.token);
  }

  /**
   * Sets the password and signs the operator in, unless two-step verification is on: then the answer says to sign in
   * with the new password and a code. Links are 256-bit and single-use, so the limit only stops floods.
   */
  @Post('password')
  @OperatorPublic()
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async setPassword(@Body(new ZodPipe(operatorSetPasswordSchema)) body: OperatorSetPasswordInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.finish(await this.admin.setPassword(body.token, body.password, ip(req)), req, res);
  }

  // ───── Self-service setup and reset with a server key (ADR 0154) ─────

  /** Whether the sign-in page should offer first-time setup, and whether reset emails can be sent. */
  @Get('setup')
  @OperatorPublic()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  setupState() {
    return this.admin.setupState();
  }

  /** Creates the first Super Admin (no key in the first hours, a server key after), then signs them in. Closed once a Super Admin exists. */
  @Post('setup')
  @OperatorPublic()
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async setup(@Body(new ZodPipe(consoleSetupSchema)) body: ConsoleSetupInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const done = await this.admin.setup({ ...body, key: body.key || undefined }, ip(req));
    return { ...(await this.finish(done, req, res)), recoveryCodes: done.recoveryCodes };
  }

  /** "Forgot password" in the browser: username or email, one password recovery code, the new password. */
  @Post('password/recovery-code')
  @OperatorPublic()
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async resetWithRecoveryCode(@Body(new ZodPipe(operatorRecoveryResetSchema)) body: OperatorRecoveryResetInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const done = await this.admin.resetWithRecoveryCode(body, ip(req));
    return { ...(await this.finish(done, req, res)), recoveryCodesLeft: done.remaining };
  }

  /** How many password recovery codes the signed-in operator has left. */
  @Get('me/password-recovery-codes')
  @OperatorAny()
  recoveryCodesState(@Operator() op: OperatorContext) {
    return this.admin.recoveryCodesState(op);
  }

  /** New password recovery codes (shown once); needs the current password. */
  @Post('me/password-recovery-codes')
  @OperatorAny()
  @HttpCode(200)
  regenerateRecoveryCodes(@Operator() op: OperatorContext, @Body(new ZodPipe(z.object({ password: z.string().min(1).max(200) }).strict())) body: { password: string }, @Req() req: Request) {
    return this.admin.regenerateRecoveryCodes(op, body.password, ip(req));
  }

  /** "Forgot password" without email: a server key, the account's email and the new password. */
  @Post('password/server-key')
  @OperatorPublic()
  @HttpCode(200)
  @Throttle(AUTH_LIMIT)
  async resetWithServerKey(@Body(new ZodPipe(operatorServerKeyResetSchema)) body: OperatorServerKeyResetInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.finish(await this.admin.resetWithServerKey(body, ip(req)), req, res);
  }

  /** Signs the operator in after a new password, unless two-step verification is on (then they sign in with a code). */
  private async finish(done: { operatorId: string; signIn: boolean }, req: Request, res: Response) {
    if (!done.signIn) return { signedIn: false };
    const step = await this.security.signedIn(done.operatorId, false, { ip: ip(req), userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null });
    this.tokens.cookie(res, await this.tokens.sign(step.operator.id, step.sessionId, step.seconds), step.seconds);
    return { signedIn: true, ...step.operator, mfaSetupRequired: step.mfaSetupRequired };
  }
}
