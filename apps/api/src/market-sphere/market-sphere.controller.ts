import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  type MsContactsQuery,
  msContactsQuerySchema,
  type MsExportQuery,
  msExportQuerySchema,
  type MsFilter,
  msFilterSchema,
  type MsGroupsQuery,
  msGroupsQuerySchema,
  type MsSegmentInput,
  msSegmentInputSchema,
  type MsSegmentUpdate,
  msSegmentUpdateSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { MarketSphereService } from './market-sphere.service';

const uuid = new ParseUUIDPipe();
const segmentsQuery = z.object({ archived: z.preprocess((v) => v === 'true', z.boolean()).optional() });

/**
 * MarketSphere (ADR 0134): reads follow contacts:read and the caller's record scope; exports need data:export too.
 * Segments are the caller's workspace's, shared like saved views. Campaign sending stays in Campaigns.
 */
@Controller('market-sphere')
export class MarketSphereController {
  constructor(private readonly sphere: MarketSphereService) {}

  @Get('overview')
  @RequirePermissions('contacts:read')
  overview(@Auth() auth: AuthContext) {
    return this.sphere.overview(auth);
  }

  @Get('groups')
  @RequirePermissions('contacts:read')
  groups(@Auth() auth: AuthContext, @Query(new ZodPipe(msGroupsQuerySchema)) q: MsGroupsQuery) {
    const { by, ...f } = q;
    return this.sphere.groups(auth, by, f);
  }

  @Get('contacts')
  @RequirePermissions('contacts:read')
  contacts(@Auth() auth: AuthContext, @Query(new ZodPipe(msContactsQuerySchema)) q: MsContactsQuery) {
    return this.sphere.contacts(auth, q);
  }

  /** Read-only: the eligible people of a filter (or of chosen people), for the hand-off to Campaigns. */
  @Post('audience')
  @RequirePermissions('contacts:read')
  audience(@Auth() auth: AuthContext, @Body(new ZodPipe(msFilterSchema)) f: MsFilter) {
    return this.sphere.audience(auth, f);
  }

  @Get('export')
  @RequirePermissions('contacts:read', 'data:export')
  async export(@Auth() auth: AuthContext, @Query(new ZodPipe(msExportQuerySchema)) q: MsExportQuery, @Meta() meta: RequestMeta, @Res() res: Response) {
    const file = await this.sphere.export(auth, q, meta);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Row-Count', String(file.count));
    res.send(file.body);
  }

  @Get('segments')
  @RequirePermissions('contacts:read')
  segments(@Auth() auth: AuthContext, @Query(new ZodPipe(segmentsQuery)) q: z.infer<typeof segmentsQuery>) {
    return this.sphere.segments(auth, q.archived ?? false);
  }

  @Post('segments')
  @RequirePermissions('contacts:read')
  createSegment(@Auth() auth: AuthContext, @Body(new ZodPipe(msSegmentInputSchema)) body: MsSegmentInput, @Meta() meta: RequestMeta) {
    return this.sphere.createSegment(auth, body, meta);
  }

  @Put('segments/:id')
  @RequirePermissions('contacts:read')
  updateSegment(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(msSegmentUpdateSchema)) body: MsSegmentUpdate, @Meta() meta: RequestMeta) {
    return this.sphere.updateSegment(auth, id, body, meta);
  }

  @Post('segments/:id/duplicate')
  @RequirePermissions('contacts:read')
  duplicateSegment(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.sphere.duplicateSegment(auth, id, meta);
  }
}
