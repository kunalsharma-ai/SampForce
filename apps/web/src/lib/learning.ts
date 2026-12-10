'use client';

import type {
  CertificateCandidate,
  CertificateEditInput,
  CertificateTemplateInput,
  CertificateTemplatesView,
  CertificateTemplateView,
  SignatureView,
  LearningBrand,
  AnswerInput,
  AssigneeOption,
  AssignmentRow,
  AttemptView,
  CertificateRow,
  CertificateVerification,
  CourseProgressView,
  LearningDashboardView,
  LearningFeedbackView,
  LearningLibraryView,
  LearningNoteRow,
  NoteExportFormat,
  PlaylistView,
  GenerateQuestionsInput,
  GenerateResult,
  LearningCategoryRow,
  LearningFileRef,
  LearningManageView,
  LearningModuleDetail,
  LearningSettingsView,
  MarkingDetail,
  MarkingRow,
  MyLearningView,
  PlayerView,
  QuestionInput,
  QuestionView,
  VideoInfo,
} from '@dealflow/types';
import { CONTENT_LANGUAGES, type ContentLanguage, type CourseTranslationInput, descriptionSummary, VIDEO_PROVIDER_LABEL } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { api, downloadFile } from './api';
import type { MessageKey } from './i18n';

/*
 * Learning & Development in the browser (ADR 0097). Everything is read from and saved to the API; the page never
 * decides a score, a pass or an attempt count.
 */

export const LEARNING_KEY = ['learning'] as const;

export function useMyLearning(filters: { categoryId?: string; from?: string; to?: string } = {}) {
  const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => !!v) as [string, string][]);
  return useQuery({ queryKey: [...LEARNING_KEY, 'me', q.toString()], queryFn: () => api<MyLearningView>(`/learning/me${q.size ? `?${q}` : ''}`) });
}

export function usePlayer(moduleId: string) {
  return useQuery({ queryKey: [...LEARNING_KEY, 'player', moduleId], queryFn: () => api<PlayerView>(`/learning/modules/${moduleId}/player`) });
}

export function useLessonText(moduleId: string, lessonId: string, enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'text', lessonId], queryFn: () => api<{ text: string | null; source: string | null; note: string | null }>(`/learning/modules/${moduleId}/lessons/${lessonId}/text`), staleTime: 300_000 });
}

/** One row of the learning report (and the Excel export). */
export interface LearningReportRow {
  assignment: AssignmentRow;
  employeeId: string;
  manager: string | null;
  category: string | null;
  startedAt: string | null;
  certificateNumber: string | null;
  certificateStatus: 'ISSUED' | 'REVOKED' | 'NOT_YET' | 'NOT_ELIGIBLE';
}

export function useLearningReport(query: Record<string, string>, enabled = true) {
  const q = new URLSearchParams(Object.entries(query).filter(([, v]) => !!v));
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'report', q.toString()], queryFn: () => api<LearningReportRow[]>(`/learning/reports${q.size ? `?${q}` : ''}`) });
}

export function useAttempt(attemptId: string, team = false) {
  return useQuery({ queryKey: [...LEARNING_KEY, 'attempt', attemptId], queryFn: () => api<AttemptView>(team ? `/learning/team-attempts/${attemptId}` : `/learning/attempts/${attemptId}`) });
}

export function useManage(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'manage'], queryFn: () => api<LearningManageView>('/learning/manage'), retry: false });
}

export function useModule(id: string) {
  return useQuery({ queryKey: [...LEARNING_KEY, 'module', id], queryFn: () => api<LearningModuleDetail>(`/learning/modules/${id}`) });
}

export function useModuleAssignments(id: string, enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'module', id, 'assignments'], queryFn: () => api<AssignmentRow[]>(`/learning/modules/${id}/assignments`) });
}

export function useAssignees(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'assignees'], queryFn: () => api<AssigneeOption[]>('/learning/assignees'), staleTime: 60_000 });
}

export function useCategories() {
  return useQuery({ queryKey: [...LEARNING_KEY, 'categories'], queryFn: () => api<LearningCategoryRow[]>('/learning/categories'), staleTime: 60_000 });
}

export function useLearningSettings() {
  return useQuery({ queryKey: [...LEARNING_KEY, 'settings'], queryFn: () => api<LearningSettingsView>('/learning/settings') });
}

