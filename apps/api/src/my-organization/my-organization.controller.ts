import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ORG_LOGO_MAX_BYTES,
  type OrgCredentialInput,
  orgCredentialInputSchema,
  type OrgCredentialUpdate,
  orgCredentialUpdateSchema,
  orgDocumentMetaSchema,
  type OrgDocumentQuery,
  orgDocumentQuerySchema,
  type OrgDocumentUpdate,
  orgDocumentUpdateSchema,
  type OrgProfileInput,
  orgProfileInputSchema,
  orgShareInputSchema,
  ORG_DOCUMENT_MAX_BYTES,
  ORG_SHOWCASE_IMAGE_MAX_BYTES,
  ORG_SHOWCASE_KINDS,
  orgCategoryInputSchema,
  orgDocumentLinkSchema,
  orgImportCompanySchema,
  orgShowcaseBulkSchema,
  orgShowcaseInputSchema,
  orgShowcaseOrderSchema,
  orgShowcaseUpdateSchema,
  type OrgShowcaseKind,
  type z,
  type OrgAutofillApply,
  orgAutofillApplySchema,
  type OrgAutofillInput,
  orgAutofillSchema,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, Public, type RequestMeta, RequirePermissions } from '../common/auth-context';
import { ConfirmPassword, NoPasswordConfirmation } from '../common/password-confirmation';
import { ZodPipe } from '../common/zod.pipe';
import { contentDisposition } from '../portal/portal-documents';
import { MyOrganizationService } from './my-organization.service';
import { OrgAutofillService } from './org-autofill.service';
import { sendStored } from './org-files';
import { OrgSharesService } from './org-shares.service';
import { OrgShowcaseService } from './org-showcase.service';
import { readBody } from './read-body';

const TOO_BIG = 'Files can be up to 100 MB.';

const uuid = new ParseUUIDPipe();

export function sendDocument(res: Response, file: { name: string; contentType: string; data: Buffer }, inline: boolean) {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', inline ? contentDisposition(file.name).replace(/^attachment/, 'inline') : contentDisposition(file.name));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Nothing in the file can run, and only SampForce's own pages may show it in a frame (the preview).
  const pdfPreview = inline && file.contentType === 'application/pdf';
  // Chrome's PDF viewer does not start under a sandbox or `default-src 'none'`, so an inline PDF only limits who may
  // frame it. PDFs run no page script here; every other file keeps the locked-down policy.
  res.setHeader('Content-Security-Policy', pdfPreview ? "frame-ancestors 'self'" : "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; sandbox");
  res.send(file.data);
}

export function sendLogo(res: Response, logo: { contentType: string; data: Buffer }) {
  res.setHeader('Content-Type', logo.contentType);
  res.setHeader('Content-Disposition', 'inline; filename="logo"');
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(logo.data);
}

const fileName = (name: unknown) => {
  if (typeof name !== 'string' || !name.trim()) throw new BadRequestException({ code: 'INVALID_NAME', message: 'Give the file a name.' });
  return name;
};

/**
 * My Organization (ADR 0100). Every route is open to everyone signed in to the organisation (tenant:read, which every
 * role has); what each person may change is decided in the service from their workspace (org-access.ts), so the
 * same record serves the Super, Manager and Executive Workspaces.
 */
@Controller('organization')
export class MyOrganizationController {
  constructor(
    private readonly org: MyOrganizationService,
    private readonly shares: OrgSharesService,
    private readonly showcase: OrgShowcaseService,
    private readonly autofill: OrgAutofillService,
  ) {}

  @Get()
  @RequirePermissions('tenant:read')
  overview(@Auth() auth: AuthContext) {
    return this.org.overview(auth);
  }

  @Put('profile')
  @RequirePermissions('tenant:read')
  save(@Auth() auth: AuthContext, @Body(new ZodPipe(orgProfileInputSchema)) body: OrgProfileInput, @Meta() meta: RequestMeta) {
    return this.org.saveProfile(auth, body, meta);
  }

  @Get('logo')
  @RequirePermissions('tenant:read')
  async logo(@Auth() auth: AuthContext, @Res() res: Response): Promise<void> {
    sendLogo(res, await this.org.logo(auth));
  }

