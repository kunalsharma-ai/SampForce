import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  type AssignPlaylistInput,
  assignPlaylistSchema,
  type BulkDeleteModulesInput,
  bulkDeleteModulesSchema,
  type LearningFeedbackInput,
  learningFeedbackSchema,
  NOTE_EXPORT_FORMATS,
  type PlaylistInput,
  playlistInputSchema,
  type PlaylistUpdate,
  playlistUpdateSchema,
} from '@dealflow/types';
import { z } from 'zod';
import { Auth, type AuthContext, Meta, OwnHierarchyRules, type RequestMeta, RequireFeature } from '../common/auth-context';
import { ConfirmPassword, NoPasswordConfirmation } from '../common/password-confirmation/password-confirmation.decorator';
import { ZodPipe } from '../common/zod.pipe';
import { contentDisposition } from '../portal/portal-documents';
import { LearningLibraryService } from './library.service';
import { LearningModulesService } from './modules.service';

const uuid = new ParseUUIDPipe();
const notesQuery = z.object({ userId: z.string().uuid().optional() }).strict();
const exportQuery = z.object({ format: z.enum(NOTE_EXPORT_FORMATS), userId: z.string().uuid().optional() }).strict();

/** The course library, playlists, progress, feedback, notes downloads and the dashboard card (ADR 0109). */
@Controller('learning')
@RequireFeature('learning')
@OwnHierarchyRules()
export class LearningLibraryController {
  constructor(
    private readonly library: LearningLibraryService,
    private readonly modules: LearningModulesService,
  ) {}

  @Get('library')
  courses(@Auth() auth: AuthContext) {
    return this.library.library(auth);
  }

  @Get('dashboard')
  dashboard(@Auth() auth: AuthContext) {
    return this.library.dashboard(auth);
  }

  @ConfirmPassword()
  @Post('modules/bulk-delete')
  @HttpCode(200)
  removeMany(@Auth() auth: AuthContext, @Body(new ZodPipe(bulkDeleteModulesSchema)) body: BulkDeleteModulesInput, @Meta() meta: RequestMeta) {
    return this.modules.removeMany(auth, body.ids, meta);
  }

  @Get('modules/:id/progress')
  progress(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.library.progress(auth, id);
  }

  @Put('modules/:id/feedback')
  feedback(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(learningFeedbackSchema)) body: LearningFeedbackInput, @Meta() meta: RequestMeta) {
    return this.library.saveFeedback(auth, id, body, meta);
  }

  @Get('modules/:id/notes')
  notes(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(notesQuery)) q: z.infer<typeof notesQuery>) {
    return this.library.notes(auth, id, q.userId);
  }

  @Get('modules/:id/notes/export')
  async exportNotes(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(exportQuery)) q: z.infer<typeof exportQuery>, @Res() res: Response): Promise<void> {
    const file = await this.library.exportNotes(auth, id, q.format, q.userId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition(file.filename));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.body);
  }

  // ───────────── Playlists ─────────────

  @Post('playlists')
  createPlaylist(@Auth() auth: AuthContext, @Body(new ZodPipe(playlistInputSchema)) body: PlaylistInput, @Meta() meta: RequestMeta) {
    return this.library.createPlaylist(auth, body, meta);
  }

  @Patch('playlists/:id')
  updatePlaylist(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(playlistUpdateSchema)) body: PlaylistUpdate, @Meta() meta: RequestMeta) {
    return this.library.updatePlaylist(auth, id, body, meta);
  }

  @NoPasswordConfirmation('A playlist only groups courses: the courses, and everyone’s progress on them, are kept')
  @Delete('playlists/:id')
  @HttpCode(204)
  removePlaylist(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.library.removePlaylist(auth, id, meta);
  }

  @Post('playlists/:id/assign')
  @HttpCode(200)
  assignPlaylist(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(assignPlaylistSchema)) body: AssignPlaylistInput, @Meta() meta: RequestMeta) {
    return this.library.assignPlaylist(auth, id, body, meta);
  }
}
