import { Controller, Get, Query } from '@nestjs/common';
import { type UsageHistoryQuery, usageHistoryQuerySchema } from '@dealflow/types';
import { Auth, type AuthContext } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { UsageService } from './usage.service';

/** What the caller's organisation and workspace have used and have left of every counted action (ADR 0140). */
@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get()
  status(@Auth() auth: AuthContext) {
    return this.usage.status({ tenantId: auth.tenantId, workspaceNodeId: auth.workspaceNodeId ?? null });
  }

  /** The organisation's daily usage between two days, per counted action (Billing's usage history). */
  @Get('history')
  history(@Auth() auth: AuthContext, @Query(new ZodPipe(usageHistoryQuerySchema)) q: UsageHistoryQuery) {
    return this.usage.history(auth.tenantId, q);
  }
}