  /** The logo is the raw request body: PNG, JPEG, WebP or SVG, up to 2 MB. */
  @Put('logo')
  @RequirePermissions('tenant:read')
  async uploadLogo(@Auth() auth: AuthContext, @Req() req: Request, @Meta() meta: RequestMeta) {
    return this.org.uploadLogo(auth, await readBody(req, ORG_LOGO_MAX_BYTES, 'Logos can be up to 2 MB.'), meta);
  }

  @ConfirmPassword()
  @Delete('logo')
  @HttpCode(200)
  @RequirePermissions('tenant:read')
  removeLogo(@Auth() auth: AuthContext, @Meta() meta: RequestMeta) {
    return this.org.removeLogo(auth, meta);
  }

  // ─── Documents ───

  @Get('documents')
  @RequirePermissions('tenant:read')
  documents(@Auth() auth: AuthContext, @Query(new ZodPipe(orgDocumentQuerySchema)) q: OrgDocumentQuery) {
    return this.org.listDocuments(auth, q);
  }

  /**
   * Uploads a document: the file is the raw request body, its name is `name`, and its details are the JSON in `meta`
   * (title, category, dates, who sees it, whether clients may get it).
   */
  @Post('documents')
  @RequirePermissions('tenant:read')
  async upload(@Auth() auth: AuthContext, @Query('name') name: unknown, @Query('meta') rawMeta: unknown, @Req() req: Request, @Meta() meta: RequestMeta) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof rawMeta === 'string' ? rawMeta : '');
    } catch {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.', details: [{ path: 'meta', message: 'Send the document details as JSON' }] });
    }
    const details = new ZodPipe(orgDocumentMetaSchema).transform(parsed) as z.output<typeof orgDocumentMetaSchema>;
    const data = await readBody(req, ORG_DOCUMENT_MAX_BYTES, TOO_BIG);
    return this.org.uploadDocument(auth, details, { name: fileName(name), contentType: contentTypeOf(req), data }, meta);
  }

  /** A document that is a link to a file kept elsewhere. */
  @Post('documents/links')
  @RequirePermissions('tenant:read')
  addLink(@Auth() auth: AuthContext, @Body(new ZodPipe(orgDocumentLinkSchema)) body: z.output<typeof orgDocumentLinkSchema>, @Meta() meta: RequestMeta) {
    return this.org.addLink(auth, body, meta);
  }

  @Get('categories')
  @RequirePermissions('tenant:read')
  categories(@Auth() auth: AuthContext) {
    return this.org.categories(auth);
  }

  @Post('categories')
  @RequirePermissions('tenant:read')
  addCategory(@Auth() auth: AuthContext, @Body(new ZodPipe(orgCategoryInputSchema)) body: { label: string }, @Meta() meta: RequestMeta) {
    return this.org.addCategory(auth, body.label, meta);
  }

  @ConfirmPassword()
  @Delete('categories/:id')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  removeCategory(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.org.removeCategory(auth, id, meta);
  }

  @Get('documents/:id')
  @RequirePermissions('tenant:read')
  document(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.org.document(auth, id);
  }

  @Patch('documents/:id')
  @RequirePermissions('tenant:read')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(orgDocumentUpdateSchema)) body: OrgDocumentUpdate, @Meta() meta: RequestMeta) {
    return this.org.updateDocument(auth, id, body, meta);
  }

  /** A new version of the document: the raw body, named `name`, with an optional `note` on what changed. */
  @Post('documents/:id/versions')
  @RequirePermissions('tenant:read')
  async replace(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query('name') name: unknown, @Query('note') note: unknown, @Req() req: Request, @Meta() meta: RequestMeta) {
    const data = await readBody(req, ORG_DOCUMENT_MAX_BYTES, TOO_BIG);
    const n = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null;
    return this.org.replaceDocument(auth, id, { name: fileName(name), contentType: contentTypeOf(req), data }, n, meta);
  }

  /** The current file, or `version`; `inline=1` lets the browser show it instead of saving it. */
  @Get('documents/:id/file')
  @RequirePermissions('tenant:read')
  async file(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query('version') version: unknown, @Query('inline') inline: unknown, @Req() req: Request, @Res() res: Response, @Meta() meta: RequestMeta): Promise<void> {
    const v = typeof version === 'string' && /^\d{1,5}$/.test(version) ? Number(version) : null;
    const range = req.headers.range;
    // A player asks for many ranges of one file; only the first one counts as a download in the history.
    const first = !range || /^bytes=0-/.test(range);
    await sendStored(res, await this.org.download(auth, id, v, meta, first), inline === '1', range);
  }

  @ConfirmPassword()
  @Delete('documents/:id')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  remove(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.org.removeDocument(auth, id, meta);
  }

  // ─── Showcase sections (ADR 0134) ───

  @Get('showcase')
  @RequirePermissions('tenant:read')
  listShowcase(@Auth() auth: AuthContext, @Query('kind') kind: unknown) {
    const k = typeof kind === 'string' && (ORG_SHOWCASE_KINDS as readonly string[]).includes(kind) ? (kind as OrgShowcaseKind) : null;
    return this.showcase.list(auth, k);
  }

  @Post('showcase')
  @RequirePermissions('tenant:read')
  addShowcase(@Auth() auth: AuthContext, @Body(new ZodPipe(orgShowcaseInputSchema)) body: z.output<typeof orgShowcaseInputSchema>, @Meta() meta: RequestMeta) {
    return this.showcase.create(auth, body, meta);
  }

  @Post('showcase/bulk')
  @RequirePermissions('tenant:read')
  bulkShowcase(@Auth() auth: AuthContext, @Body(new ZodPipe(orgShowcaseBulkSchema)) body: z.output<typeof orgShowcaseBulkSchema>, @Meta() meta: RequestMeta) {
    return this.showcase.bulk(auth, body, meta);
  }

  @Put('showcase/order')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  reorderShowcase(@Auth() auth: AuthContext, @Body(new ZodPipe(orgShowcaseOrderSchema)) body: z.output<typeof orgShowcaseOrderSchema>, @Meta() meta: RequestMeta) {
    return this.showcase.reorder(auth, body, meta);
  }

  /**
   * "Find our details" (ADR 0134): the company auto-fill engine looks the organisation up by name and website. Nothing
   * is stored; the person picks what to keep and sends it to autofill/apply.
   */
  @Post('autofill')
  @HttpCode(200)
  @RequirePermissions('tenant:read')
  findDetails(@Auth() auth: AuthContext, @Body(new ZodPipe(orgAutofillSchema)) body: OrgAutofillInput) {
    return this.autofill.find(auth, body);
  }

  @Post('autofill/apply')
  @HttpCode(200)
  @RequirePermissions('tenant:read')
  applyDetails(@Auth() auth: AuthContext, @Body(new ZodPipe(orgAutofillApplySchema)) body: OrgAutofillApply, @Meta() meta: RequestMeta) {
    return this.autofill.apply(auth, body, meta);
  }

  /** Fills empty profile fields and Our team from a company record of the CRM. Auto-fill itself is not run. */
  @Post('import-company')
  @HttpCode(200)
  @RequirePermissions('tenant:read')
  importCompany(@Auth() auth: AuthContext, @Body(new ZodPipe(orgImportCompanySchema)) body: z.output<typeof orgImportCompanySchema>, @Meta() meta: RequestMeta) {
    return this.showcase.importCompany(auth, body, meta);
  }

  @Patch('showcase/:id')
  @RequirePermissions('tenant:read')
  updateShowcase(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(orgShowcaseUpdateSchema)) body: z.output<typeof orgShowcaseUpdateSchema>, @Meta() meta: RequestMeta) {
    return this.showcase.update(auth, id, body, meta);
  }

  @ConfirmPassword()
  @Delete('showcase/:id')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  removeShowcase(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.showcase.remove(auth, id, meta);
  }

  @Get('showcase/:id/image')
  @RequirePermissions('tenant:read')
  async showcaseImage(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    sendLogo(res, await this.showcase.image(auth, id));
  }

  /** A card's picture (logo, photo, product image) is the raw request body: PNG, JPEG, WebP, GIF or SVG, up to 2 MB. */
  @Put('showcase/:id/image')
  @RequirePermissions('tenant:read')
  async setShowcaseImage(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: Request, @Meta() meta: RequestMeta) {
    return this.showcase.setImage(auth, id, await readBody(req, ORG_SHOWCASE_IMAGE_MAX_BYTES, 'Pictures can be up to 2 MB.'), meta);
  }

  @NoPasswordConfirmation('Removes a card picture; the card itself stays and a picture can be added again')
  @Delete('showcase/:id/image')
  @HttpCode(200)
  @RequirePermissions('tenant:read')
  removeShowcaseImage(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.showcase.removeImage(auth, id, meta);
  }

  // ─── Credentials ───

  @Get('credentials')
  @RequirePermissions('tenant:read')
  credentials(@Auth() auth: AuthContext) {
    return this.org.listCredentials(auth);
  }

  @Post('credentials')
  @RequirePermissions('tenant:read')
  addCredential(@Auth() auth: AuthContext, @Body(new ZodPipe(orgCredentialInputSchema)) body: OrgCredentialInput, @Meta() meta: RequestMeta) {
    return this.org.addCredential(auth, body, meta);
  }

  @Patch('credentials/:id')
  @RequirePermissions('tenant:read')
  updateCredential(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(orgCredentialUpdateSchema)) body: OrgCredentialUpdate, @Meta() meta: RequestMeta) {
    return this.org.updateCredential(auth, id, body, meta);
  }

  /** Shows the sealed secret after the person confirms their password; the reveal is kept in the history. */
  @ConfirmPassword({ deletes: false })
  @Post('credentials/:id/reveal')
  @HttpCode(200)
  @RequirePermissions('tenant:read')
  reveal(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.org.reveal(auth, id, meta);
  }

  @ConfirmPassword()
  @Delete('credentials/:id')
  @HttpCode(204)
  @RequirePermissions('tenant:read')
  removeCredential(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.org.removeCredential(auth, id, meta);
  }

  // ─── Sharing and history ───

  @Get('shares')
  @RequirePermissions('tenant:read')
  listShares(@Auth() auth: AuthContext) {
    return this.shares.list(auth);
  }

  @Post('shares')
  @RequirePermissions('tenant:read')
  share(@Auth() auth: AuthContext, @Body(new ZodPipe(orgShareInputSchema)) body: z.output<typeof orgShareInputSchema>, @Meta() meta: RequestMeta) {
    return this.shares.create(auth, body, meta);
  }

  @Post('shares/:id/revoke')
  @HttpCode(200)
  @RequirePermissions('tenant:read')
  revoke(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Meta() meta: RequestMeta) {
    return this.shares.revoke(auth, id, meta);
  }

  @Get('activity')
  @RequirePermissions('tenant:read')
  activity(@Auth() auth: AuthContext, @Query('limit') limit: unknown) {
    const n = typeof limit === 'string' && /^\d{1,3}$/.test(limit) ? Number(limit) : 50;
    return this.org.activity(auth, n);
  }
}

/** What a client opens from a share link: no sign-in, only what the link names and only while it is live. */
@Controller('organization-shares')
export class OrgSharedController {
  constructor(private readonly shares: OrgSharesService) {}

  @Public()
  @Get(':token')
  view(@Param('token') token: string) {
    return this.shares.view(token);
  }

  @Public()
  @Get(':token/logo')
  async logo(@Param('token') token: string, @Res() res: Response): Promise<void> {
    sendLogo(res, await this.shares.logo(token));
  }

  @Public()
  @Get(':token/documents/:documentId')
  async file(@Param('token') token: string, @Param('documentId', uuid) documentId: string, @Query('inline') inline: unknown, @Req() req: Request, @Res() res: Response): Promise<void> {
    await sendStored(res, await this.shares.file(token, documentId), inline === '1', req.headers.range);
  }
}

function contentTypeOf(req: Request): string {
  return String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
}
