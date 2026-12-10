import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  MASTER_KINDS,
  type MasterImportInput,
  masterImportSchema,
  type MasterListQuery,
  masterListQuerySchema,
  masterReorderSchema,
  type MasterValueInput,
  masterValueInputSchema,
  type MasterValueUpdate,
  masterValueUpdateSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { NoPasswordConfirmation } from '../common/password-confirmation';
import { ZodPipe } from '../common/zod.pipe';
import { MasterDataService } from './master-data.service';
import { MasterExportService } from './master-export.service';

const uuid = new ParseUUIDPipe();
const historyQuery = z.object({ kind: z.enum(MASTER_KINDS).optional(), id: z.string().uuid().optional() });
const exportQuery = z.object({ kind: z.enum(MASTER_KINDS), format: z.enum(['csv', 'xlsx']).default('xlsx') });

/**
 * Master Data lists (ADR 0128). Everyone in the workspace reads them (the pickers); people who create companies or
 * contacts may add values; changes, imports and deletions need crm:configure (checked here and in the service).
 */
@Controller('master-data')
export class MasterDataController {
  constructor(
    private readonly master: MasterDataService,
    private readonly exporter: MasterExportService,
  ) {}

  @Get('values')
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(masterListQuerySchema)) q: MasterListQuery) {
    return this.master.list(auth, q);
  }

  @Get('frequent-countries')
  frequentCountries(@Auth() auth: AuthContext) {
    return this.master.frequentCountries(auth);
  }

  @Post('values')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(masterValueInputSchema)) body: MasterValueInput, @Meta() meta: RequestMeta) {
    return this.master.create(auth, body, meta);
  }

  @Put('values/order')
  @RequirePermissions('crm:configure')
  reorder(@Auth() auth: AuthContext, @Body(new ZodPipe(masterReorderSchema)) body: z.infer<typeof masterReorderSchema>, @Meta() meta: RequestMeta) {
    return this.master.reorder(auth, body.kind, body.ids, meta);
  }

  @Put('values/:id')
  @RequirePermissions('crm:configure')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(masterValueUpdateSchema)) body: MasterValueUpdate, @Meta() meta: RequestMeta) {
    return this.master.update(auth, id, body, meta);
  }

  @Delete('values/:id')
  @NoPasswordConfirmation('Deletes one unused list value; a value records use can only be turned off, and the change is in the list history')
  @HttpCode(204)
  @RequirePermissions('crm:configure')
  remove(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.master.remove(auth, id, meta);
  }

  @Get('history')
  @RequirePermissions('crm:configure')
  history(@Auth() auth: AuthContext, @Query(new ZodPipe(historyQuery)) q: z.infer<typeof historyQuery>) {
    return this.master.history(auth, q.kind ?? null, q.id ?? null);
  }

  @Post('import')
  @HttpCode(200)
  @RequirePermissions('crm:configure')
  import(@Auth() auth: AuthContext, @Body(new ZodPipe(masterImportSchema)) body: MasterImportInput, @Meta() meta: RequestMeta) {
    return this.master.import(auth, body, meta);
  }

  @Get('export')
  async export(@Auth() auth: AuthContext, @Query(new ZodPipe(exportQuery)) q: z.infer<typeof exportQuery>, @Res() res: Response) {
    const file = await this.exporter.list(auth, q.kind, q.format);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.body);
  }
}
