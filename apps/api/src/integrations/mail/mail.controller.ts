import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  type MailConnectInput,
  mailConnectSchema,
  type MailListQuery,
  mailListQuerySchema,
  type MailMicrosoftStartInput,
  mailMicrosoftStartSchema,
  mailSendSchema,
  type MailUpdateInput,
  mailUpdateSchema,
  z,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, type RequestMeta, RequireFeature, RequirePermissions } from '../../common/auth-context';
import { ConfirmPassword, NoPasswordConfirmation } from '../../common/password-confirmation';
import { ZodPipe } from '../../common/zod.pipe';
import { contentDisposition } from '../../portal/portal-documents';
import { MailAccountService } from './mail-account.service';
import { MailService } from './mail.service';
import { MailSyncService } from './mail-sync.service';

const syncBody = z.object({ folderId: z.string().uuid().optional() });
const bodyQuery = z.object({ images: z.enum(['0', '1']).default('0'), account: z.string().uuid().optional() });
/** Which mailbox: omitted for the person's own (or default shared) one, else a Communication Settings account id. */
const accountQuery = z.object({ account: z.string().uuid().optional() });
type AccountQuery = z.infer<typeof accountQuery>;
const AccountParam = () => Query(new ZodPipe(accountQuery));
const listQuery = mailListQuerySchema.extend({ account: z.string().uuid().optional() });

/**
 * A person's own mailbox (ADR 0111) and the shared email accounts given to them in Communication Settings (ADR 0116,
 * `?account=<id>`): read, reply, compose and file mail, each action limited to the permissions on their access row. Status is open to anyone who can read activities, so the Mail page can say what is missing.
 */
@Controller('mail')
export class MailController {
  constructor(
    private readonly accounts: MailAccountService,
    private readonly mail: MailService,
    private readonly syncs: MailSyncService,
  ) {}

  @Get('status')
  @RequirePermissions('activities:read')
  status(@Auth() auth: AuthContext) {
    return this.accounts.status(auth);
  }

  @Post('connect')
  @HttpCode(200)
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  connect(@Auth() auth: AuthContext, @Body(new ZodPipe(mailConnectSchema)) body: MailConnectInput, @Meta() meta: RequestMeta) {
    return this.accounts.connect(auth, body, meta);
  }

  @Post('microsoft/start')
  @HttpCode(200)
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  microsoft(@Auth() auth: AuthContext, @Body(new ZodPipe(mailMicrosoftStartSchema)) body: MailMicrosoftStartInput) {
    return this.accounts.microsoftStart(auth, body);
  }

  @Post('test')
  @HttpCode(200)
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  test(@Auth() auth: AuthContext) {
    return this.accounts.test(auth);
  }

  @ConfirmPassword()
  @Delete('connection')
  @RequirePermissions('activities:write')
  disconnect(@Auth() auth: AuthContext, @Meta() meta: RequestMeta) {
    return this.accounts.disconnect(auth, meta);
  }

  @Post('sync')
  @HttpCode(200)
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  sync(@Auth() auth: AuthContext, @Body(new ZodPipe(syncBody)) body: z.infer<typeof syncBody>, @AccountParam() a: AccountQuery) {
    return this.syncs.syncForUser(auth, body.folderId, a.account);
  }

  @Get('folders')
  @RequireFeature('email_sync')
  @RequirePermissions('activities:read')
  folders(@Auth() auth: AuthContext, @AccountParam() a: AccountQuery) {
    return this.mail.folders(auth, a.account);
  }

  @Post('folders/:id/older')
  @HttpCode(200)
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  older(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @AccountParam() a: AccountQuery) {
    return this.syncs.loadOlder(auth, id, a.account);
  }

  @Post('folders/:id/read-all')
  @HttpCode(200)
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  readAll(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @AccountParam() a: AccountQuery) {
    return this.mail.markAllRead(auth, id, a.account);
  }

  @Get('messages')
  @RequireFeature('email_sync')
  @RequirePermissions('activities:read')
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(listQuery)) q: MailListQuery & AccountQuery) {
    return this.mail.list(auth, q, q.account);
  }

  @Get('messages/:id')
  @RequireFeature('email_sync')
  @RequirePermissions('activities:read')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @AccountParam() a: AccountQuery) {
    return this.mail.get(auth, id, a.account);
  }

  /**
   * The message itself, as a page for a sandboxed frame on the Mail page: no scripts, no forms, no same-origin
   * access, and pictures from the internet only when the reader asked for them (they can tell the sender you read it).
   */
  @Get('messages/:id/body')
  @RequireFeature('email_sync')
  @RequirePermissions('activities:read')
  async body(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(bodyQuery)) q: z.infer<typeof bodyQuery>, @Res() res: Response): Promise<void> {
    const html = await this.mail.document(auth, id, q.account);
    const img = q.images === '1' ? 'data: https: http:' : 'data:';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; font-src data:${q.images === '1' ? ' https:' : ''}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-popups allow-popups-to-escape-sandbox`,
    );
    res.send(html);
  }

  @Get('messages/:id/attachments/:index')
  @RequireFeature('email_sync')
  @RequirePermissions('activities:read')
  async attachment(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('index', ParseIntPipe) index: number, @AccountParam() q: AccountQuery, @Res() res: Response): Promise<void> {
    const a = await this.mail.attachment(auth, id, index, q.account);
    res.setHeader('Content-Type', a.contentType || 'application/octet-stream');
    res.setHeader('Content-Disposition', contentDisposition(a.filename));
    res.setHeader('Content-Length', String(a.content.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(a.content);
  }

  @Patch('messages/:id')
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(mailUpdateSchema)) body: MailUpdateInput, @Meta() meta: RequestMeta, @AccountParam() a: AccountQuery) {
    return this.mail.update(auth, id, body, meta, a.account);
  }

  @Delete('messages/:id')
  @NoPasswordConfirmation('Deleting one of your own emails, like in any mail app; it goes to Deleted items first')
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta, @AccountParam() a: AccountQuery) {
    return this.mail.remove(auth, id, meta, a.account);
  }

  @Post('send')
  @HttpCode(200)
  @RequireFeature('email_sync')
  @RequirePermissions('activities:write')
  send(@Auth() auth: AuthContext, @Body(new ZodPipe(mailSendSchema)) body: z.output<typeof mailSendSchema>, @Meta() meta: RequestMeta, @AccountParam() a: AccountQuery) {
    return this.mail.send(auth, body, meta, a.account);
  }
}
