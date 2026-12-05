import { Controller, Get, Query } from '@nestjs/common';
import { type MobileInsightsQuery, mobileInsightsQuerySchema } from '@dealflow/types';
import { Auth, type AuthContext, MobileAccess } from '../../common/auth-context';
import { ZodPipe } from '../../common/zod.pipe';
import { MobileInsightsService } from './mobile-insights.service';

/** The phone's role dashboards (ADR 0123): organisation, team or personal figures for a period. */
@MobileAccess()
@Controller('mobile')
export class MobileInsightsController {
  constructor(private readonly insights: MobileInsightsService) {}

  @Get('insights')
  get(@Auth() auth: AuthContext, @Query(new ZodPipe(mobileInsightsQuerySchema)) q: MobileInsightsQuery) {
    return this.insights.insights(auth, q);
  }
}
