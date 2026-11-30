import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  clientIntegrationAccessSchema,
  type ConsoleIntegrationTypeInput,
  consoleIntegrationTypeSchema,
  type ConsolePreparedConnectionInput,
  consolePreparedConnectionSchema,
  platformIntegrationSettingsSchema,
  z,
} from '@dealflow/types';
import { Public } from '../common/auth-context';
import { NoPasswordConfirmation } from '../common/password-confirmation/password-confirmation.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { ConsoleIntegrationsService } from './console-integrations.service';
import { Operator, type OperatorContext, OperatorGuard, OperatorPermission } from './operator-auth';

const ip = (req: Request) => req.ip ?? null;
const keyPipe = new ZodPipe(z.string().regex(/^[a-z][a-z0-9_]{1,60}$/));

/**
 * API & Integrations in the Console (ADR 0104): the catalogue and each client's access. Seeing needs clients.view,
 * changing integrations.manage. There is deliberately no route that adds keys, tests or switches on a client's
 * connection: the client's Super Workspace does that.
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

  @Put('integrations/:key/settings')
  @OperatorPermission('integrations.manage')
  settings(@Operator() op: OperatorContext, @Param('key', keyPipe) key: string, @Body(new ZodPipe(platformIntegrationSettingsSchema)) body: z.infer<typeof platformIntegrationSettingsSchema>, @Req() req: Request) {
    return this.svc.saveSettings(op, key, body, ip(req));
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

  @Post('clients/:id/integrations/prepared')
  @OperatorPermission('integrations.manage')
  prepare(@Operator() op: OperatorContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(consolePreparedConnectionSchema)) body: ConsolePreparedConnectionInput, @Req() req: Request) {
    return this.svc.prepare(op, id, body, ip(req));
  }

  @Put('clients/:id/integrations/prepared/:connection')
  @OperatorPermission('integrations.manage')
  updatePrepared(@Operator() op: OperatorContext, @Param('id', new ParseUUIDPipe()) id: string, @Param('connection', new ParseUUIDPipe()) connection: string, @Body(new ZodPipe(consolePreparedConnectionSchema)) body: ConsolePreparedConnectionInput, @Req() req: Request) {
    return this.svc.prepare(op, id, body, ip(req), connection);
  }

  @Delete('clients/:id/integrations/prepared/:connection')
  @HttpCode(204)
  @NoPasswordConfirmation('Withdraws a connection SampForce prepared and the client never switched on; it holds no keys or data.')
  @OperatorPermission('integrations.manage')
  withdraw(@Operator() op: OperatorContext, @Param('id', new ParseUUIDPipe()) id: string, @Param('connection', new ParseUUIDPipe()) connection: string, @Req() req: Request) {
    return this.svc.withdraw(op, id, connection, ip(req));
  }
}
