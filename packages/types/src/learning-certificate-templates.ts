import { z } from 'zod';
import { CERTIFICATE_TEMPLATES, type CertificateTemplate } from './learning';

/*
 * Certificate templates (ADR 0127). A template is one of the designs plus everything written on it: the title and
 * certificate type ("Certificate" "of Excellence"), the line above the name, the subject line under it, who issues it,
 * who signs it and their signature (drawn or uploaded), its colours, and whose certificates it is for (managers,
 * executives or everyone). A module can name the template it awards; otherwise the organisation's default for the
 * person's level is used. A certificate keeps the words and signature it was issued with, so changing a template
 * never rewrites certificates people already have; a certificate can be edited on its own.
 */

export const CERTIFICATE_AUDIENCES = ['EVERYONE', 'MANAGERS', 'EXECUTIVES'] as const;
export type CertificateAudience = (typeof CERTIFICATE_AUDIENCES)[number];
export const CERTIFICATE_AUDIENCE_LABEL: Record<CertificateAudience, string> = { EVERYONE: 'Everyone', MANAGERS: 'Managers', EXECUTIVES: 'Executives' };

/** Certificate types offered as suggestions; any wording may be typed instead. */
export const CERTIFICATE_TYPE_SUGGESTIONS = [
  'of Completion',
  'of Achievement',
  'of Excellence',
  'of Merit',
  'of Appreciation',
  'of Recognition',
  'of Participation',
  'of Proficiency',
  'of Leadership',
  'of Training',
] as const;

/** The standard wording: what certificates said before templates, and what a new template starts with. */
export const CERTIFICATE_WORDING = {
  title: 'Certificate',
  certificateType: 'of Completion',
  presentedLine: 'This certificate is proudly presented to',
  bodyLine: 'for successfully completing the learning module',
} as const;

/** Where each design shines, shown under it in the gallery. */
export const CERTIFICATE_DESIGN_NOTE: Record<CertificateTemplate, string> = {
  CLASSIC: 'Security-paper border in your colours, foil corners.',
  MODERN: 'Bold corner shapes and a dotted grid.',
  EXECUTIVE: 'Deep background, gold double frame.',
  ROYAL: 'A coloured side panel with the seal and logo.',
  MINIMAL: 'Clean, left-aligned and quiet.',
  AURORA: 'Soft glowing colour behind a white card.',
  RIBBON: 'A ribbon banner under the title.',
  GEOMETRIC: 'Triangles and hexagons, strong type.',
  ACADEMIC: 'Ivory parchment, ornate double border.',
  WAVE: 'Flowing waves across the top.',
  PRESTIGE: 'Black and gold, art-deco fans.',
  CORPORATE: 'A full-width header band with your name.',
};

const hex = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #2563eb');
const line = (max: number) => z.string().trim().max(max);

export const certificateTemplateInputSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the template a name').max(80),
    design: z.enum(CERTIFICATE_TEMPLATES),
    title: z.string().trim().min(2, 'Give the certificate a title').max(40),
    certificateType: line(60),
    presentedLine: line(120),
    bodyLine: line(160),
    /** Empty = the organisation's name. */
    issuerName: line(120).optional(),
    signatoryName: line(120).optional(),
    signatoryTitle: line(120).optional(),
    /** A signature from POST /learning/signatures, or null for none. */
    signatureId: z.string().uuid().nullable().optional(),
    /** Both null = My Organization's brand colours. */
    primaryColor: hex.nullable().optional(),
    secondaryColor: hex.nullable().optional(),
    awardTo: z.enum(CERTIFICATE_AUDIENCES).optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();
export type CertificateTemplateInput = z.infer<typeof certificateTemplateInputSchema>;
export const certificateTemplateUpdateSchema = certificateTemplateInputSchema.partial().strict().refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type CertificateTemplateUpdate = z.infer<typeof certificateTemplateUpdateSchema>;

/** A drawn or uploaded signature, as a data URL (PNG, JPEG or WebP). */
export const signatureInputSchema = z
  .object({
    dataUrl: z
      .string()
      .max(4_000_000, 'The signature image is too large: keep it under 3 MB')
      .regex(/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/, 'Upload a PNG, JPEG or WebP image'),
    source: z.enum(['DRAWN', 'UPLOADED']),
  })
  .strict();
export type SignatureInput = z.infer<typeof signatureInputSchema>;

/** Changing one certificate after it was issued (ADR 0127): its design, words, signatory or the name on it. */
export const certificateEditSchema = z
  .object({
    /** Take everything from this template (then the fields below, if given, on top). */
    templateId: z.string().uuid().optional(),
    design: z.enum(CERTIFICATE_TEMPLATES).optional(),
    title: z.string().trim().min(2).max(40).optional(),
    certificateType: line(60).optional(),
    presentedLine: line(120).optional(),
    bodyLine: line(160).optional(),
    recipientName: z.string().trim().min(2, 'Give the name on the certificate').max(120).optional(),
    issuerName: z.string().trim().min(2).max(120).optional(),
    signatoryName: line(120).optional(),
    signatoryTitle: line(120).optional(),
    signatureId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type CertificateEditInput = z.infer<typeof certificateEditSchema>;

/** Giving a certificate by hand to someone who passed a course (ADR 0127). */
export const certificateAwardSchema = z
  .object({
    assignmentId: z.string().uuid(),
    /** null or left out = the template the course names, else the default for the person. */
    templateId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type CertificateAwardInput = z.infer<typeof certificateAwardSchema>;

export interface CertificateTemplateView {
  id: string;
  name: string;
  design: CertificateTemplate;
  title: string;
  certificateType: string;
  presentedLine: string;
  bodyLine: string;
  /** As typed; null = the organisation's name. */
  issuerName: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
  signatureId: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
  awardTo: CertificateAudience;
  isDefault: boolean;
  /** Modules that award it. */
  modules: number;
  /** Certificates issued with it. */
  issued: number;
  createdAt: string;
  updatedAt: string;
}

export interface CertificateTemplatesView {
  templates: CertificateTemplateView[];
  /** The organisation's name, used when a template has no issuer of its own. */
  organisationName: string;
  /** Changes templates (the Super Workspace's learning administrators). */
  canEdit: boolean;
}

/** Someone who passed a course and has no certificate for it yet: a certificate can be given to them by hand. */
export interface CertificateCandidate {
  assignmentId: string;
  userId: string;
  name: string;
  workspace: string;
  level: 'SUPER' | 'MANAGER' | 'EXECUTIVE';
  moduleId: string;
  moduleTitle: string;
  score: number | null;
  completedAt: string | null;
}

export interface SignatureView {
  id: string;
  width: number;
  height: number;
}

/** Where the app loads a signature image from. */
export const signatureImageUrl = (id: string) => `/api/v1/learning/signatures/${id}`;
