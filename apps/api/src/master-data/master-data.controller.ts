import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  GUARDED_KINDS,
  type GeoBrowseQuery,
  geoBrowseQuerySchema,
  isGuardedKind,
  masterDecideSchema,
  masterMergeSchema,
  type MasterPendingQuery,
  masterPendingQuerySchema,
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
import { MasterApprovalsService } from './master-approvals.service';
import { MasterDataService } from './master-data.service';
import { MasterExportService } from './master-export.service';
import { MasterGeoService } from './master-geo.service';

const uuid = new ParseUUIDPipe();
const historyQuery = z.object({ kind: z.enum(MASTER_KINDS).optional(), id: z.string().uuid().optional() });
const exportQuery = z.object({ kind: z.enum(MASTER_KINDS), format: z.enum(['csv', 'xlsx']).default('xlsx') });
const guardedQuery = z.object({ kind: z.enum(GUARDED_KINDS) });
const resolveBody = z.object({ kind: z.enum(GUARDED_KINDS), values: z.array(z.string().trim().min(1).max(400)).min(1).max(500) });
const requestBody = z.object({ kind: z.enum(GUARDED_KINDS), name: z.string().trim().min(1).max(160), context: z.array(z.string().trim().max(160)).max(10).default([]) });

/**
 * Master Data lists (ADR 0128). Everyone in the workspace reads them (the pickers); people who create companies or
 * contacts may add values; changes, imports and deletions need crm:configure (checked here and in the service).
 */
@Controller('master-data')
export class MasterDataController {
  constructor(
    private readonly master: MasterDataService,
    private readonly exporter: MasterExportService,
    private readonly approvals: MasterApprovalsService,
    private readonly geo: MasterGeoService,
  ) {}

  @Get('values')
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(masterListQuerySchema)) q: MasterListQuery) {
    return this.master.list(auth, q);
  }

  @Get('frequent-countries')
  frequentCountries(@Auth() auth: AuthContext) {
    return this.master.frequentCountries(auth);
  }

  /**
   * Adds a value. A new industry, department or designation from someone who is not an administrator is not added:
   * it goes to the approval queue (202, { pending }), and an administrator decides (ADR 0151).
   */
  @Post('values')
  async create(@Auth() auth: AuthContext, @Body(new ZodPipe(masterValueInputSchema)) body: MasterValueInput, @Meta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    if (isGuardedKind(body.kind) && !this.master.addsDirectly(auth, body.kind) && this.master.canAdd(auth, body.kind)) {
      res.status(202);
      return { pending: await this.approvals.request(auth, body.kind, body.name, body.parentNames ?? []) };
    }
    return this.master.create(auth, body, meta);
  }

  // ───────────── Approvals (ADR 0151) ─────────────

  @Get('pending')
  pending(@Auth() auth: AuthContext, @Query(new ZodPipe(masterPendingQuerySchema)) q: MasterPendingQuery) {
    return this.approvals.pending(auth, q);
  }

  @Get('pending/count')
  pendingCount(@Auth() auth: AuthContext) {
    return this.approvals.count(auth);
  }

  /** Checks companies and contacts again for values the lists do not have. */
  @Post('pending/scan')
  @HttpCode(200)
  @RequirePermissions('crm:configure')
  scan(@Auth() auth: AuthContext, @Query(new ZodPipe(masterPendingQuerySchema)) q: MasterPendingQuery) {
    return this.approvals.pending(auth, q, true);
  }

  @Post('pending/decide')
  @HttpCode(200)
  @RequirePermissions('crm:configure')
  decide(@Auth() auth: AuthContext, @Body(new ZodPipe(masterDecideSchema)) body: z.infer<typeof masterDecideSchema>, @Meta() meta: RequestMeta) {
    return this.approvals.decide(auth, body.decisions, meta);
  }

  @Post('pending/request')
  @HttpCode(202)
  request(@Auth() auth: AuthContext, @Body(new ZodPipe(requestBody)) body: z.infer<typeof requestBody>) {
    return this.approvals.request(auth, body.kind, body.name, body.context);
  }

  /** Matches values against a list by rules: what each one is, or the closest listed values. */
  @Post('resolve')
  @HttpCode(200)
  resolve(@Auth() auth: AuthContext, @Body(new ZodPipe(resolveBody)) body: z.infer<typeof resolveBody>) {
    return this.approvals.resolve(auth, body.kind, body.values);
  }

  @Get('duplicates')
  @RequirePermissions('crm:configure')
  duplicates(@Auth() auth: AuthContext, @Query(new ZodPipe(guardedQuery)) q: z.infer<typeof guardedQuery>) {
    return this.approvals.duplicates(auth, q.kind);
  }

  @Post('values/:id/merge')
  @HttpCode(200)
  @RequirePermissions('crm:configure')
  merge(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(masterMergeSchema)) body: z.infer<typeof masterMergeSchema>, @Meta() meta: RequestMeta) {
    return this.approvals.merge(auth, id, body.targetId, meta);
  }

  // ───────────── Geography (ADR 0151) ─────────────

  @Get('geo/countries')
  geoCountries(@Auth() auth: AuthContext, @Query(new ZodPipe(geoBrowseQuerySchema)) q: GeoBrowseQuery) {
    return this.geo.countries(auth, q);
  }

  @Get('geo/states')
  geoStates(@Auth() auth: AuthContext, @Query(new ZodPipe(geoBrowseQuerySchema)) q: GeoBrowseQuery) {
    return this.geo.states(auth, q);
  }

  @Get('geo/cities')
  geoCities(@Auth() auth: AuthContext, @Query(new ZodPipe(geoBrowseQuerySchema)) q: GeoBrowseQuery) {
    return this.geo.cities(auth, q);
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
