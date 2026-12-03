import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Put, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  type EmailInsightsCompaniesQuery,
  emailInsightsCompaniesQuerySchema,
  type EmailInsightsFilter,
  emailInsightsFilterSchema,
  type EmailInsightsListQuery,
  emailInsightsListQuerySchema,
  type EmailInsightsOverviewQuery,
  emailInsightsOverviewQuerySchema,
  type EmailTrackingSettingsInput,
  emailTrackingSettingsSchema,
} from '@dealflow/types';
import { z } from 'zod';
import { Auth, type AuthContext, Meta, Public, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { EmailInsightsService } from './email-insights.service';
import { EmailTracker } from './email-tracker.service';
import { hitOf } from './hit';

const uuid = new ParseUUIDPipe();
const personQuery = z.object({ address: z.string().trim().toLowerCase().email().max(254) });

/** Email Insights reports (ADR 0115). Everyone sees their own emails; marketing:manage sees the whole workspace. */
@Controller('email-insights')
export class EmailInsightsController {
  constructor(private readonly insights: EmailInsightsService) {}

  @Get('overview')
  @RequirePermissions('contacts:read')
  overview(@Auth() auth: AuthContext, @Query(new ZodPipe(emailInsightsOverviewQuerySchema)) q: EmailInsightsOverviewQuery) {
    return this.insights.overview(auth, q);
  }

  @Get('companies')
  @RequirePermissions('contacts:read')
  companies(@Auth() auth: AuthContext, @Query(new ZodPipe(emailInsightsCompaniesQuerySchema)) q: EmailInsightsCompaniesQuery) {
    return this.insights.companies(auth, q);
  }

  @Get('companies/:key')
  @RequirePermissions('contacts:read')
  company(@Auth() auth: AuthContext, @Param('key') key: string, @Query(new ZodPipe(emailInsightsOverviewQuerySchema)) q: EmailInsightsOverviewQuery) {
    return this.insights.company(auth, decodeURIComponent(key).slice(0, 300), q);
  }

  @Get('campaigns')
  @RequirePermissions('contacts:read')
  campaigns(@Auth() auth: AuthContext, @Query(new ZodPipe(emailInsightsFilterSchema)) q: EmailInsightsFilter) {
    return this.insights.campaigns(auth, q);
  }

  @Get('emails')
  @RequirePermissions('contacts:read')
  emails(@Auth() auth: AuthContext, @Query(new ZodPipe(emailInsightsListQuerySchema)) q: EmailInsightsListQuery) {
    return this.insights.emails(auth, q);
  }

  @Get('emails/:id')
  @RequirePermissions('contacts:read')
  email(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.insights.email(auth, id);
  }

  @Get('person')
  @RequirePermissions('contacts:read')
  person(@Auth() auth: AuthContext, @Query(new ZodPipe(personQuery)) q: z.infer<typeof personQuery>) {
    return this.insights.person(auth, q.address);
  }

  @Get('senders')
  @RequirePermissions('contacts:read')
  senders(@Auth() auth: AuthContext) {
    return this.insights.senders(auth);
  }

  @Get('settings')
  @RequirePermissions('contacts:read')
  settings(@Auth() auth: AuthContext) {
    return this.insights.settings(auth);
  }

  @Put('settings')
  @RequirePermissions('marketing:manage')
  saveSettings(@Auth() auth: AuthContext, @Body(new ZodPipe(emailTrackingSettingsSchema)) body: EmailTrackingSettingsInput, @Meta() meta: RequestMeta) {
    return this.insights.saveSettings(auth, body, meta);
  }
}

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/**
 * The open image and tracked links of one-off, automation and Mail emails (ADR 0115). Signed tokens, no session;
 * nothing about the reader's network or device is stored, only whether the request looked like a person.
 */
@Controller('t/m')
export class EmailInsightsTrackingController {
  constructor(private readonly tracker: EmailTracker) {}

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('o/:token')
  @Header('cache-control', 'no-store, private')
  async open(@Param('token') raw: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    await this.tracker.hit(raw.replace(/\.gif$/, ''), 'open', hitOf(req));
    res.type('image/gif').send(GIF);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('c/:token')
  @Header('cache-control', 'no-store, private')
  async click(@Param('token') raw: string, @Query('u') url: string | undefined, @Query('s') sig: string | undefined, @Req() req: Request, @Res() res: Response): Promise<void> {
    const valid = !!url && !!sig && /^https?:\/\//i.test(url) && !!this.tracker.signer.verify(raw) && this.tracker.signer.verifyUrl(raw, url, sig);
    if (!valid) {
      res.status(400).type('text/plain').send('This link is not valid.');
      return;
    }
    await this.tracker.hit(raw, 'click', hitOf(req), url);
    res.redirect(302, url);
  }
}
