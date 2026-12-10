import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  CLIENT_MEETING_STATUSES,
  CLIENT_MESSAGE_FILE_MAX_BYTES,
  CLIENT_SUBJECT_TYPES,
  clientAccountInputSchema,
  clientAccountUpdateSchema,
  type ClientActivityQuery,
  clientActivityQuerySchema,
  clientCalendarBlockSchema,
  clientCalendarQuerySchema,
  clientChangePasswordSchema,
  clientCommentEditSchema,
  clientCommentQuerySchema,
  clientCommentSchema,
  clientConversationUpdateSchema,
  clientEventSchema,
  clientForgotSchema,
  clientHeartbeatSchema,
  clientLoginSchema,
  clientMeetingRequestSchema,
  type ClientMeetingStatus,
  clientMessageSchema,
  clientPasswordResetSchema,
  clientReactionSchema,
  clientResetSchema,
  type ClientSubjectType,
  clientUsernameSchema,
  clientWorkspaceSettingsSchema,
  teamCommentReplySchema,
  teamCommentStatusSchema,
  teamMeetingUpdateSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, Public, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { ConfirmPassword, NoPasswordConfirmation } from '../common/password-confirmation';
import { ZodPipe } from '../common/zod.pipe';
import { sendDocument, sendLogo } from '../my-organization/my-organization.controller';
import { sendStored } from '../my-organization/org-files';
import { readBody } from '../my-organization/read-body';
import { ClientAccountsService } from './client-accounts.service';
import { type ClientContext, ClientAuthService } from './client-auth.service';
import { ClientEngageService } from './client-engage.service';
import { ClientPortalService } from './client-portal.service';
import { CLIENT_COOKIE, CLIENT_COOKIE_PATH, SESSION_DAYS } from './client-shared';
import { SampConnectCalendar } from './sampconnect-calendar.service';

const uuid = new ParseUUIDPipe();
const authLimit = { default: { limit: Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE ?? 10), ttl: 60_000 } };
const subjectTypeOf = (v: string): ClientSubjectType => {
  if (!(CLIENT_SUBJECT_TYPES as readonly string[]).includes(v)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Unknown subject.' });
  return v as ClientSubjectType;
};
const afterOf = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
const fileNameOf = (v: unknown): string => {
  if (typeof v !== 'string' || !v.trim()) throw new BadRequestException({ code: 'INVALID_NAME', message: 'Give the file a name.' });
  return v.slice(0, 200);
};
const passwordLinkSchema = z.object({ email: z.boolean().optional() }).strict();
const usernameQuerySchema = z.object({ username: clientUsernameSchema }).strict();
const accessRequestSchema = z.object({ note: z.string().trim().max(500).optional() }).strict();
const csv = (res: Response, name: string, body: string) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(`\uFEFF${body}`);
};

/**
 * The team's Client Workspace (ADR 0134). Open to everyone signed in to the organisation; what each person may see
 * and do is decided in the services (managers: every client; everyone else: the clients assigned to them).
 */
@Controller('client-workspace-admin')
export class ClientWorkspaceAdminController {
  constructor(
    private readonly accounts: ClientAccountsService,
    private readonly engage: ClientEngageService,
  ) {}

  @Get('overview')
  @RequirePermissions('tenant:read')
  overview(@Auth() auth: AuthContext) {
    return this.accounts.overview(auth);
  }

  @Get('team')
  @RequirePermissions('tenant:read')
  team(@Auth() auth: AuthContext) {
    return this.accounts.team(auth);
  }

  // ─── Client accounts and credentials ───

  @Get('accounts')
  @RequirePermissions('tenant:read')
  list(@Auth() auth: AuthContext) {
    return this.accounts.list(auth);
  }

  @Get('usernames/check')
  @RequirePermissions('tenant:read')
  usernameCheck(@Query(new ZodPipe(usernameQuerySchema)) q: { username: string }) {
    return this.accounts.usernameCheck(q.username);
  }

