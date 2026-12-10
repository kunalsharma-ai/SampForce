import type { Prisma, TenantTx } from '@dealflow/database';
import {
  BUILT_IN_WORK_CATEGORIES,
  type PulseCategory,
  type PulseCounts,
  TARGET_METRIC_LABEL,
  type TargetMetric,
  type WorkActivityRow,
  type WorkAttachmentRow,
  type WorkNotes,
  WORK_NOTE_SECTIONS,
} from '@dealflow/types';
import { minutesBetween } from './schedule';

/** Shared readers for WorkPulse (ADR 0126): categories, activities as rows, and the counts on cards. */

export type ActivityRecord = Prisma.WorkActivityGetPayload<object>;
export type ReportRecord = Prisma.WorkReportGetPayload<object>;

/** The organisation's categories: the built-in ones with its changes, then its own, in order. */
export async function loadCategories(tx: TenantTx, tenantId: string): Promise<PulseCategory[]> {
  const rows = await tx.workPulseCategory.findMany({ where: { tenantId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  const changed = new Map(rows.filter((r) => r.builtIn).map((r) => [r.key, r]));
  const builtIn = BUILT_IN_WORK_CATEGORIES.map((b): PulseCategory => {
    const r = changed.get(b.key);
    return { ...b, label: r?.label || b.label, colour: r?.colour || b.colour, builtIn: true, hidden: r?.hidden ?? false };
  });
  const own = rows
    .filter((r) => !r.builtIn)
    .map((r): PulseCategory => ({ key: r.key, label: r.label, group: r.group as PulseCategory['group'], kind: r.kind as PulseCategory['kind'], colour: r.colour, builtIn: false, hidden: r.hidden }));
  return [...builtIn, ...own];
}

const UNKNOWN: PulseCategory = { key: 'other', label: 'Other', group: 'OTHER', kind: 'GENERAL', colour: '#71717a', builtIn: true, hidden: false };
export function categoryOf(cats: Map<string, PulseCategory>, key: string): PulseCategory {
  return cats.get(key) ?? { ...UNKNOWN, key, label: key };
}

export function emptyCounts(): PulseCounts {
  return { activities: 0, calls: 0, meetings: 0, offsite: 0, followUps: 0, emails: 0, pending: 0, minutesRecorded: 0 };
}

export function countActivities(list: Pick<ActivityRecord, 'categoryKey' | 'startTime' | 'endTime' | 'followUpRequired' | 'followUpDate'>[], cats: Map<string, PulseCategory>): PulseCounts {
  const n = emptyCounts();
  for (const a of list) {
    const kind = categoryOf(cats, a.categoryKey).kind;
    n.activities += 1;
    if (kind === 'CALL' || kind === 'FOLLOW_UP') n.calls += 1;
    if (kind === 'FOLLOW_UP') n.followUps += 1;
    if (kind === 'MEETING' || kind === 'OFFSITE') n.meetings += 1;
    if (kind === 'OFFSITE') n.offsite += 1;
    if (kind === 'EMAIL') n.emails += 1;
    if (a.followUpRequired) n.pending += 1;
    n.minutesRecorded += minutesBetween(a.startTime, a.endTime);
  }
  return n;
}

export function addCounts(a: PulseCounts, b: PulseCounts): PulseCounts {
  const out = { ...a };
  for (const k of Object.keys(out) as (keyof PulseCounts)[]) out[k] += b[k];
  return out;
}

export function notesOf(stored: unknown): WorkNotes {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const out: WorkNotes = {};
  for (const s of WORK_NOTE_SECTIONS) if (typeof raw[s] === 'string' && (raw[s] as string).trim()) out[s] = raw[s] as string;
  return out;
}

export function cleanNotes(notes: WorkNotes): WorkNotes {
  const out: WorkNotes = {};
  for (const s of WORK_NOTE_SECTIONS) {
    const v = notes[s]?.replace(/\r\n/g, '\n').trimEnd();
    if (v && v.trim()) out[s] = v;
  }
  return out;
}

/** A short extract of the notes for lists. */
export function summaryOf(notes: WorkNotes, activities: { title: string }[]): string {
  const first = WORK_NOTE_SECTIONS.map((s) => notes[s]).find((v) => v && v.trim());
  const text = first ?? activities.map((a) => a.title).join(' · ');
  return text.replace(/\s+/g, ' ').trim().slice(0, 220);
}

export function targetLabel(t: { metric: string; amount: number; startsAt: Date; endsAt: Date }): string {
  const label = TARGET_METRIC_LABEL[t.metric as TargetMetric] ?? t.metric;
  const last = new Date(t.endsAt.getTime() - 86_400_000).toISOString().slice(0, 10);
  return `${label}: ${t.amount} (${t.startsAt.toISOString().slice(0, 10)} – ${last})`;
}

/** Activities as rows, with their category, linked target, company/contact names and files (no bytes). */
export async function activityRows(tx: TenantTx, tenantId: string, list: ActivityRecord[], cats: Map<string, PulseCategory>): Promise<WorkActivityRow[]> {
  if (!list.length) return [];
  const ids = list.map((a) => a.id);
  const targetIds = [...new Set(list.map((a) => a.targetId).filter((x): x is string => !!x))];
  const companyIds = [...new Set(list.map((a) => a.companyId).filter((x): x is string => !!x))];
  const contactIds = [...new Set(list.map((a) => a.contactId).filter((x): x is string => !!x))];
  const [files, targets, companies, contacts] = await Promise.all([
    tx.workActivityFile.findMany({ where: { tenantId, activityId: { in: ids } }, select: { id: true, activityId: true, name: true, contentType: true, sizeBytes: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
    targetIds.length ? tx.workspaceTarget.findMany({ where: { tenantId, id: { in: targetIds } }, select: { id: true, metric: true, amount: true, startsAt: true, endsAt: true } }) : Promise.resolve([]),
    companyIds.length ? tx.company.findMany({ where: { tenantId, id: { in: companyIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    contactIds.length ? tx.contact.findMany({ where: { tenantId, id: { in: contactIds } }, select: { id: true, firstName: true, lastName: true } }) : Promise.resolve([]),
  ]);
  const filesOf = new Map<string, WorkAttachmentRow[]>();
  for (const f of files) filesOf.set(f.activityId, [...(filesOf.get(f.activityId) ?? []), { id: f.id, name: f.name, contentType: f.contentType, sizeBytes: f.sizeBytes, uploadedAt: f.createdAt.toISOString() }]);
  const targetOf = new Map(targets.map((t) => [t.id, { id: t.id, label: targetLabel(t) }]));
  const companyOf = new Map(companies.map((c) => [c.id, c.name]));
  const contactOf = new Map(contacts.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ')]));
  return list.map((a) => ({
    id: a.id,
    title: a.title,
    category: categoryOf(cats, a.categoryKey),
    description: a.description,
    startTime: a.startTime,
    endTime: a.endTime,
    activityDate: a.day,
    company: a.companyId || a.companyName ? { id: a.companyId, name: (a.companyId && companyOf.get(a.companyId)) || a.companyName || '—' } : null,
    contact: a.contactId || a.contactName ? { id: a.contactId, name: (a.contactId && contactOf.get(a.contactId)) || a.contactName || '—' } : null,
    contactNumber: a.contactNumber,
    location: a.location,
    address: a.address,
    purpose: a.purpose,
    outcome: a.outcome,
    durationMinutes: a.durationMinutes,
    followUpRequired: a.followUpRequired,
    followUpDate: a.followUpDate,
    remarks: a.remarks,
    target: a.targetId ? (targetOf.get(a.targetId) ?? null) : null,
    targetQuantity: a.targetQuantity,
    attachments: filesOf.get(a.id) ?? [],
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  }));
}

/** Activities in the order of the day: timed ones by start, then the rest as they were added. */
export function byTime<T extends { startTime: string | null; position?: number; createdAt: Date | string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    if (a.startTime && b.startTime) return a.startTime.localeCompare(b.startTime);
    if (a.startTime) return -1;
    if (b.startTime) return 1;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}