/** How the organisation's certificates are branded (logo, name, colours from My Organization). */
export function useLearningBrand(enabled = true) {
  return useQuery({ queryKey: [...LEARNING_KEY, 'brand'], queryFn: () => api<LearningBrand>('/learning/brand'), enabled, staleTime: 60_000 });
}

export function useMarking(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'marking'], queryFn: () => api<MarkingRow[]>('/learning/marking') });
}

export function useMarkingDetail(id: string) {
  return useQuery({ queryKey: [...LEARNING_KEY, 'marking', id], queryFn: () => api<MarkingDetail>(`/learning/marking/${id}`) });
}

export function useTeamCertificates(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'certificates', 'team'], queryFn: () => api<CertificateRow[]>('/learning/certificates'), retry: false });
}

/** Certificate templates (ADR 0127): designs with their words, issuer, signatory, signature and audience. */
export function useCertificateTemplates(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'certificate-templates'], queryFn: () => api<CertificateTemplatesView>('/learning/certificate-templates'), retry: false });
}

/** People who passed a course and have no certificate for it yet: a certificate can be given by hand. */
export function useCertificateCandidates(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'certificates', 'candidates'], queryFn: () => api<CertificateCandidate[]>('/learning/certificates/candidates'), retry: false });
}

export function useBank(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'bank'], queryFn: () => api<QuestionView[]>('/learning/bank') });
}

export function verifyCertificate(code: string) {
  return api<CertificateVerification>(`/learning/verify/${encodeURIComponent(code)}`);
}

/** Every course the person can see, take or manage, with playlists (ADR 0109). */
export function useLibrary() {
  return useQuery({ queryKey: [...LEARNING_KEY, 'library'], queryFn: () => api<LearningLibraryView>('/learning/library') });
}

/** The dashboard card: what is assigned to me and what I sent to others. */
export function useLearningDashboard(enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'dashboard'], queryFn: () => api<LearningDashboardView>('/learning/dashboard'), staleTime: 30_000 });
}

/** Who attempted a course, their attempts, marks, notes and feedback. */
export function useCourseProgress(moduleId: string, enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'module', moduleId, 'progress'], queryFn: () => api<CourseProgressView>(`/learning/modules/${moduleId}/progress`), retry: false });
}

/** A person's notes on a course: the caller's own, or (for a manager) someone else's. */
export function useCourseNotes(moduleId: string, userId?: string, enabled = true) {
  return useQuery({ enabled, queryKey: [...LEARNING_KEY, 'notes', moduleId, userId ?? 'me'], queryFn: async () => (await api<{ user: { id: string; name: string }; notes: LearningNoteRow[] }>(`/learning/modules/${moduleId}/notes${userId ? `?userId=${userId}` : ''}`)).notes });
}

/** Downloads notes as a Word document, a text file or a PDF. */
export function downloadNotes(moduleId: string, format: NoteExportFormat, userId?: string) {
  const q = new URLSearchParams({ format, ...(userId ? { userId } : {}) });
  return downloadFile(`/learning/modules/${moduleId}/notes/export?${q}`, `notes.${format}`);
}

/** A mutation that saves the module and puts the fresh module in the cache. */
export function useModuleChange<I>(id: string, request: (input: I) => Promise<LearningModuleDetail | (GenerateResult & { module: LearningModuleDetail })>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (out) => {
      const m = 'module' in out ? out.module : out;
      qc.setQueryData([...LEARNING_KEY, 'module', id], m);
      void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'manage'] });
    },
  });
}

