import { Controller, Get, Header, Param, Query, Res } from '@nestjs/common';
import { z } from 'zod';
import type { Response } from 'express';
import { type AuditLogFilters, type AuditLogPage, type AuditLogQuery, auditLogQuerySchema, cursorPageQuerySchema } from '@dealflow/types';
import { Auth, type AuthContext, RequirePermissions } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { AuditViewService } from './audit-view.service';

export type { AuditLogRow } from '@dealflow/types';

/**
 * The organisation's audit log (ADR 0071, part 7): the Super Workspace reads all of it; a Manager Workspace reads its
 * own team's entries when the Super Workspace allows it; Executive Workspaces are refused.
 */
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly view: AuditViewService) {}

  @Get()
  @RequirePermissions('audit:read')
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(auditLogQuerySchema)) q: AuditLogQuery): Promise<AuditLogPage> {
    return this.view.list(auth, q);
  }

  /** The time log as a CSV file, with the same filters and reach as the list. */
  @Get('export')
  @RequirePermissions('audit:read')
  @Header('Cache-Control', 'no-store')
  async export(@Auth() auth: AuthContext, @Query(new ZodPipe(auditLogQuerySchema)) q: AuditLogQuery, @Res() res: Response): Promise<void> {
    const out = await this.view.exportCsv(auth, q);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sampforce-time-log-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('X-Export-Rows', String(out.rows));
    res.setHeader('X-Export-Capped', String(out.capped));
    // A byte-order mark so spreadsheet apps read the file as UTF-8.
    res.send(`${String.fromCharCode(0xfeff)}${out.csv}`);
  }

  /** One record's history, for anyone who may read the record (ADR 0126). */
  @Get('record/:type/:id')
  record(
    @Auth() auth: AuthContext,
    @Param('type', new ZodPipe(z.string().regex(/^[a-z_]{2,40}$/))) type: string,
    @Param('id', new ZodPipe(z.string().min(1).max(120))) id: string,
    @Query(new ZodPipe(cursorPageQuerySchema)) q: z.infer<typeof cursorPageQuerySchema>,
  ): Promise<AuditLogPage> {
    return this.view.recordHistory(auth, type, id, q);
  }

  @Get('filters')
  @RequirePermissions('audit:read')
  filters(@Auth() auth: AuthContext): Promise<AuditLogFilters> {
    return this.view.filters(auth);
  }
}
