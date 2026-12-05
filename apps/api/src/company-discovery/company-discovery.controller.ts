import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type DiscoveryDecisionInput,
  discoveryDecisionSchema,
  type DiscoveryFeedQuery,
  discoveryFeedQuerySchema,
  type DiscoveryOptionInput,
  discoveryOptionInputSchema,
  type DiscoveryOptionUpdate,
  discoveryOptionUpdateSchema,
  type DiscoveryProfileInput,
  discoveryProfileInputSchema,
  type DiscoverySettingsInput,
  discoverySettingsInputSchema,
  DISCOVERY_SOURCES,
  type DiscoverySource,
} from '@dealflow/types';
import { z } from 'zod';
import { NoPasswordConfirmation } from '../common/password-confirmation/password-confirmation.decorator';
import { Auth, type AuthContext, Meta, type RequestMeta, RequireFeature, RequirePermissions } from '../common/auth-context';
import { NoPasswordConfirmation } from '../common/password-confirmation';
import { ZodPipe } from '../common/zod.pipe';
import { CompanyDiscoveryService } from './company-discovery.service';
import { NoPasswordConfirmation } from '../common/password-confirmation';

const uuid = new ParseUUIDPipe();
const sourceSchema = z.object({ source: z.enum(DISCOVERY_SOURCES) });

/** Company Discovery (ADR 0119): fresh companies from free public sources, by each person's own profiles. */
@Controller('company-discovery')
@RequireFeature('company_discovery')
export class CompanyDiscoveryController {
  constructor(private readonly discovery: CompanyDiscoveryService) {}

  @Get('profiles')
  @RequirePermissions('companies:read')
  profiles(@Auth() auth: AuthContext) {
    return this.discovery.profiles(auth);
  }

  @Post('profiles')
  @RequirePermissions('companies:write')
  createProfile(@Auth() auth: AuthContext, @Body(new ZodPipe(discoveryProfileInputSchema)) body: DiscoveryProfileInput) {
    return this.discovery.createProfile(auth, body);
  }

  @Put('profiles/:id')
  @RequirePermissions('companies:write')
  updateProfile(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(discoveryProfileInputSchema)) body: DiscoveryProfileInput) {
    return this.discovery.updateProfile(auth, id, body);
  }

  @Delete('profiles/:id')
  @NoPasswordConfirmation('Removes your own private search profile; the companies it found are kept')
  @NoPasswordConfirmation('Removes your own saved search; the companies it found stay')
  @HttpCode(204)
  @RequirePermissions('companies:write')
  deleteProfile(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.discovery.deleteProfile(auth, id);
  }

  @Get('profiles/:id/feed')
  @RequirePermissions('companies:read')
  feed(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.discovery.feed(auth, id);
  }

  @Get('profiles/:id/companies')
  @RequirePermissions('companies:read')
  history(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(discoveryFeedQuerySchema)) q: DiscoveryFeedQuery) {
    return this.discovery.history(auth, id, q);
  }

  @Post('profiles/:id/search')
  @HttpCode(200)
  @RequirePermissions('companies:write')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  search(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.discovery.search(auth, id);
  }

  @Post('profiles/:id/convert')
  @HttpCode(200)
  @RequirePermissions('companies:write')
  convert(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(discoveryDecisionSchema)) body: DiscoveryDecisionInput, @Meta() meta: RequestMeta) {
    return this.discovery.convert(auth, id, body.ids, meta);
  }

  @Post('profiles/:id/dismiss')
  @HttpCode(200)
  @RequirePermissions('companies:write')
  dismiss(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(discoveryDecisionSchema)) body: DiscoveryDecisionInput) {
    return this.discovery.dismiss(auth, id, body.ids);
  }

  @Post('profiles/:id/restore')
  @HttpCode(200)
  @RequirePermissions('companies:write')
  restore(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(discoveryDecisionSchema)) body: DiscoveryDecisionInput) {
    return this.discovery.restore(auth, id, body.ids);
  }

  @Get('options')
  @RequirePermissions('companies:read')
  options(@Auth() auth: AuthContext) {
    return this.discovery.options(auth);
  }

  @Post('options')
  @RequirePermissions('companies:write')
  addOption(@Auth() auth: AuthContext, @Body(new ZodPipe(discoveryOptionInputSchema)) body: DiscoveryOptionInput) {
    return this.discovery.addOption(auth, body);
  }

  @Put('options/:id')
  @RequirePermissions('companies:write')
  updateOption(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(discoveryOptionUpdateSchema)) body: DiscoveryOptionUpdate) {
    return this.discovery.updateOption(auth, id, body);
  }

  @Delete('options/:id')
  @NoPasswordConfirmation('Removes or restores one of your own filter options')
  @NoPasswordConfirmation('Removes a value you typed from your own pick list; you can type it again')
  @RequirePermissions('companies:write')
  deleteOption(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.discovery.deleteOption(auth, id);
  }

  @Get('settings')
  @RequirePermissions('companies:read')
  settings(@Auth() auth: AuthContext) {
    return this.discovery.settings(auth);
  }

  @Put('settings')
  @RequirePermissions('companies:read')
  updateSettings(@Auth() auth: AuthContext, @Body(new ZodPipe(discoverySettingsInputSchema)) body: DiscoverySettingsInput, @Meta() meta: RequestMeta) {
    return this.discovery.updateSettings(auth, body, meta);
  }

  @Post('settings/test')
  @HttpCode(200)
  @RequirePermissions('companies:read')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  test(@Auth() auth: AuthContext, @Body(new ZodPipe(sourceSchema)) body: { source: DiscoverySource }) {
    return this.discovery.testSource(auth, body.source);
  }
}
