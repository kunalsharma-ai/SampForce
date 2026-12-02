import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  type AssignPlaylistInput,
  type CourseProgressRow,
  type CourseProgressView,
  type LearningAssignmentStatus,
  type LearningDashboardView,
  type LearningFeedbackInput,
  type LearningFeedbackView,
  type LearningLevel,
  type LearningLibraryView,
  learningModuleNumber,
  type LearningModuleStatus,
  type LearningNoteRow,
  type LearningVisibility,
  type LibraryCourse,
  type NoteExportFormat,
  PLAYLIST_COLORS,
  type PlaylistInput,
  type PlaylistUpdate,
  type PlaylistView,
  type VideoInfo,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { assertAuthor, assertManager, canEdit, inScope, type LearningCaller, learningCaller, manageableModules, moduleForManager, openModuleReaches, peopleById } from './access';
import { LearningManageService } from './manage.service';
import { renderNotes, type NotesDocument } from './notes-export';
import { attemptsAllowed, avg, categoriesById, isOverdue, type ModuleRec, materialType, moduleMinutes, r1 } from './views';

const notFound = (what = 'Learning module') => new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found.` });

type PlaylistRec = Awaited<ReturnType<TenantTx['learningPlaylist']['findFirstOrThrow']>>;

/**
 * The course library, playlists, a course's progress, learners' feedback, notes downloads and the dashboard card
 * (ADR 0109). Who may see and change what is decided in access.ts, as for the rest of Learning & Development.
 */
@Injectable()
export class LearningLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly manage: LearningManageService,
  ) {}

  // ───────────── Library ─────────────

  library(auth: AuthContext): Promise<LearningLibraryView> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const tenantId = auth.tenantId;
      const mineRows = await tx.learningAssignment.findMany({ where: { tenantId, userId: auth.userId, removedAt: null } });
      const mineBy = new Map(mineRows.map((a) => [a.moduleId, a]));
      const managed = c.author || c.manager ? await tx.learningModule.findMany({ where: manageableModules(c), take: 2000 }) : [];
      const open = await tx.learningModule.findMany({ where: { tenantId, status: 'PUBLISHED', visibility: 'OPEN' }, take: 2000 });
      const given = await tx.learningModule.findMany({ where: { tenantId, id: { in: [...mineBy.keys()] }, status: { not: 'DRAFT' } } });
      const all = new Map<string, ModuleRec>();
      for (const m of [...managed, ...open.filter((m) => openModuleReaches(c.org, m.ownerNodeId, c.nodeId)), ...given]) all.set(m.id, m);
      const modules = [...all.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      const ids = modules.map((m) => m.id);
      const managedIds = new Set(managed.map((m) => m.id));
      const [lessons, questions, categories, assigned, feedback, playlists] = await Promise.all([
        tx.learningLesson.findMany({ where: { tenantId, moduleId: { in: ids } }, select: { moduleId: true, kind: true, minutes: true, video: true, text: true, body: true } }),
        tx.learningQuestion.findMany({ where: { tenantId, moduleId: { in: ids }, approved: true }, select: { moduleId: true, marks: true } }),
        categoriesById(tx, tenantId),
        managedIds.size ? tx.learningAssignment.findMany({ where: { tenantId, moduleId: { in: [...managedIds] }, removedAt: null }, select: { moduleId: true, workspaceNodeId: true, attemptsUsed: true, status: true } }) : Promise.resolve([]),
        tx.learningFeedback.findMany({ where: { tenantId, moduleId: { in: ids } }, select: { moduleId: true, rating: true } }),
        tx.learningPlaylist.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, take: 500 }),
      ]);
      const people = await peopleById(tx, c, modules.map((m) => m.createdById));
      const courses: LibraryCourse[] = modules.map((m) => {
        const ls = lessons.filter((l) => l.moduleId === m.id) as Parameters<typeof moduleMinutes>[1];
        const qs = questions.filter((q) => q.moduleId === m.id);
        const cat = m.categoryId ? categories.get(m.categoryId) : undefined;
        const video = ls.map((l) => l.video as VideoInfo | null).find((v) => v?.thumbnailUrl);
        const mine = mineBy.get(m.id);
        const rated = feedback.filter((f) => f.moduleId === m.id);
        const sees = managedIds.has(m.id) && (c.manager || canEdit(c, m));
        const rows = sees ? assigned.filter((a) => a.moduleId === m.id && inScope(c, a.workspaceNodeId)) : [];
        return {
          moduleId: m.id,
          number: learningModuleNumber(m.number),
          title: m.title,
          subject: m.subject ?? null,
          description: m.description ?? null,
          category: cat ? { id: cat.id, name: cat.name, color: cat.color } : null,
          level: m.level as LearningLevel,
          materialType: materialType(ls),
          status: m.status as LearningModuleStatus,
          visibility: m.visibility as LearningVisibility,
          estimatedMinutes: moduleMinutes(m, ls, qs.length),
          lessons: ls.length,
          questions: qs.length,
          totalMarks: r1(qs.reduce((s, q) => s + q.marks, 0)),
          thumbnailUrl: video?.thumbnailUrl ?? null,
          ownerWorkspace: ownerName(c, m.ownerNodeId),
          createdBy: people.get(m.createdById)?.name ?? null,
          updatedAt: m.updatedAt.toISOString(),
          canEdit: canEdit(c, m),
          canAssign: c.manager && m.status === 'PUBLISHED' && managedIds.has(m.id),
          canTake: (!!mine && m.status !== 'DRAFT') || (m.status === 'PUBLISHED' && m.visibility === 'OPEN'),
          mine: mine ? { status: mine.status as LearningAssignmentStatus, progress: mine.progress, bestScore: mine.bestScore ?? null } : null,
          stats: sees ? { assigned: rows.length, attempted: rows.filter((a) => a.attemptsUsed > 0).length, passed: rows.filter((a) => a.status === 'COMPLETED').length } : null,
          rating: { average: avg(rated.map((f) => f.rating)), count: rated.length },
        };
      });
      const byId = new Map(courses.map((x) => [x.moduleId, x]));
      const creators = await peopleById(tx, c, playlists.map((p) => p.createdById));
      return {
        courses,
        playlists: playlists.map((p) => this.playlistView(c, p, byId, creators)).filter((p) => p.courses.length > 0 || p.canEdit),
        canCreate: c.author,
        canManage: c.manager || c.author,
      };
    });
  }

  private playlistView(c: LearningCaller, p: PlaylistRec, courses: Map<string, LibraryCourse>, people: Map<string, { name: string }>): PlaylistView {
    // A course the caller cannot see (a draft of someone else's, say) is left out of their view of the playlist.
    const list = p.moduleIds.map((id) => courses.get(id)).filter((x): x is LibraryCourse => !!x);
    return {
      id: p.id,
      title: p.title,
      description: p.description ?? null,
      color: p.color,
      courses: list.map((x) => ({ moduleId: x.moduleId, number: x.number, title: x.title, status: x.status, estimatedMinutes: x.estimatedMinutes, mine: x.mine ? { status: x.mine.status, progress: x.mine.progress } : null })),
      totalMinutes: list.reduce((s, x) => s + x.estimatedMinutes, 0),
      ownerWorkspace: ownerName(c, p.ownerNodeId ?? null),
      createdBy: people.get(p.createdById)?.name ?? null,
      updatedAt: p.updatedAt.toISOString(),
      canEdit: playlistEditable(c, p),
      completed: list.filter((x) => x.mine?.status === 'COMPLETED').length,
    };
  }

  // ───────────── Playlists ─────────────

  private async checkCourses(tx: TenantTx, c: LearningCaller, ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    const found = await tx.learningModule.findMany({ where: { AND: [{ id: { in: unique } }, manageableModules(c)] }, select: { id: true } });
    if (found.length !== unique.length) throw new BadRequestException({ code: 'LEARNING_PLAYLIST_COURSE_UNKNOWN', message: 'One of the chosen courses is not one you can add. Reload and choose again.' });
    return unique;
  }

  /** A playlist as the library shows it to the caller (after it is saved). */
  private async playlistOut(auth: AuthContext, id: string): Promise<PlaylistView> {
    const p = (await this.library(auth)).playlists.find((x) => x.id === id);
    if (!p) throw notFound('Playlist');
    return p;
  }

  async createPlaylist(auth: AuthContext, input: PlaylistInput, meta: RequestMeta): Promise<PlaylistView> {
    const id = await this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertAuthor(c);
      const moduleIds = await this.checkCourses(tx, c, input.moduleIds);
      const p = await tx.learningPlaylist.create({
        data: { tenantId: auth.tenantId, title: input.title, description: input.description || null, color: input.color ?? PLAYLIST_COLORS[0], moduleIds, ownerNodeId: c.nodeId, createdById: auth.userId },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.playlist_created', entityType: 'learning_playlist', entityId: p.id, metadata: { title: p.title, courses: moduleIds.length }, meta });
      return p.id;
    });
    return this.playlistOut(auth, id);
  }

  async updatePlaylist(auth: AuthContext, id: string, input: PlaylistUpdate, meta: RequestMeta): Promise<PlaylistView> {
    await this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const p = await this.editablePlaylist(tx, c, id);
      const moduleIds = input.moduleIds ? await this.checkCourses(tx, c, input.moduleIds) : undefined;
      await tx.learningPlaylist.update({
        where: { id: p.id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description || null } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(moduleIds ? { moduleIds } : {}),
        },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.playlist_updated', entityType: 'learning_playlist', entityId: p.id, metadata: { changed: Object.keys(input) }, meta });
    });
    return this.playlistOut(auth, id);
  }

  removePlaylist(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const p = await this.editablePlaylist(tx, c, id);
      await tx.learningPlaylist.delete({ where: { id: p.id } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.playlist_deleted', entityType: 'learning_playlist', entityId: p.id, metadata: { title: p.title }, meta });
    });
  }

  private async editablePlaylist(tx: TenantTx, c: LearningCaller, id: string): Promise<PlaylistRec> {
    const p = await tx.learningPlaylist.findFirst({ where: { id, tenantId: c.auth.tenantId } });
    if (!p) throw notFound('Playlist');
    if (!playlistEditable(c, p)) throw new ForbiddenException({ code: 'LEARNING_EDIT_FORBIDDEN', message: 'Only the workspace that made this playlist can change it.' });
    return p;
  }

  /** Sends every published course of a playlist to the chosen people, as sending each course would. */
  async assignPlaylist(auth: AuthContext, id: string, input: AssignPlaylistInput, meta: RequestMeta): Promise<{ courses: number; assigned: number; already: number; skipped: string[] }> {
    const courses = await this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertManager(c);
      const p = await tx.learningPlaylist.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!p) throw notFound('Playlist');
      const found = await tx.learningModule.findMany({ where: { AND: [{ id: { in: p.moduleIds } }, manageableModules(c)] }, select: { id: true, title: true, status: true } });
      return p.moduleIds.map((mid) => found.find((m) => m.id === mid)).filter((m): m is { id: string; title: string; status: string } => !!m);
    });
    const ready = courses.filter((m) => m.status === 'PUBLISHED');
    if (!ready.length) throw new BadRequestException({ code: 'LEARNING_NOT_PUBLISHED', message: 'Publish at least one course of the playlist before sending it.' });
    let assigned = 0;
    let already = 0;
    for (const m of ready) {
      const out = await this.manage.assign(auth, m.id, { userIds: input.userIds, ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}), ...(input.mandatory !== undefined ? { mandatory: input.mandatory } : {}), ...(input.note ? { note: input.note } : {}) }, meta);
      assigned += out.assigned;
      already += out.already;
    }
    return { courses: ready.length, assigned, already, skipped: courses.filter((m) => m.status !== 'PUBLISHED').map((m) => m.title) };
  }

  // ───────────── A course's progress ─────────────

  progress(auth: AuthContext, moduleId: string): Promise<CourseProgressView> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const m = await moduleForManager(tx, c, moduleId);
      if (!c.manager && !canEdit(c, m)) throw new ForbiddenException({ code: 'LEARNING_MANAGER_ONLY', message: 'Only the Super Workspace and managers can see other people’s learning.' });
      const tenantId = auth.tenantId;
      const rows = (await tx.learningAssignment.findMany({ where: { tenantId, moduleId, removedAt: null }, orderBy: { assignedAt: 'desc' }, take: 5000 })).filter((a) => inScope(c, a.workspaceNodeId));
      const userIds = rows.map((a) => a.userId);
      const [questions, attempts, notes, feedback] = await Promise.all([
        tx.learningQuestion.findMany({ where: { tenantId, moduleId, approved: true }, select: { marks: true } }),
        tx.learningAttempt.findMany({ where: { tenantId, moduleId, userId: { in: userIds }, status: 'MARKED' }, select: { userId: true, score: true, maxScore: true } }),
        tx.learningNote.findMany({ where: { tenantId, moduleId, userId: { in: userIds } }, select: { userId: true } }),
        tx.learningFeedback.findMany({ where: { tenantId, moduleId }, orderBy: { updatedAt: 'desc' } }),
      ]);
      const people = await peopleById(tx, c, [...userIds, ...feedback.map((f) => f.userId)]);
      const totalMarks = r1(questions.reduce((s, q) => s + q.marks, 0));
      const now = new Date();
      const out: CourseProgressRow[] = rows.map((a) => {
        const p = people.get(a.userId);
        const mine = attempts.filter((t) => t.userId === a.userId && typeof t.score === 'number');
        const best = mine.length ? Math.max(...mine.map((t) => t.score!)) : null;
        const fb = feedback.find((f) => f.userId === a.userId);
        return {
          assignmentId: a.id,
          user: { id: a.userId, name: p?.name ?? 'Former member', workspace: p?.workspace ?? null, level: p?.level ?? 'EXECUTIVE' },
          status: a.status as LearningAssignmentStatus,
          overdue: isOverdue(a, now),
          progress: a.progress,
          attemptsUsed: a.attemptsUsed,
          attemptsAllowed: attemptsAllowed(m, a),
          bestMarks: best === null ? null : r1(best),
          bestScore: a.bestScore ?? null,
          lastScore: a.lastScore ?? null,
          maxMarks: mine[0]?.maxScore ?? totalMarks,
          passed: a.passed ?? null,
          assignedAt: a.assignedAt.toISOString(),
          completedAt: a.completedAt?.toISOString() ?? null,
          minutesSpent: Math.round(a.secondsSpent / 60),
          notes: notes.filter((n) => n.userId === a.userId).length,
          feedback: fb ? { rating: fb.rating, comment: fb.comment ?? null } : null,
        };
      });
      const count = (s: LearningAssignmentStatus) => out.filter((r) => r.status === s).length;
      // People outside the caller's part of the organisation are left out of the feedback too.
      const seen = feedback.filter((f) => c.scope === null || inScope(c, people.get(f.userId)?.nodeId ?? null));
      return {
        moduleId: m.id,
        title: m.title,
        totalMarks,
        passMark: m.passMarks ? `${r1(m.passMarks)} of ${totalMarks} marks` : `${m.passingScore}%`,
        summary: {
          assigned: out.length,
          notStarted: count('NOT_STARTED'),
          inProgress: count('IN_PROGRESS'),
          awaitingMarking: count('AWAITING_MARKING'),
          failed: count('FAILED'),
          passed: count('COMPLETED'),
          attempted: out.filter((r) => r.attemptsUsed > 0).length,
          overdue: out.filter((r) => r.overdue).length,
        },
        rows: out,
        feedback: {
          average: avg(seen.map((f) => f.rating)),
          count: seen.length,
          items: seen.slice(0, 200).map((f) => ({ user: people.get(f.userId)?.name ?? 'Former member', rating: f.rating, comment: f.comment ?? null, at: f.updatedAt.toISOString() })),
        },
      };
    });
  }

  // ───────────── Feedback ─────────────

  saveFeedback(auth: AuthContext, moduleId: string, input: LearningFeedbackInput, meta: RequestMeta): Promise<LearningFeedbackView> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const m = await tx.learningModule.findFirst({ where: { id: moduleId, tenantId: auth.tenantId } });
      if (!m) throw notFound();
      const a = await tx.learningAssignment.findFirst({ where: { tenantId: auth.tenantId, moduleId, userId: auth.userId, removedAt: null } });
      const reachable = (a && m.status !== 'DRAFT') || (m.status === 'PUBLISHED' && m.visibility === 'OPEN' && openModuleReaches(c.org, m.ownerNodeId, c.nodeId));
      if (!reachable) throw notFound();
      const before = await tx.learningFeedback.findUnique({ where: { moduleId_userId: { moduleId, userId: auth.userId } } });
      const f = await tx.learningFeedback.upsert({
        where: { moduleId_userId: { moduleId, userId: auth.userId } },
        create: { tenantId: auth.tenantId, moduleId, userId: auth.userId, rating: input.rating, comment: input.comment || null },
        update: { rating: input.rating, comment: input.comment || null },
      });
      const to = [m.responsibleUserId ?? m.createdById].filter((id) => id && id !== auth.userId);
      if (to.length && !before) {
        await this.notifications.send(tx, auth.tenantId, to, {
          type: 'learning.feedback',
          title: 'New feedback on a course',
          body: `${m.title}: ${'★'.repeat(input.rating)}${'☆'.repeat(5 - input.rating)}${input.comment ? ` · ${input.comment.slice(0, 140)}` : ''}`,
          link: `/app/learning/manage/${moduleId}?step=progress`,
          eventId: `learning.feedback:${moduleId}:${auth.userId}`,
          senderId: auth.userId,
          priority: 'LOW',
        });
      }
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.feedback_saved', entityType: 'learning_module', entityId: moduleId, metadata: { rating: input.rating }, meta });
      return { rating: f.rating, comment: f.comment ?? null, updatedAt: f.updatedAt.toISOString() };
    });
  }

  // ───────────── Notes ─────────────

  /** Whose notes the caller may read: their own, or (managers and the Super Workspace) a person they look after. */
  private async notesOf(tx: TenantTx, c: LearningCaller, moduleId: string, userId: string | undefined): Promise<{ m: ModuleRec; user: { id: string; name: string } }> {
    const me = c.auth.userId;
    const who = userId ?? me;
    let m: ModuleRec | null;
    if (who === me) {
      m = await tx.learningModule.findFirst({ where: { id: moduleId, tenantId: c.auth.tenantId } });
      if (!m) throw notFound();
    } else {
      assertManager(c);
      m = await moduleForManager(tx, c, moduleId);
      const a = await tx.learningAssignment.findFirst({ where: { tenantId: c.auth.tenantId, moduleId, userId: who } });
      if (!a || !inScope(c, a.workspaceNodeId)) throw notFound('Person');
    }
    const person = (await peopleById(tx, c, [who])).get(who);
    return { m, user: { id: who, name: person?.name ?? 'Former member' } };
  }

  notes(auth: AuthContext, moduleId: string, userId?: string): Promise<{ user: { id: string; name: string }; notes: LearningNoteRow[] }> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const { m, user } = await this.notesOf(tx, c, moduleId, userId);
      return { user, notes: await this.noteRows(tx, auth.tenantId, m.id, user.id) };
    });
  }

  private async noteRows(tx: TenantTx, tenantId: string, moduleId: string, userId: string): Promise<LearningNoteRow[]> {
    const [notes, lessons] = await Promise.all([
      tx.learningNote.findMany({ where: { tenantId, userId, moduleId }, orderBy: { createdAt: 'asc' }, take: 2000 }),
      tx.learningLesson.findMany({ where: { tenantId, moduleId }, select: { id: true, title: true } }),
    ]);
    const nameOf = new Map(lessons.map((l) => [l.id, l.title]));
    return notes.map((n) => ({ id: n.id, lessonId: n.lessonId ?? null, lessonTitle: n.lessonId ? (nameOf.get(n.lessonId) ?? null) : null, body: n.body ?? null, bookmark: n.bookmark, positionSeconds: n.positionSeconds ?? null, createdAt: n.createdAt.toISOString() }));
  }

  /** The notes as a Word document, a text file or a PDF. */
  exportNotes(auth: AuthContext, moduleId: string, format: NoteExportFormat, userId?: string): Promise<{ filename: string; contentType: string; body: Buffer }> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const { m, user } = await this.notesOf(tx, c, moduleId, userId);
      const doc: NotesDocument = { title: m.title, number: learningModuleNumber(m.number), person: user.name, exportedAt: new Date(), notes: await this.noteRows(tx, auth.tenantId, m.id, user.id) };
      const body = await renderNotes(doc, format);
      const base = `${learningModuleNumber(m.number)} notes ${user.name}`.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-');
      const contentType = format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : format === 'pdf' ? 'application/pdf' : 'text/plain; charset=utf-8';
      return { filename: `${base || 'notes'}.${format}`, contentType, body };
    });
  }

  // ───────────── Dashboard ─────────────

  dashboard(auth: AuthContext): Promise<LearningDashboardView> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      const tenantId = auth.tenantId;
      const now = new Date();
      const mineRows = await tx.learningAssignment.findMany({ where: { tenantId, userId: auth.userId, removedAt: null }, orderBy: { assignedAt: 'desc' }, take: 500 });
      const sentRows = c.manager ? await tx.learningAssignment.findMany({ where: { tenantId, assignedById: auth.userId, removedAt: null, userId: { not: auth.userId } }, orderBy: { assignedAt: 'desc' }, take: 5000 }) : [];
      const modules = await tx.learningModule.findMany({ where: { tenantId, id: { in: [...new Set([...mineRows, ...sentRows].map((a) => a.moduleId))] } }, select: { id: true, title: true, status: true } });
      const title = new Map(modules.filter((m) => m.status !== 'DRAFT').map((m) => [m.id, m.title]));
      const todo = mineRows
        .filter((a) => a.status !== 'COMPLETED' && title.has(a.moduleId))
        .sort((x, y) => (x.dueAt?.getTime() ?? Infinity) - (y.dueAt?.getTime() ?? Infinity) || y.assignedAt.getTime() - x.assignedAt.getTime());
      const sent = new Map<string, { moduleId: string; title: string; assigned: number; completed: number; inProgress: number; overdue: number }>();
      for (const a of sentRows) {
        if (!title.has(a.moduleId)) continue;
        const row = sent.get(a.moduleId) ?? { moduleId: a.moduleId, title: title.get(a.moduleId)!, assigned: 0, completed: 0, inProgress: 0, overdue: 0 };
        row.assigned++;
        if (a.status === 'COMPLETED') row.completed++;
        else if (a.status !== 'NOT_STARTED') row.inProgress++;
        if (isOverdue(a, now)) row.overdue++;
        sent.set(a.moduleId, row);
      }
      return {
        mine: todo.slice(0, 6).map((a) => ({ moduleId: a.moduleId, title: title.get(a.moduleId)!, status: a.status as LearningAssignmentStatus, progress: a.progress, dueAt: a.dueAt?.toISOString() ?? null, overdue: isOverdue(a, now) })),
        sent: [...sent.values()].slice(0, 6),
        counts: { assignedToMe: mineRows.filter((a) => title.has(a.moduleId)).length, doneByMe: mineRows.filter((a) => a.status === 'COMPLETED' && title.has(a.moduleId)).length },
      };
    });
  }
}

function ownerName(c: LearningCaller, ownerNodeId: string | null): string | null {
  if (!ownerNodeId) return 'Super Workspace';
  return c.org.byId.get(ownerNodeId)?.node.name ?? null;
}

function playlistEditable(c: LearningCaller, p: { ownerNodeId: string | null }): boolean {
  if (!c.author) return false;
  return c.level === 'SUPER' || (p.ownerNodeId ?? null) === c.nodeId;
}
