import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  extensionCompanySearchSchema,
  extensionEmailListSchema,
  type ExtensionLinkedinAddInput,
  extensionLinkedinAddSchema,
  type ExtensionLinkedinCompanyInput,
  extensionLinkedinCompanySchema,
  type ExtensionLinkedinPrepareInput,
  extensionLinkedinPrepareSchema,
  type ExtensionCaptureInput,
  extensionCaptureSchema,
  type ExtensionLookupInput,
  extensionLookupSchema,
  type ExtensionTokenCreateInput,
  extensionTokenCreateSchema,
} from '@dealflow/types';
import { Auth, type AuthContext, ExtensionAccess, Meta, type RequestMeta, RequirePermissions, RequireFeature } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { ExtensionService } from './extension.service';
import { LinkedinService } from './linkedin.service';
import { NoPasswordConfirmation } from '../common/password-confirmation';

/** Connections are managed from the web app only; an extension token cannot create or list them. */
@Controller('extension/connections')
@RequireFeature('browser_extension')
export class ExtensionConnectionsController {
  constructor(private readonly extension: ExtensionService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.extension.listTokens(auth);
  }

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionTokenCreateSchema)) body: ExtensionTokenCreateInput, @Meta() meta: RequestMeta) {
    return this.extension.createToken(auth, body.name, meta);
  }

  @NoPasswordConfirmation('Withdraws the browser extension’s access; it must stay quick')
  @Delete(':id')
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Meta() meta: RequestMeta) {
    return this.extension.revokeToken(auth, id, meta);
  }
}

@Controller('extension')
@RequireFeature('browser_extension')
@ExtensionAccess()
export class ExtensionController {
  constructor(private readonly extension: ExtensionService) {}

  @Get('me')
  me(@Auth() auth: AuthContext) {
    return this.extension.me(auth);
  }

  /** The extension ends its own connection when the person disconnects it. */
  @Post('disconnect')
  @HttpCode(204)
  disconnect(@Auth() auth: AuthContext, @Meta() meta: RequestMeta) {
    return this.extension.revokeToken(auth, auth.sessionId, meta);
  }

  @Post('lookup')
  @HttpCode(200)
  @RequirePermissions('leads:read')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  lookup(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionLookupSchema)) body: ExtensionLookupInput) {
    return this.extension.lookup(auth, body);
  }

  @Post('capture')
  @HttpCode(200)
  @RequirePermissions('leads:write')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  capture(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionCaptureSchema)) body: ExtensionCaptureInput, @Meta() meta: RequestMeta) {
    return this.extension.capture(auth, body, meta);
  }
}

/**
 * Adding people the person ticked on a LinkedIn page as employees of a company (ADR 0120). The extension sends only
 * what the open page showed; SampForce never reads LinkedIn itself.
 */
@Controller('extension/linkedin')
@RequireFeature('browser_extension')
@ExtensionAccess()
export class ExtensionLinkedinController {
  constructor(private readonly linkedin: LinkedinService) {}

  @Post('prepare')
  @HttpCode(200)
  @RequirePermissions('companies:read')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  prepare(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionLinkedinPrepareSchema)) body: ExtensionLinkedinPrepareInput) {
    return this.linkedin.prepare(auth, body);
  }

  @Get('companies')
  @RequirePermissions('companies:read')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  companies(@Auth() auth: AuthContext, @Query(new ZodPipe(extensionCompanySearchSchema)) q: { q: string }) {
    return this.linkedin.search(auth, q.q);
  }

  @Post('companies')
  @RequirePermissions('companies:write')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  createCompany(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionLinkedinCompanySchema)) body: ExtensionLinkedinCompanyInput, @Meta() meta: RequestMeta) {
    return this.linkedin.createCompany(auth, body, meta);
  }

  @Post('add')
  @HttpCode(200)
  @RequirePermissions('companies:read', 'contacts:write')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  add(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionLinkedinAddSchema)) body: ExtensionLinkedinAddInput, @Meta() meta: RequestMeta) {
    return this.linkedin.add(auth, body, meta);
  }

  /** Checks the addresses now: one short conversation with the company's mail server. */
  @Post('check-emails')
  @HttpCode(200)
  @RequirePermissions('contacts:write')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  check(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionEmailListSchema)) body: { emails: string[] }) {
    return this.linkedin.check(auth, body.emails);
  }

  @Post('email-status')
  @HttpCode(200)
  @RequirePermissions('contacts:read')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  status(@Auth() auth: AuthContext, @Body(new ZodPipe(extensionEmailListSchema)) body: { emails: string[] }) {
    return this.linkedin.status(auth, body.emails);
  }
}
