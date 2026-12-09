import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  clientIntegrationAccessSchema,
  type ConsoleIntegrationTypeInput,
  consoleIntegrationTypeSchema,
  integrationLimitsSchema,
  integrationPermissionSchema,
  integrationPlanToggleSchema,
  z,
} from '@dealflow/types';
import { Public } from '../common/auth-context';
import { NoPasswordConfirmation } from '../common/password-confirmation/password-confirmation.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { ConsoleIntegrationsService } from './console-integrations.service';
import { Operator, type OperatorContext, OperatorGuard, OperatorPermission } from './operator-auth';

const ip = (req: Request) => req.ip ?? null;
const keyPipe = new ZodPipe(z.string().regex(/^[a-z][a-z0-9_]{1,60}$/));

const planPipe = new ZodPipe(z.string().min(1).max(60));
const activityQuery = z.object({ client: z.string().uuid().optional() });

/**
 * API & Integrations in the Console (ADR 0104, simplified by ADR 0105): the catalogue, the permission per plan, limits,
 * company overrides, and a read-only view of every client's connections and their audit log. Seeing needs
 * clients.view, changing integrations.manage. There is deliberately no route that adds keys, tests, prepares or
 * switches on a client's connection: the client's Super Workspace does that.
 */
@Controller('operator')
@Public()
@UseGuards(OperatorGuard)
export class ConsoleIntegrationsController {
  constructor(private readonly svc: ConsoleIntegrationsService) {}

  @Get('integrations')
  @OperatorPermission('clients.view')
  catalogue() {
    return this.svc.catalogue();
  }

  /** Every client's connections: metadata and state only. */
  @Get('integrations/connections')
  @OperatorPermission('clients.view')
  connections() {
    return this.svc.connections();
  }

  /** The integration audit log, optionally for one client. */
  @Get('integrations/activity')
  @OperatorPermission('clients.view')
  activity(@Query(new ZodPipe(activityQuery)) q: z.infer<typeof activityQuery>) {
    return this.svc.activity(q.client ?? null);
  }

  @Put('integrations/:key/permission')
  @OperatorPermission('integrations.manage')
  permission(@Operator() op: OperatorContext, @Param('key', keyPipe) key: string, @Body(new ZodPipe(integrationPermissionSchema)) body: z.infer<typeof integrationPermissionSchema>, @Req() req: Request) {
    return this.svc.savePermission(op, key, body, ip(req));
  }

  @Put('integrations/:key/plans/:plan')
  @OperatorPermission('integrations.manage')
  plan(@Operator() op: OperatorContext, @Param('key', keyPipe) key: string, @Param('plan', planPipe) plan: string, @Body(new ZodPipe(integrationPlanToggleSchema)) body: z.infer<typeof integrationPlanToggleSchema>, @Req() req: Request) {
    return this.svc.togglePlan(op, key, plan, body.included, ip(req));
  }

  @Put('integrations/:key/limits')
  @OperatorPermission('integrations.manage')
  limits(@Operator() op: OperatorContext, @Param('key', keyPipe) key: string, @Body(new ZodPipe(integrationLimitsSchema)) body: z.infer<typeof integrationLimitsSchema>, @Req() req: Request) {
    return this.svc.saveLimits(op, key, body, ip(req));
  }

  @Post('integrations/types')
  @OperatorPermission('integrations.manage')
  createType(@Operator() op: OperatorContext, @Body(new ZodPipe(consoleIntegrationTypeSchema)) body: ConsoleIntegrationTypeInput, @Req() req: Request) {
    return this.svc.createType(op, body, ip(req));
  }

  @Put('integrations/types/:key')
  @OperatorPermission('integrations.manage')
  updateType(@Operator() op: OperatorContext, @Param('key', keyPipe) key: string, @Body(new ZodPipe(consoleIntegrationTypeSchema)) body: ConsoleIntegrationTypeInput, @Req() req: Request) {
    return this.svc.updateType(op, key, body, ip(req));
  }

  @Delete('integrations/types/:key')
  @HttpCode(204)
  @NoPasswordConfirmation('Only a Console-made connection type that no client uses can be deleted; nothing of a client is removed.')
  @OperatorPermission('integrations.manage')
  deleteType(@Operator() op: OperatorContext, @Param('key', keyPipe) key: string, @Req() req: Request) {
    return this.svc.deleteType(op, key, ip(req));
  }

  /** Every client and whether it has this integration, to give it to chosen companies (ADR 0142). */
  @Get('integrations/:key/clients')
  @OperatorPermission('clients.view')
  integrationClients(@Param('key', keyPipe) key: string) {
    return this.svc.integrationClients(key);
  }

  @Get('clients/:id/integrations')
  @OperatorPermission('clients.view')
  client(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.svc.clientIntegrations(id);
  }

  @Put('clients/:id/integrations/:key')
  @OperatorPermission('integrations.manage')
  access(@Operator() op: OperatorContext, @Param('id', new ParseUUIDPipe()) id: string, @Param('key', keyPipe) key: string, @Body(new ZodPipe(clientIntegrationAccessSchema)) body: z.infer<typeof clientIntegrationAccessSchema>, @Req() req: Request) {
    return this.svc.saveClientAccess(op, id, key, body, ip(req));
  }
}