export const learningApi = {
  createModule: (input: object) => api<LearningModuleDetail>('/learning/modules', { method: 'POST', json: input }),
  updateModule: (id: string, input: object) => api<LearningModuleDetail>(`/learning/modules/${id}`, { method: 'PATCH', json: input }),
  publish: (id: string) => api<LearningModuleDetail>(`/learning/modules/${id}/publish`, { method: 'POST', json: {} }),
  archive: (id: string) => api<LearningModuleDetail>(`/learning/modules/${id}/archive`, { method: 'POST', json: {} }),
  removeModule: (id: string) => api<void>(`/learning/modules/${id}`, { method: 'DELETE' }),
  inspectVideo: (url: string) => api<VideoInfo>('/learning/video/inspect', { method: 'POST', json: { url } }),
  addLesson: (id: string, input: object) => api<LearningModuleDetail>(`/learning/modules/${id}/lessons`, { method: 'POST', json: input }),
  updateLesson: (id: string, lessonId: string, input: object) => api<LearningModuleDetail>(`/learning/modules/${id}/lessons/${lessonId}`, { method: 'PATCH', json: input }),
  removeLesson: (id: string, lessonId: string) => api<LearningModuleDetail>(`/learning/modules/${id}/lessons/${lessonId}`, { method: 'DELETE' }),
  reorderLessons: (id: string, ids: string[]) => api<LearningModuleDetail>(`/learning/modules/${id}/lesson-order`, { method: 'PUT', json: { ids } }),
  addQuestion: (id: string, input: object) => api<LearningModuleDetail>(`/learning/modules/${id}/questions`, { method: 'POST', json: input }),
  updateQuestion: (id: string, qid: string, input: object) => api<LearningModuleDetail>(`/learning/modules/${id}/questions/${qid}`, { method: 'PUT', json: input }),
  removeQuestion: (id: string, qid: string) => api<LearningModuleDetail>(`/learning/modules/${id}/questions/${qid}`, { method: 'DELETE' }),
  reorderQuestions: (id: string, ids: string[]) => api<LearningModuleDetail>(`/learning/modules/${id}/question-order`, { method: 'PUT', json: { ids } }),
  review: (id: string, ids: string[], approve: boolean) => api<LearningModuleDetail>(`/learning/modules/${id}/questions/review`, { method: 'POST', json: { ids, approve } }),
  setMarks: (id: string, input: { all?: number; each?: Record<string, number> }) => api<LearningModuleDetail>(`/learning/modules/${id}/question-marks`, { method: 'PUT', json: input }),
  importQuestions: (id: string, questions: QuestionInput[], replace: boolean) => api<LearningModuleDetail>(`/learning/modules/${id}/questions/import`, { method: 'POST', json: { questions, replace } }),
  tidyAssignment: (id: string, text: string) => api<{ text: string }>(`/learning/modules/${id}/assignment-ai`, { method: 'POST', json: { text } }),
  // Course languages (ADR 0114)
  saveTranslation: (id: string, lang: ContentLanguage, input: CourseTranslationInput) => api<LearningModuleDetail>(`/learning/modules/${id}/translations/${lang}`, { method: 'PUT', json: input }),
  removeTranslation: (id: string, lang: ContentLanguage) => api<LearningModuleDetail>(`/learning/modules/${id}/translations/${lang}`, { method: 'DELETE' }),
  translate: (id: string, from: ContentLanguage, to: ContentLanguage) => api<{ translation: CourseTranslationInput; translated: number; total: number }>(`/learning/modules/${id}/translate`, { method: 'POST', json: { from, to } }),
  generate: (id: string, input: GenerateQuestionsInput) => api<GenerateResult & { module: LearningModuleDetail }>(`/learning/modules/${id}/generate`, { method: 'POST', json: input }),
  saveToBank: (id: string, questionIds: string[]) => api<{ saved: number }>(`/learning/modules/${id}/bank`, { method: 'POST', json: { questionIds } }),
  copyFromBank: (id: string, questionIds: string[]) => api<LearningModuleDetail>(`/learning/modules/${id}/questions/from-bank`, { method: 'POST', json: { questionIds } }),
  assign: (id: string, input: object) => api<{ assigned: number; already: number; rows: AssignmentRow[] }>(`/learning/modules/${id}/assign`, { method: 'POST', json: input }),
  updateAssignment: (id: string, input: object) => api<AssignmentRow>(`/learning/assignments/${id}`, { method: 'PATCH', json: input }),
  removeAssignment: (id: string) => api<void>(`/learning/assignments/${id}`, { method: 'DELETE' }),
  enrol: (moduleId: string) => api<PlayerView>(`/learning/modules/${moduleId}/enrol`, { method: 'POST', json: {} }),
  progress: (moduleId: string, lessonId: string, input: { percent?: number; positionSeconds?: number; seconds?: number; done?: boolean }) =>
    api<{ progress: number; done: boolean; lessonsDone: number; lessons: number }>(`/learning/modules/${moduleId}/lessons/${lessonId}/progress`, { method: 'PUT', json: input }),
  addNote: (moduleId: string, input: object) => api<unknown>(`/learning/modules/${moduleId}/notes`, { method: 'POST', json: input }),
  removeNote: (id: string) => api<void>(`/learning/notes/${id}`, { method: 'DELETE' }),
  startAttempt: (moduleId: string) => api<AttemptView>(`/learning/modules/${moduleId}/attempts`, { method: 'POST', json: {} }),
  saveAnswers: (attemptId: string, answers: Record<string, AnswerInput>) => api<{ saved: number; savedAt: string }>(`/learning/attempts/${attemptId}/answers`, { method: 'PUT', json: { answers } }),
  submit: (attemptId: string, answers: Record<string, AnswerInput>) => api<AttemptView>(`/learning/attempts/${attemptId}/submit`, { method: 'POST', json: { answers } }),
  mark: (attemptId: string, input: object) => api<MarkingDetail>(`/learning/marking/${attemptId}`, { method: 'POST', json: input }),
  addCategory: (input: object) => api<LearningCategoryRow[]>('/learning/categories', { method: 'POST', json: input }),
  updateCategory: (id: string, input: object) => api<LearningCategoryRow[]>(`/learning/categories/${id}`, { method: 'PATCH', json: input }),
  removeCategory: (id: string) => api<LearningCategoryRow[]>(`/learning/categories/${id}`, { method: 'DELETE' }),
  saveSettings: (input: object) => api<LearningSettingsView>('/learning/settings', { method: 'PUT', json: input }),
  revokeCertificate: (id: string, revoked: boolean) => api<CertificateRow>(`/learning/certificates/${id}/revoke`, { method: 'POST', json: { revoked } }),
  removeFromBank: (id: string) => api<void>(`/learning/bank/${id}`, { method: 'DELETE' }),
  removeModules: (ids: string[]) => api<{ deleted: number; skipped: number }>('/learning/modules/bulk-delete', { method: 'POST', json: { ids } }),
  saveFeedback: (moduleId: string, input: { rating: number; comment: string | null }) => api<LearningFeedbackView>(`/learning/modules/${moduleId}/feedback`, { method: 'PUT', json: input }),
  createPlaylist: (input: { title: string; description?: string; color?: string; moduleIds: string[] }) => api<PlaylistView>('/learning/playlists', { method: 'POST', json: input }),
  updatePlaylist: (id: string, input: { title?: string; description?: string; color?: string; moduleIds?: string[] }) => api<PlaylistView>(`/learning/playlists/${id}`, { method: 'PATCH', json: input }),
  removePlaylist: (id: string) => api<void>(`/learning/playlists/${id}`, { method: 'DELETE' }),
  assignPlaylist: (id: string, input: { userIds: string[]; dueAt?: string; mandatory?: boolean; note?: string }) =>
    api<{ courses: number; assigned: number; already: number; skipped: string[] }>(`/learning/playlists/${id}/assign`, { method: 'POST', json: input }),
  certificate: (id: string) => api<CertificateRow & { verifyUrl: string }>(`/learning/certificates/${id}`),
  createTemplate: (input: CertificateTemplateInput) => api<CertificateTemplateView>('/learning/certificate-templates', { method: 'POST', json: input }),
  updateTemplate: (id: string, input: Partial<CertificateTemplateInput>) => api<CertificateTemplateView>(`/learning/certificate-templates/${id}`, { method: 'PATCH', json: input }),
  removeTemplate: (id: string) => api<void>(`/learning/certificate-templates/${id}`, { method: 'DELETE' }),
  uploadSignature: (dataUrl: string, source: 'DRAWN' | 'UPLOADED') => api<SignatureView>('/learning/signatures', { method: 'POST', json: { dataUrl, source } }),
  editCertificate: (id: string, input: CertificateEditInput) => api<CertificateRow>(`/learning/certificates/${id}`, { method: 'PATCH', json: input }),
  awardCertificate: (assignmentId: string, templateId: string | null) => api<CertificateRow>('/learning/certificates/award', { method: 'POST', json: { assignmentId, templateId } }),
};

