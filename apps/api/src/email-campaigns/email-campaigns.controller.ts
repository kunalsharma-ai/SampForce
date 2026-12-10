import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  type EmailCampaignAudienceQuery,
  emailCampaignAudienceQuerySchema,
  type EmailCampaignDefaults,
  emailCampaignDefaultsSchema,
  type EmailCampaignEmailsQuery,
  emailCampaignEmailsQuerySchema,
  type EmailCampaignInput,
  emailCampaignInputSchema,
  emailCampaignOverviewQuerySchema,
  emailCampaignPlanSchema,
  emailCampaignRescheduleSchema,
  emailCampaignTestSchema,
} from '@dealflow/types';
import { z } from 'zod';
import { Auth, type AuthContext, Meta, type RequestMeta, RequireFeature, RequirePermissions } from '../common/auth-context';
import { ConfirmPassword } from '../common/password-confirmation/password-confirmation.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { EmailCampaignsService } from './email-campaigns.service';

const uuid = new ParseUUIDPipe();
const previewSchema = z.object({
  plan: emailCampaignPlanSchema,
  count: z.number().int().min(0).max(20_000),
  /** The sender's provider key (PROVIDER_LIMITS), for its daily and hourly limits. */
  provider: z.string().max(40).nullable().optional(),
});
const batchAction = z.object({ action: z.enum(['pause', 'resume', 'cancel']) });
const exportQuery = emailCampaignEmailsQuerySchema.extend({ format: z.enum(['csv', 'xlsx']).default('xlsx') });

/**
 * Email campaigns (ADR 0132): audience, batch plan, launch and control, lists, reports and Campaign Settings.
 * Reading needs marketing:read; building and sending needs sequences:write (the same people who run sequences).
 */
@Controller('email-campaigns')
@RequireFeature('campaigns')
export class EmailCampaignsController {
  constructor(private readonly campaigns: EmailCampaignsService) {}

  @Get('overview')
  @RequirePermissions('marketing:read')
  overview(@Auth() auth: AuthContext, @Query(new ZodPipe(emailCampaignOverviewQuerySchema)) q: z.infer<typeof emailCampaignOverviewQuerySchema>) {
    return this.campaigns.overview(auth, q);
  }

  @Get()
  @RequirePermissions('marketing:read')
  list(@Auth() auth: AuthContext) {
    return this.campaigns.list(auth);
  }

  @Get('senders')
  @RequirePermissions('marketing:read')
  senders(@Auth() auth: AuthContext) {
    return this.campaigns.senders(auth);
  }

  @Get('settings')
  @RequirePermissions('marketing:read')
  settings(@Auth() auth: AuthContext) {
    return this.campaigns.settings(auth);
  }

  @Put('settings')
  @RequirePermissions('marketing:manage')
  saveSettings(@Auth() auth: AuthContext, @Body(new ZodPipe(emailCampaignDefaultsSchema)) body: EmailCampaignDefaults, @Meta() meta: RequestMeta) {
    return this.campaigns.saveSettings(auth, body, meta);
  }

  @Post('audience')
  @HttpCode(200)
  @RequirePermissions('marketing:read', 'contacts:read')
  audience(@Auth() auth: AuthContext, @Body(new ZodPipe(emailCampaignAudienceQuerySchema)) body: EmailCampaignAudienceQuery) {
    return this.campaigns.audience(auth, body);
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermissions('marketing:read')
  preview(@Auth() auth: AuthContext, @Body(new ZodPipe(previewSchema)) body: z.infer<typeof previewSchema>) {
    return this.campaigns.preview(auth, body.plan, body.count, body.provider ?? null);
  }

  @Get('emails')
  @RequirePermissions('marketing:read')
  emails(@Auth() auth: AuthContext, @Query(new ZodPipe(emailCampaignEmailsQuerySchema)) q: EmailCampaignEmailsQuery) {
    return this.campaigns.emails(auth, q);
  }

  @Get('emails/export')
  @RequirePermissions('marketing:read', 'data:export')
  async export(@Auth() auth: AuthContext, @Query(new ZodPipe(exportQuery)) q: z.infer<typeof exportQuery>, @Res() res: Response) {
    const { format, ...rest } = q;
    const file = await this.campaigns.export(auth, rest, format);
    res.setHeader('content-type', file.type);
    res.setHeader('content-disposition', `attachment; filename="${file.filename}"`);
    res.end(file.body);
  }

  @Get('emails/:id/timeline')
  @RequirePermissions('marketing:read')
  timeline(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.campaigns.timeline(auth, id);
  }

  @Post('emails/:id/retry')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  retry(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.retryEmail(auth, id, meta);
  }

  @Post()
  @RequirePermissions('sequences:write', 'contacts:read')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(emailCampaignInputSchema)) body: EmailCampaignInput, @Meta() meta: RequestMeta) {
    return this.campaigns.create(auth, body, meta);
  }

  @Get(':id')
  @RequirePermissions('marketing:read')
  detail(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.campaigns.detail(auth, id);
  }

  @Put(':id')
  @RequirePermissions('sequences:write', 'contacts:read')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(emailCampaignInputSchema)) body: EmailCampaignInput, @Meta() meta: RequestMeta) {
    return this.campaigns.update(auth, id, body, meta);
  }

  @Delete(':id')
  @ConfirmPassword()
  @HttpCode(204)
  @RequirePermissions('sequences:write')
  remove(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.remove(auth, id, meta);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  test(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(emailCampaignTestSchema)) body: z.infer<typeof emailCampaignTestSchema>) {
    return this.campaigns.testSend(auth, id, body.to);
  }

  @Post(':id/launch')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  launch(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.launch(auth, id, meta);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  pause(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.pause(auth, id, meta);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  resume(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.resume(auth, id, meta);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  cancel(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.cancel(auth, id, meta);
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  reschedule(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(emailCampaignRescheduleSchema)) body: z.infer<typeof emailCampaignRescheduleSchema>, @Meta() meta: RequestMeta) {
    return this.campaigns.reschedule(auth, id, body.plan, meta);
  }

  @Post(':id/batches/:batchNo')
  @HttpCode(200)
  @RequirePermissions('sequences:write')
  batch(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('batchNo', ParseIntPipe) batchNo: number, @Body(new ZodPipe(batchAction)) body: z.infer<typeof batchAction>, @Meta() meta: RequestMeta) {
    return this.campaigns.batchAction(auth, id, batchNo, body.action, meta);
  }
}
