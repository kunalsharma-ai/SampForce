import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type OrgIntegrationCheckInput,
  orgIntegrationCheckSchema,
  type OrgIntegrationCreateInput,
  orgIntegrationCreateSchema,
  type OrgIntegrationOAuthStartInput,
  orgIntegrationOAuthStartSchema,
  type OrgIntegrationUpdateInput,
  orgIntegrationUpdateSchema,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ConfirmPassword } from '../common/password-confirmation';
import { ZodPipe } from '../common/zod.pipe';
import { CompanyOAuthService } from './company-oauth.service';
import { OrgIntegrationsService } from './org-integrations.service';

/** API & Integrations (ADR 0104): the Super Workspace's own connections. Workspace admins of the Super Workspace only. */
@Controller('org-integrations')
@RequirePermissions('integrations:manage')
export class OrgIntegrationsController {
  constructor(
    private readonly svc: OrgIntegrationsService,
    private readonly oauth: CompanyOAuthService,
  ) {}

  @Get('catalogue')
  catalogue(@Auth() auth: AuthContext) {
    return this.svc.catalogue(auth);
  }

  /** Company dialers and other built-in connections, for the Connected list. */
  @Get('built-in')
  builtIn(@Auth() auth: AuthContext) {
    return this.svc.builtIn(auth);
  }

  /** Every connection the organisation has, in one list (ADR 0110). */
  @Get('overview')
  overview(@Auth() auth: AuthContext) {
    return this.svc.overview(auth);
  }

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Post('check')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  check(@Auth() auth: AuthContext, @Body(new ZodPipe(orgIntegrationCheckSchema)) body: OrgIntegrationCheckInput) {
    return this.svc.check(auth, body);
  }

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(orgIntegrationCreateSchema)) body: OrgIntegrationCreateInput, @Meta() meta: RequestMeta) {
    return this.svc.create(auth, body, meta);
  }

  /** Microsoft 365 / Google Workspace: saves the connection as Connecting and answers the provider's sign-in address. */
  @Post('oauth/start')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  startOAuth(@Auth() auth: AuthContext, @Body(new ZodPipe(orgIntegrationOAuthStartSchema)) body: OrgIntegrationOAuthStartInput, @Meta() meta: RequestMeta) {
    return this.oauth.start(auth, body, meta);
  }

  @Get(':id')
  detail(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.detail(auth, id);
  }

  @Patch(':id')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(orgIntegrationUpdateSchema)) body: OrgIntegrationUpdateInput, @Meta() meta: RequestMeta) {
    return this.svc.update(auth, id, body, meta);
  }

  @Post(':id/test')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  test(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.test(auth, id);
  }

  @ConfirmPassword()
  @Post(':id/disconnect')
  @HttpCode(200)
  disconnect(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.svc.disconnect(auth, id, meta);
  }
}