  @Post('accounts')
  @RequirePermissions('tenant:read')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(clientAccountInputSchema)) body: z.output<typeof clientAccountInputSchema>, @Meta() meta: RequestMeta) {
    return this.accounts.create(auth, body, meta);
  }

  @Get('accounts/:id')
  @RequirePermissions('tenant:read')
  get(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.accounts.get(auth, id);
  }

  @Patch('accounts/:id')
  @RequirePermissions('tenant:read')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(clientAccountUpdateSchema)) body: z.output<typeof clientAccountUpdateSchema>, @Meta() meta: RequestMeta) {
    return this.accounts.update(auth, id, body, meta);
  }

  @Post('accounts/:id/password')
  @RequirePermissions('tenant:read')
  resetPassword(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(clientPasswordResetSchema)) body: z.output<typeof clientPasswordResetSchema>, @Meta() meta: RequestMeta) {
    return this.accounts.resetPassword(auth, id, body, meta);
  }

  @Post('accounts/:id/password-link')
  @RequirePermissions('tenant:read')
  passwordLink(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(passwordLinkSchema)) body: { email?: boolean }, @Meta() meta: RequestMeta) {
    return this.accounts.passwordLink(auth, id, body.email ?? false, meta);
  }

  @Post('accounts/:id/end-sessions')
  @RequirePermissions('tenant:read')
  endSessions(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.accounts.endSessions(auth, id, meta);
  }

  @ConfirmPassword()
  @Delete('accounts/:id')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  async remove(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta): Promise<void> {
    await this.accounts.remove(auth, id, meta);
  }

  // ─── Activity ───

  @Get('activity')
  @RequirePermissions('tenant:read')
  activity(@Auth() auth: AuthContext, @Query(new ZodPipe(clientActivityQuerySchema)) q: ClientActivityQuery) {
    return this.accounts.activity(auth, q);
  }

  @Get('activity/export')
  @RequirePermissions('tenant:read')
  async exportActivity(@Auth() auth: AuthContext, @Query(new ZodPipe(clientActivityQuerySchema)) q: ClientActivityQuery, @Meta() meta: RequestMeta, @Res() res: Response): Promise<void> {
    const out = await this.accounts.exportActivity(auth, q, meta);
    csv(res, `client-activity-${new Date().toISOString().slice(0, 10)}.csv`, out.csv);
  }

  // ─── Comments and reactions ───

  @Get('comments')
  @RequirePermissions('tenant:read')
  comments(@Auth() auth: AuthContext, @Query(new ZodPipe(clientCommentQuerySchema)) q: z.infer<typeof clientCommentQuerySchema>) {
    return this.engage.comments(auth, q);
  }

  @Get('comments/export')
  @RequirePermissions('tenant:read')
  async exportComments(@Auth() auth: AuthContext, @Query(new ZodPipe(clientCommentQuerySchema)) q: z.infer<typeof clientCommentQuerySchema>, @Res() res: Response): Promise<void> {
    csv(res, `client-comments-${new Date().toISOString().slice(0, 10)}.csv`, await this.engage.exportComments(auth, q));
  }

  @Post('comments/:id/replies')
  @RequirePermissions('tenant:read')
  reply(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(teamCommentReplySchema)) body: z.output<typeof teamCommentReplySchema>) {
    return this.engage.reply(auth, id, body.body, body.resolve);
  }

  @Patch('comments/:id')
  @RequirePermissions('tenant:read')
  setStatus(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(teamCommentStatusSchema)) body: z.output<typeof teamCommentStatusSchema>) {
    return this.engage.setStatus(auth, id, body.status);
  }

  @ConfirmPassword()
  @Delete('comments/:id')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  async removeComment(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta): Promise<void> {
    await this.engage.removeComment(auth, id, meta);
  }

  @Get('reactions')
  @RequirePermissions('tenant:read')
  reactions(@Auth() auth: AuthContext) {
    return this.engage.reactions(auth);
  }

  // ─── Chat ───

  @Get('chats')
  @RequirePermissions('tenant:read')
  conversations(@Auth() auth: AuthContext) {
    return this.engage.conversations(auth);
  }

  @Get('chats/:accountId/messages')
  @RequirePermissions('tenant:read')
  thread(@Auth() auth: AuthContext, @Param('accountId', uuid) accountId: string, @Query('after') after: unknown) {
    return this.engage.thread(auth, accountId, afterOf(after));
  }

  @Post('chats/:accountId/messages')
  @RequirePermissions('tenant:read')
  send(@Auth() auth: AuthContext, @Param('accountId', uuid) accountId: string, @Body(new ZodPipe(clientMessageSchema)) body: z.output<typeof clientMessageSchema>) {
    return this.engage.send(auth, accountId, body, null);
  }

  @Post('chats/:accountId/files')
  @RequirePermissions('tenant:read')
  async sendFile(@Auth() auth: AuthContext, @Param('accountId', uuid) accountId: string, @Query('name') name: unknown, @Query('body') text: unknown, @Req() req: Request) {
    const data = await readBody(req, CLIENT_MESSAGE_FILE_MAX_BYTES, 'Attachments can be up to 10 MB.');
    return this.engage.send(auth, accountId, { body: typeof text === 'string' ? text.trim().slice(0, 4000) : '', documentId: null }, { name: fileNameOf(name), contentType: String(req.headers['content-type'] ?? ''), data });
  }

  @Get('chats/:accountId/messages/:id/file')
  @RequirePermissions('tenant:read')
  async messageFile(@Auth() auth: AuthContext, @Param('accountId', uuid) accountId: string, @Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    sendDocument(res, await this.engage.messageFile(auth, accountId, id), false);
  }

  @Patch('chats/:accountId')
  @RequirePermissions('tenant:read')
  updateConversation(@Auth() auth: AuthContext, @Param('accountId', uuid) accountId: string, @Body(new ZodPipe(clientConversationUpdateSchema)) body: z.output<typeof clientConversationUpdateSchema>) {
    return this.engage.updateConversation(auth, accountId, body);
  }

  // ─── Meetings and the booking calendar ───

  @Get('meetings')
  @RequirePermissions('tenant:read')
  meetings(@Auth() auth: AuthContext, @Query('status') status: unknown) {
    const s = typeof status === 'string' && (CLIENT_MEETING_STATUSES as readonly string[]).includes(status) ? (status as ClientMeetingStatus) : undefined;
    return this.engage.meetings(auth, s);
  }

  @Patch('meetings/:id')
  @RequirePermissions('tenant:read')
  updateMeeting(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(teamMeetingUpdateSchema)) body: z.output<typeof teamMeetingUpdateSchema>, @Meta() meta: RequestMeta) {
    return this.engage.updateMeeting(auth, id, body, meta);
  }

  @Get('calendar')
  @RequirePermissions('tenant:read')
  calendar(@Auth() auth: AuthContext, @Query(new ZodPipe(clientCalendarQuerySchema)) q: { from: string; to: string }) {
    return this.engage.calendarView(auth, new Date(q.from), new Date(q.to));
  }

  @Post('calendar/blocks')
  @RequirePermissions('tenant:read')
  addBlock(@Auth() auth: AuthContext, @Body(new ZodPipe(clientCalendarBlockSchema)) body: z.output<typeof clientCalendarBlockSchema>) {
    return this.engage.addBlock(auth, body);
  }

  @NoPasswordConfirmation('Takes back your own busy mark on the booking calendar; it only opens slots again')
  @Delete('calendar/blocks/:id')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  async removeBlock(@Auth() auth: AuthContext, @Param('id', uuid) id: string): Promise<void> {
    await this.engage.removeBlock(auth, id);
  }

  @Post('calendar/sync')
  @RequirePermissions('tenant:read')
  sync(@Auth() auth: AuthContext) {
    return this.engage.syncCalendar(auth);
  }

  // ─── Settings ───

  @Get('settings')
  @RequirePermissions('tenant:read')
  settings(@Auth() auth: AuthContext) {
    return this.engage.settings(auth);
  }

  @Put('settings')
  @RequirePermissions('tenant:read')
  saveSettings(@Auth() auth: AuthContext, @Body(new ZodPipe(clientWorkspaceSettingsSchema)) body: z.output<typeof clientWorkspaceSettingsSchema>, @Meta() meta: RequestMeta) {
    return this.engage.saveSettings(auth, body, meta);
  }
}

