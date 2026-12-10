import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import {
  type AssignWorkspaceMemberInput,
  assignWorkspaceMemberSchema,
  type CreateWorkspaceInput,
  createWorkspaceSchema,
  type DeactivateWorkspaceInput,
  blacklistWorkspaceSchema,
  type BlacklistWorkspaceInput,
  deactivateWorkspaceSchema,
  type DeleteWorkspaceInput,
  deleteWorkspaceSchema,
  type MoveWorkspaceInput,
  moveWorkspaceSchema,
  type UpdateWorkspaceInput,
  updateWorkspaceSchema,
  type WorkspacePermissionsInput,
  workspacePermissionsSchema,
  workspaceEmailCheckSchema,
  type WorkspaceInvitationInput,
  workspaceInvitationSchema,
  type PutMenuLabelsInput,
  putMenuLabelsSchema,
  type PutWorkspaceSectionsInput,
  putWorkspaceSectionsSchema,
} from '@dealflow/types';
import { Auth, type AuthContext, Meta, OwnHierarchyRules, type RequestMeta, RequireFeature } from '../common/auth-context';
import { ZodPipe } from '../common/zod.pipe';
import { WorkspacesService } from './workspaces.service';
import { ConfirmPassword } from '../common/password-confirmation';

/**
 * The organisation's workspace hierarchy (ADR 0071). Who may do what depends on the caller's workspace level, so the
 * service checks the rules itself (OwnHierarchyRules) and refuses with specific codes.
 */
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  /** The caller's workspace, designation, organisation and reporting manager, for the header and profile. */
  @Get('me')
  me(@Auth() auth: AuthContext) {
    return this.workspaces.identity(auth);
  }

  /** Whether an email can be given a new workspace (W5): one email, one role. */
  @Get('email-check')
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  emailCheck(@Auth() auth: AuthContext, @Query(new ZodPipe(workspaceEmailCheckSchema)) query: { email: string }) {
    return this.workspaces.emailCheck(auth, query.email);
  }

  @Get()
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  tree(@Auth() auth: AuthContext) {
    return this.workspaces.tree(auth);
  }

  @Post()
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createWorkspaceSchema)) body: CreateWorkspaceInput, @Meta() meta: RequestMeta) {
    return this.workspaces.create(auth, body, meta);
  }

  @Patch(':id')
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  update(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(updateWorkspaceSchema)) body: UpdateWorkspaceInput, @Meta() meta: RequestMeta) {
    return this.workspaces.update(auth, id, body, meta);
  }

  /** One click in the sections grid (ADR 0135): show, lock, hide or remove sections for workspaces below the caller. */
  @Put('sections')
  @RequireFeature('permission_management')
  @OwnHierarchyRules()
  sections(@Auth() auth: AuthContext, @Body(new ZodPipe(putWorkspaceSectionsSchema)) body: PutWorkspaceSectionsInput, @Meta() meta: RequestMeta) {
    return this.workspaces.setSections(auth, body, meta);
  }

  /** The organisation's own names for menu sections (ADR 0135). Super Workspace only. */
  @Put('menu-labels')
  @RequireFeature('permission_management')
  @OwnHierarchyRules()
  menuLabels(@Auth() auth: AuthContext, @Body(new ZodPipe(putMenuLabelsSchema)) body: PutMenuLabelsInput, @Meta() meta: RequestMeta) {
    return this.workspaces.setMenuLabels(auth, body, meta);
  }

  @Put(':id/permissions')
  @RequireFeature('permission_management')
  @OwnHierarchyRules()
  permissions(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(workspacePermissionsSchema)) body: WorkspacePermissionsInput, @Meta() meta: RequestMeta) {
    return this.workspaces.setPermissions(auth, id, body, meta);
  }

  @Post(':id/move')
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  move(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(moveWorkspaceSchema)) body: MoveWorkspaceInput, @Meta() meta: RequestMeta) {
    return this.workspaces.move(auth, id, body, meta);
  }

  @Post(':id/members')
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  assign(@Auth() auth: AuthContext, @Param('id') id: string, @Body(new ZodPipe(assignWorkspaceMemberSchema)) body: AssignWorkspaceMemberInput, @Meta() meta: RequestMeta) {
    return this.workspaces.assignMember(auth, id, body, meta);
  }

  /** A new invitation link for its person (ADR 0112): a lost link, or someone new. The old link stops working. */
  @Post(':id/invitation')
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  invite(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(workspaceInvitationSchema)) body: WorkspaceInvitationInput, @Meta() meta: RequestMeta) {
    return this.workspaces.newInvitation(auth, id, body, meta);
  }

  /** Withdraws its waiting invitations: their links stop working. Quick on purpose, like withdrawing any invitation. */
  @Post(':id/invitation/withdraw')
  @HttpCode(200)
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  withdrawInvitation(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Meta() meta: RequestMeta) {
    return this.workspaces.withdrawInvitations(auth, id, meta);
  }

  /** What deleting it would touch (W4), shown before the person confirms. */
  @Get(':id/impact')
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  impact(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.workspaces.impact(auth, id);
  }

  /** Stops its people, and everyone below, until reactivated. Asks for the password; erases nothing. */
  @ConfirmPassword({ deletes: false })
  @Post(':id/deactivate')
  @HttpCode(200)
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  deactivate(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(deactivateWorkspaceSchema)) body: DeactivateWorkspaceInput, @Meta() meta: RequestMeta) {
    return this.workspaces.deactivate(auth, id, body, meta);
  }

  /** Blacklists it until a chosen day: stopped like a deactivation, lifting by itself. Asks for the password. */
  @ConfirmPassword({ deletes: false })
  @Post(':id/blacklist')
  @HttpCode(200)
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  blacklist(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(blacklistWorkspaceSchema)) body: BlacklistWorkspaceInput, @Meta() meta: RequestMeta) {
    return this.workspaces.blacklist(auth, id, body, meta);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  reactivate(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Meta() meta: RequestMeta) {
    return this.workspaces.reactivate(auth, id, meta);
  }

  /** Deletes it with a handover (W4): the typed name, the password and the receiving workspace. */
  @ConfirmPassword()
  @Delete(':id')
  @HttpCode(200)
  @RequireFeature('workspace_management')
  @OwnHierarchyRules()
  remove(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body(new ZodPipe(deleteWorkspaceSchema)) body: DeleteWorkspaceInput, @Meta() meta: RequestMeta) {
    return this.workspaces.delete(auth, id, body, meta);
  }
}
