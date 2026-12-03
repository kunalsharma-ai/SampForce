import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type EmailAccessInput,
  emailAccessSchema,
  type EmailAccountInput,
  type EmailAccountPatch,
  emailAccountPatchSchema,
  emailAccountSchema,
  emailAllocationSchema,
  type EmailDelegationInput,
  emailDelegationSchema,
  type EmailTestInput,
  emailTestSchema,
  emailWizardSchema,
  type ImapConnectionInput,
  imapConnectionPatchSchema,
  imapConnectionSchema,
  type SmtpConnectionInput,
  smtpConnectionPatchSchema,
  smtpConnectionSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ConfirmPassword, NoPasswordConfirmation } from '../common/password-confirmation';
import { ZodPipe } from '../common/zod.pipe';
import { CommSettingsService } from './comm-settings.service';

const kindQuery = z.object({ kind: z.enum(['SMTP', 'IMAP']).optional() });
const statusBody = z.object({ status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']) });
const eventsQuery = z.object({
  accountId: z.string().uuid().optional(),
  connectionId: z.string().uuid().optional(),
  failed: z.enum(['0', '1']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.string().max(40).optional(),
});
const patchBody = z.union([smtpConnectionPatchSchema, imapConnectionPatchSchema]);
const nodeParam = new ZodPipe(z.string().min(1).max(80));
const microsoftBody = z.object({
  provider: z.enum(['microsoft365', 'outlook']),
  address: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(120),
  displayName: z.string().trim().max(120).optional(),
  workspaceNodeId: z.string().max(80).nullable().optional(),
  sharing: z.enum(['SHARED', 'PRIVATE']).default('SHARED'),
});

/**
 * Communication Settings (ADR 0116). Open to every signed-in person: what each one sees and may change is decided in
 * the service from their workspace level, the Super Workspace's delegation and their access rows, never by the page.
 */
@Controller('communication-settings')
@RequirePermissions('activities:read')
export class CommSettingsController {
  constructor(private readonly comm: CommSettingsService) {}

  @Get('overview')
  overview(@Auth() auth: AuthContext) {
    return this.comm.overview(auth);
  }

  @Get('workspaces')
  workspaces(@Auth() auth: AuthContext) {
    return this.comm.workspaces(auth);
  }

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.comm.mine(auth);
  }

  @Put('mine/default/:accountId')
  myDefault(@Auth() auth: AuthContext, @Param('accountId', ParseUUIDPipe) accountId: string) {
    return this.comm.setMyDefault(auth, accountId);
  }

  // Connections ----------------------------------------------------------------------------------------------------

  @Get('connections')
  connections(@Auth() auth: AuthContext, @Query(new ZodPipe(kindQuery)) q: z.infer<typeof kindQuery>) {
    return this.comm.connections(auth, q.kind);
  }

  @Post('smtp')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  createSmtp(@Auth() auth: AuthContext, @Body(new ZodPipe(smtpConnectionSchema)) body: SmtpConnectionInput, @Meta() meta: RequestMeta) {
    return this.comm.createSmtp(auth, body, meta);
  }

  @Post('imap')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  createImap(@Auth() auth: AuthContext, @Body(new ZodPipe(imapConnectionSchema)) body: ImapConnectionInput, @Meta() meta: RequestMeta) {
    return this.comm.createImap(auth, body, meta);
  }

  @Post('test')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  testUnsaved(@Auth() auth: AuthContext, @Body(new ZodPipe(emailTestSchema)) body: EmailTestInput) {
    return this.comm.testUnsaved(auth, body);
  }

  @Patch('connections/:id')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(patchBody)) body: Partial<SmtpConnectionInput & ImapConnectionInput>, @Meta() meta: RequestMeta) {
    return this.comm.updateConnection(auth, id, body, meta);
  }

  @Post('connections/:id/test')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  test(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.comm.test(auth, id);
  }

  @Post('connections/:id/status')
  @HttpCode(200)
  status(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(statusBody)) body: z.infer<typeof statusBody>, @Meta() meta: RequestMeta) {
    return this.comm.setConnectionStatus(auth, id, body.status, meta);
  }

  @Post('connections/:id/default')
  @HttpCode(200)
  makeDefault(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.comm.makeDefault(auth, id, meta);
  }

  @Post('connections/:id/sync')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  sync(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.comm.syncNow(auth, id);
  }

  @ConfirmPassword()
  @Delete('connections/:id')
  removeConnection(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.comm.deleteConnection(auth, id, meta);
  }

  // Accounts -------------------------------------------------------------------------------------------------------

  @Post('wizard')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  wizard(@Auth() auth: AuthContext, @Body(new ZodPipe(emailWizardSchema)) body: z.output<typeof emailWizardSchema>, @Meta() meta: RequestMeta) {
    return this.comm.wizard(auth, body, meta);
  }

  @Post('microsoft/start')
  @HttpCode(200)
  microsoft(@Auth() auth: AuthContext, @Body(new ZodPipe(microsoftBody)) body: z.output<typeof microsoftBody>) {
    return this.comm.microsoftStart(auth, body);
  }

  @Get('accounts')
  accounts(@Auth() auth: AuthContext) {
    return this.comm.accounts(auth);
  }

  @Get('accounts/:id')
  account(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.comm.account(auth, id);
  }

  @Post('accounts')
  createAccount(@Auth() auth: AuthContext, @Body(new ZodPipe(emailAccountSchema)) body: EmailAccountInput, @Meta() meta: RequestMeta) {
    return this.comm.createAccount(auth, body, meta);
  }

  @Patch('accounts/:id')
  updateAccount(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(emailAccountPatchSchema)) body: EmailAccountPatch, @Meta() meta: RequestMeta) {
    return this.comm.updateAccount(auth, id, body, meta);
  }

  @ConfirmPassword()
  @Delete('accounts/:id')
  removeAccount(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.comm.deleteAccount(auth, id, meta);
  }

  @Put('accounts/:id/allocations')
  allocations(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(emailAllocationSchema)) body: z.infer<typeof emailAllocationSchema>, @Meta() meta: RequestMeta) {
    return this.comm.setAllocations(auth, id, body.workspaceNodeIds, meta);
  }

  @Put('accounts/:id/access')
  access(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(emailAccessSchema)) body: EmailAccessInput, @Meta() meta: RequestMeta) {
    return this.comm.setAccess(auth, id, body, meta);
  }

  @NoPasswordConfirmation('Removing someone’s access keeps the record; access can be given again at once')
  @Delete('accounts/:id/access/:userId')
  revoke(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Meta() meta: RequestMeta) {
    return this.comm.revoke(auth, id, userId, meta);
  }

  // Delegation and log ---------------------------------------------------------------------------------------------

  @Get('delegations')
  delegations(@Auth() auth: AuthContext) {
    return this.comm.delegations(auth);
  }

  @Put('delegations/:nodeId')
  setDelegation(@Auth() auth: AuthContext, @Param('nodeId', nodeParam) nodeId: string, @Body(new ZodPipe(emailDelegationSchema)) body: EmailDelegationInput, @Meta() meta: RequestMeta) {
    return this.comm.setDelegation(auth, nodeId, body.rights, meta);
  }

  @Get('events')
  events(@Auth() auth: AuthContext, @Query(new ZodPipe(eventsQuery)) q: z.infer<typeof eventsQuery>) {
    return this.comm.events(auth, { accountId: q.accountId, connectionId: q.connectionId, failed: q.failed === '1', limit: q.limit, before: q.before });
  }
}
