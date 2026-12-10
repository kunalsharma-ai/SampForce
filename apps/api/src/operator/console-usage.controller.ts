import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { type PutUsageLimitsOverride, putUsageLimitsOverrideSchema } from '@dealflow/types';
import { Public } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { ConsoleUsageService } from './console-usage.service';
import { Operator, type OperatorContext, OperatorGuard, OperatorPermission } from './operator-auth';

const uuid = new ParseUUIDPipe();
const ip = (req: Request) => req.ip ?? null;

/**
 * Usage limits per client and per workspace (ADR 0140). Reading needs clients.view; changing needs features.manage.
 * `@Public()` only skips the workspace guard; OperatorGuard protects every route.
 */
@Controller('operator/usage-limits')
@Public()
@UseGuards(OperatorGuard)
export class ConsoleUsageController {
  constructor(private readonly usage: ConsoleUsageService) {}

  @Get('clients/:id')
  @OperatorPermission('clients.view')
  client(@Param('id', uuid) id: string) {
    return this.usage.client(id);
  }

  @Put('clients/:id')
  @OperatorPermission('features.manage')
  setClient(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Body(new ZodPipe(putUsageLimitsOverrideSchema)) body: PutUsageLimitsOverride, @Req() req: Request) {
    return this.usage.setClient(op, id, body, ip(req));
  }

  @Put('clients/:id/workspaces/:nodeId')
  @OperatorPermission('features.manage')
  setWorkspace(@Operator() op: OperatorContext, @Param('id', uuid) id: string, @Param('nodeId', uuid) nodeId: string, @Body(new ZodPipe(putUsageLimitsOverrideSchema)) body: PutUsageLimitsOverride, @Req() req: Request) {
    return this.usage.setWorkspace(op, id, nodeId, body, ip(req));
  }
}