/** A sample certificate of a template as a PDF. */
export const templateSampleUrl = (id: string) => `/api/v1/learning/certificate-templates/${id}/sample.pdf`;

/** Where a learning file is read from: shown in the page, or downloaded. */
export const fileUrl = (id: string, download = false) => `/api/v1/learning/files/${id}${download ? '?download=1' : ''}`;
export const certificatePdfUrl = (id: string, download = false) => `/api/v1/learning/certificates/${id}/pdf${download ? '?download=1' : ''}`;

/**
 * Uploads a file in parts (so a large video never travels in one request), reporting progress, and returns the
 * finished file. Parts are retried a few times when the connection drops.
 */
export async function uploadLearningFile(file: File, onProgress?: (fraction: number) => void, attemptId?: string): Promise<LearningFileRef> {
  const created = await api<{ id: string; parts: number; partBytes: number }>('/learning/files', { method: 'POST', json: { name: file.name, contentType: file.type || undefined, sizeBytes: file.size, ...(attemptId ? { attemptId } : {}) } });
  for (let i = 0; i < created.parts; i++) {
    const blob = file.slice(i * created.partBytes, (i + 1) * created.partBytes);
    let tries = 0;
    for (;;) {
      try {
        await api(`/learning/files/${created.id}/parts/${i}`, { method: 'PUT', body: blob, headers: { 'content-type': 'application/octet-stream' } });
        break;
      } catch (err) {
        if (++tries >= 3) throw err;
        await new Promise((r) => setTimeout(r, 800 * tries));
      }
    }
    onProgress?.((i + 1) / created.parts);
  }
  return api<LearningFileRef>(`/learning/files/${created.id}/complete`, { method: 'POST', json: {} });
}

