import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  type EmailChangeInput,
  emailChangeSchema,
  type EmailCheckInput,
  emailCheckSchema,
  type EmailLookupInput,
  emailLookupSchema,
  type EmailPatternApplyInput,
  emailPatternApplySchema,
  type EmailPatternPreviewInput,
  emailPatternPreviewSchema,
  type EmailVerifierExportQuery,
  emailVerifierExportSchema,
  type EmailVerifierQuery,
  emailVerifierQuerySchema,
  type EmailVerifyInput,
  emailVerifySchema,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { EmailEditService } from './email-edit.service';
import { EmailPatternsService } from './email-patterns.service';
import { EmailVerifierService } from './email-verifier.service';

const uuid = new ParseUUIDPipe();

/**
 * The Email Verifier (ADR 0110). Part of contact management, so every plan has it: it needs no provider and costs
 * nothing to run.
 */
@Controller('email-verifier')
export class EmailVerifierController {
  constructor(
    private readonly verifier: EmailVerifierService,
    private readonly edits: EmailEditService,
  ) {}

  /** The list as an Excel file, with the same filters (a status card, source, search). */
  @Get('export')
  @RequirePermissions('contacts:read')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async export(@Auth() auth: AuthContext, @Query(new ZodPipe(emailVerifierExportSchema)) q: EmailVerifierExportQuery, @Meta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    const file = await this.verifier.exportXlsx(auth, q, meta);
    res.setHeader('content-type', file.contentType);
    res.setHeader('content-disposition', `attachment; filename="${file.filename.replace(/[^\w.-]/g, '_')}"`);
    res.setHeader('x-row-count', String(file.rows));
    res.setHeader('cache-control', 'no-store');
    return new StreamableFile(file.data as Buffer);
  }

  /** Whether this server can check mailboxes (outgoing port 25). `fresh=true` tests again now. */
  @Get('server-check')
  @RequirePermissions('contacts:read')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  serverCheck(@Query('fresh') fresh?: string) {
    return this.verifier.serverCheck(fresh === 'true');
  }

  /** Corrects an address on every record the person can change, then checks the new one at once. */
  @Post('change')
  @HttpCode(200)
  @RequirePermissions('contacts:write')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  change(@Auth() auth: AuthContext, @Body(new ZodPipe(emailChangeSchema)) body: EmailChangeInput, @Meta() meta: RequestMeta) {
    return this.edits.change(auth, body, meta);
  }

  @Get()
  @RequirePermissions('contacts:read')
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(emailVerifierQuerySchema)) q: EmailVerifierQuery) {
    return this.verifier.list(auth, q);
  }

  @Post('lookup')
  @HttpCode(200)
  @RequirePermissions('contacts:read')
  lookup(@Auth() auth: AuthContext, @Body(new ZodPipe(emailLookupSchema)) body: EmailLookupInput) {
    return this.verifier.lookup(auth, body.emails);
  }

  @Post('verify')
  @HttpCode(200)
  @RequirePermissions('contacts:write')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  verify(@Auth() auth: AuthContext, @Body(new ZodPipe(emailVerifySchema)) body: EmailVerifyInput) {
    return this.verifier.queue(auth, body);
  }

  @Post('check')
  @HttpCode(200)
  @RequirePermissions('contacts:write')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  check(@Auth() auth: AuthContext, @Body(new ZodPipe(emailCheckSchema)) body: EmailCheckInput) {
    return this.verifier.checkNow(auth, body.email);
  }
}

/** The email pattern builder on a company's Employees / POCs section (ADR 0110). */
@Controller('companies/:id/email-pattern')
export class EmailPatternController {
  constructor(private readonly patterns: EmailPatternsService) {}

  @Post('preview')
  @HttpCode(200)
  @RequirePermissions('companies:read', 'contacts:read')
  preview(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(emailPatternPreviewSchema)) body: EmailPatternPreviewInput) {
    return this.patterns.preview(auth, id, body);
  }

  @Post('apply')
  @HttpCode(200)
  @RequirePermissions('companies:read', 'contacts:write')
  apply(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(emailPatternApplySchema)) body: EmailPatternApplyInput, @Meta() meta: RequestMeta) {
    return this.patterns.apply(auth, id, body, meta);
  }
}