/**
 * The client's own side (ADR 0134), at /client-workspace in the web app. Public as far as workspace sign-in goes:
 * every route reads the client session cookie itself, so a client session never reaches the CRM and a workspace
 * session never reaches client data this way.
 */
@Controller('client-workspace')
export class ClientWorkspaceController {
  constructor(
    private readonly auth: ClientAuthService,
    private readonly portal: ClientPortalService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private ctx(req: Request, meta?: RequestMeta): Promise<ClientContext> {
    return this.auth.session((req.cookies as Record<string, string> | undefined)?.[CLIENT_COOKIE], meta);
  }

  private cookieOptions() {
    return { httpOnly: true, secure: this.env.COOKIE_SECURE, sameSite: 'lax' as const, path: CLIENT_COOKIE_PATH };
  }

  @Public()
  @Throttle(authLimit)
  @Post('login')
  @HttpCode(204)
  async login(@Body(new ZodPipe(clientLoginSchema)) body: z.output<typeof clientLoginSchema>, @Meta() meta: RequestMeta, @Res({ passthrough: true }) res: Response): Promise<void> {
    const { token } = await this.auth.login(body.username, body.password, meta);
    res.cookie(CLIENT_COOKIE, token, { ...this.cookieOptions(), maxAge: SESSION_DAYS * 86_400_000 });
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Meta() meta: RequestMeta, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout((req.cookies as Record<string, string> | undefined)?.[CLIENT_COOKIE], meta);
    res.clearCookie(CLIENT_COOKIE, this.cookieOptions());
  }

  @Public()
  @Throttle(authLimit)
  @Post('password/forgot')
  @HttpCode(202)
  async forgot(@Body(new ZodPipe(clientForgotSchema)) body: z.output<typeof clientForgotSchema>, @Meta() meta: RequestMeta): Promise<{ ok: true }> {
    await this.auth.forgot(body.username, meta);
    return { ok: true };
  }

  @Public()
  @Throttle(authLimit)
  @Post('password/reset')
  @HttpCode(204)
  async reset(@Body(new ZodPipe(clientResetSchema)) body: z.output<typeof clientResetSchema>, @Meta() meta: RequestMeta): Promise<void> {
    await this.auth.reset(body.token, body.password, meta);
  }

  /** The one-time credentials link the team sent: shows the username and password once. */
  @Public()
  @Throttle(authLimit)
  @Post('password-links/:token')
  @Header('Cache-Control', 'no-store')
  openPasswordLink(@Param('token') token: string, @Meta() meta: RequestMeta) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 300) throw new BadRequestException({ code: 'INVALID_LINK', message: 'This link is not valid.' });
    return this.auth.openPasswordLink(token, meta);
  }

  @Public()
  @Throttle(authLimit)
  @Post('password/change')
  @HttpCode(204)
  async changePassword(@Req() req: Request, @Body(new ZodPipe(clientChangePasswordSchema)) body: z.output<typeof clientChangePasswordSchema>, @Meta() meta: RequestMeta): Promise<void> {
    await this.auth.changePassword(await this.ctx(req, meta), body.current, body.password);
  }

  @Public()
  @Get('me')
  async me(@Req() req: Request, @Meta() meta: RequestMeta) {
    return this.portal.me(await this.ctx(req, meta));
  }

  @Public()
  @Get('presentation')
  async presentation(@Req() req: Request, @Meta() meta: RequestMeta) {
    return this.portal.presentation(await this.ctx(req, meta));
  }

  @Public()
  @Get('logo')
  async logo(@Req() req: Request, @Res() res: Response): Promise<void> {
    sendLogo(res, await this.portal.logo(await this.ctx(req)));
  }

  @Public()
  @Get('websites/:id/logo')
  async websiteLogo(@Req() req: Request, @Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    sendLogo(res, await this.portal.websiteLogo(await this.ctx(req), id));
  }

  @Public()
  @Get('items/:id/image')
  async itemImage(@Req() req: Request, @Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    sendLogo(res, await this.portal.itemImage(await this.ctx(req), id));
  }

  @Public()
  @SkipThrottle()
  @Get('documents/:id/file')
  async file(@Req() req: Request, @Param('id', uuid) id: string, @Query('inline') inline: string | undefined, @Meta() meta: RequestMeta, @Res() res: Response): Promise<void> {
    const range = req.headers.range;
    const first = !range || /^bytes=0-/.test(range);
    await sendStored(res, await this.portal.file(await this.ctx(req, meta), id, inline === '1', first), inline === '1', range);
  }

  @Public()
  @Post('documents/:id/access')
  async requestAccess(@Req() req: Request, @Param('id', uuid) id: string, @Body(new ZodPipe(accessRequestSchema)) body: { note?: string }, @Meta() meta: RequestMeta) {
    return this.portal.requestAccess(await this.ctx(req, meta), id, body.note ?? null);
  }

  @Public()
  @Post('events')
  @HttpCode(204)
  async event(@Req() req: Request, @Body(new ZodPipe(clientEventSchema)) body: z.output<typeof clientEventSchema>, @Meta() meta: RequestMeta): Promise<void> {
    await this.portal.event(await this.ctx(req, meta), body);
  }

  @Public()
  @SkipThrottle()
  @Post('heartbeat')
  async heartbeat(@Req() req: Request, @Body(new ZodPipe(clientHeartbeatSchema)) body: z.output<typeof clientHeartbeatSchema>, @Meta() meta: RequestMeta) {
    return this.portal.heartbeat(await this.ctx(req, meta), body.section);
  }

  // ─── Comments and reactions ───

  @Public()
  @Get('comments/:type/:id')
  async comments(@Req() req: Request, @Param('type') type: string, @Param('id') id: string) {
    return this.portal.comments(await this.ctx(req), subjectTypeOf(type), String(id).slice(0, 60));
  }

  @Public()
  @Post('comments')
  async addComment(@Req() req: Request, @Body(new ZodPipe(clientCommentSchema)) body: z.output<typeof clientCommentSchema>, @Meta() meta: RequestMeta) {
    return this.portal.addComment(await this.ctx(req, meta), body.subjectType, body.subjectId, body.body);
  }

  @Public()
  @Patch('comments/:id')
  async editComment(@Req() req: Request, @Param('id', uuid) id: string, @Body(new ZodPipe(clientCommentEditSchema)) body: z.output<typeof clientCommentEditSchema>, @Meta() meta: RequestMeta) {
    return this.portal.editComment(await this.ctx(req, meta), id, body.body);
  }

  @Public()
  @NoPasswordConfirmation('A client deleting their own comment; clients have their own sign-in, not a workspace password')
  @Delete('comments/:id')
  @HttpCode(204)
  async deleteComment(@Req() req: Request, @Param('id', uuid) id: string, @Meta() meta: RequestMeta): Promise<void> {
    await this.portal.deleteComment(await this.ctx(req, meta), id);
  }

  @Public()
  @Post('reactions')
  async react(@Req() req: Request, @Body(new ZodPipe(clientReactionSchema)) body: z.output<typeof clientReactionSchema>, @Meta() meta: RequestMeta) {
    return this.portal.react(await this.ctx(req, meta), body.subjectType, body.subjectId, body.kind);
  }

  // ─── Chat ───

  @Public()
  @SkipThrottle()
  @Get('messages')
  async messages(@Req() req: Request, @Query('after') after: unknown) {
    return this.portal.messages(await this.ctx(req), afterOf(after));
  }

  @Public()
  @Post('messages')
  async sendMessage(@Req() req: Request, @Body(new ZodPipe(clientMessageSchema)) body: z.output<typeof clientMessageSchema>, @Meta() meta: RequestMeta) {
    return this.portal.sendMessage(await this.ctx(req, meta), body, null);
  }

  @Public()
  @Post('messages/files')
  async sendFile(@Req() req: Request, @Query('name') name: unknown, @Query('body') text: unknown, @Meta() meta: RequestMeta) {
    const ctx = await this.ctx(req, meta);
    const data = await readBody(req, CLIENT_MESSAGE_FILE_MAX_BYTES, 'Attachments can be up to 10 MB.');
    return this.portal.sendMessage(ctx, { body: typeof text === 'string' ? text.trim().slice(0, 4000) : '', documentId: null }, { name: fileNameOf(name), contentType: String(req.headers['content-type'] ?? ''), data });
  }

  @Public()
  @Get('messages/:id/file')
  async messageFile(@Req() req: Request, @Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    sendDocument(res, await this.portal.messageFile(await this.ctx(req), id), false);
  }

  // ─── Meetings ───

  @Public()
  @Get('meetings/slots')
  async slots(@Req() req: Request) {
    return this.portal.slots(await this.ctx(req));
  }

  @Public()
  @Get('meetings')
  async myMeetings(@Req() req: Request) {
    return this.portal.myMeetings(await this.ctx(req));
  }

  @Public()
  @Post('meetings')
  async requestMeeting(@Req() req: Request, @Body(new ZodPipe(clientMeetingRequestSchema)) body: z.output<typeof clientMeetingRequestSchema>, @Meta() meta: RequestMeta) {
    return this.portal.requestMeeting(await this.ctx(req, meta), body);
  }

  @Public()
  @Post('meetings/:id/cancel')
  async cancelMeeting(@Req() req: Request, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.portal.cancelMeeting(await this.ctx(req, meta), id);
  }
}

/** SampConnect posts calendar changes here, to its connection's own address (ADR 0134). */
@Controller('hooks')
export class SampConnectCalendarHookController {
  constructor(private readonly calendar: SampConnectCalendar) {}

  @Post('sampconnect-calendar/:connectionId')
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  receive(@Param('connectionId', uuid) connectionId: string, @Req() req: RawBodyRequest<Request>) {
    return this.calendar.handleWebhook(connectionId, req.rawBody, req.headers);
  }
}