export function minutesText(n: number, t: (s: MessageKey, v?: Record<string, string | number>) => string): string {
  if (n < 60) return t('{n} min', { n });
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? t('{h} h {m} min', { h, m }) : t('{h} h', { h });
}

/** "1:05" or "1:02:05" for a lesson moment. */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** Reads "5", "1:05", "01:02:05" or "2m 30s" as seconds; null when it is not a time. */
export function parseClock(text: string): number | null {
  const v = text.trim();
  if (!v) return null;
  const units = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?\s*(?:(\d+)\s*s(?:ec)?)?$/i.exec(v);
  if (units && (units[1] || units[2] || units[3])) return Number(units[1] ?? 0) * 3600 + Number(units[2] ?? 0) * 60 + Number(units[3] ?? 0);
  if (!/^\d{1,3}(:\d{1,2}){0,2}$/.test(v)) return null;
  const parts = v.split(':').map(Number);
  if (parts.slice(1).some((p) => p > 59)) return null;
  return parts.reduce((s, p) => s * 60 + p, 0);
}

/** "40 of 50 marks" or "80%": what it takes to pass. */
export function passMarkText(m: { passingScore: number; passMarks: number | null; totalMarks?: number; maxScore?: number }, t: (s: MessageKey, v?: Record<string, string | number>) => string): string {
  const total = m.totalMarks ?? m.maxScore;
  if (m.passMarks !== null && m.passMarks !== undefined) return total ? t('{pass} of {total} marks', { pass: round2(m.passMarks), total: round2(total) }) : t('{pass} marks', { pass: round2(m.passMarks) });
  return `${m.passingScore}%`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ───────────── Course languages (ADR 0114) ─────────────

const LANG_KEY = 'sampforce:learning-lang';

/**
 * The language a learner reads courses in, remembered on this device. A course without that language shows its own;
 * the choice is kept so the next course opens in it too.
 */
export function useCourseLanguage(languages: ContentLanguage[], base: ContentLanguage): [ContentLanguage, (l: ContentLanguage) => void] {
  const [wanted, setWanted] = useState<ContentLanguage | null>(null);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LANG_KEY);
      if (saved && (CONTENT_LANGUAGES as readonly string[]).includes(saved)) setWanted(saved as ContentLanguage);
    } catch {
      // Storage can be blocked; the course's own language is used.
    }
  }, []);
  const choose = useCallback((l: ContentLanguage) => {
    setWanted(l);
    try {
      window.localStorage.setItem(LANG_KEY, l);
    } catch {
      // Not remembered, but still switched.
    }
  }, []);
  return [wanted && languages.includes(wanted) ? wanted : base, choose];
}

/**
 * What a pasted link fills in on a lesson (ADR 0114): the title, the description as the lesson's "about", the
 * chapters from its timestamps, and where it comes from. Everything stays editable before it is saved.
 */
export function lessonFromVideo(info: VideoInfo): { title: string; comment: string; source: string; chapters: { seconds: number; title: string }[] } {
  const where = info.author && info.siteName && info.author !== info.siteName ? `${info.author} · ${info.siteName}` : (info.author ?? info.siteName ?? VIDEO_PROVIDER_LABEL[info.provider]);
  return {
    title: (info.title ?? '').slice(0, 160),
    comment: descriptionSummary(info.description, 2000) ?? '',
    source: `${where} · ${info.url}`.slice(0, 500),
    chapters: (info.chapters ?? []).slice(0, 50).map((c) => ({ seconds: c.seconds, title: c.title.slice(0, 160) })),
  };
}
