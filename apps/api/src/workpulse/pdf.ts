import PDFDocument from 'pdfkit';
import { type PulseCounts, type StaffCard, WORK_NOTE_SECTION_LABEL, WORK_NOTE_SECTIONS, WORK_REPORT_STATUS_LABEL, type WorkActivityRow, type WorkCommentKind, type WorkReportDetail } from '@dealflow/types';
import { inLanguage, requestLanguage, requestLocale, localize, tr } from '../common/request-language';
import { hasArabic, PdfText } from '../commercial/pdf-text';

/*
 * The WorkPulse report PDF (ADR 0126): "SampForce – Employee Daily Work Status Report" for one day, a week, a month or
 * any range, for one person or a team. A cover band with the organisation's logo, the person's details, summary tiles,
 * then every day: notes by section, each activity with its timings, meeting, call and follow-up details, the
 * reviewers' comments and the submission times. Words are in the reader's language (right to left for Arabic).
 */

export interface PdfInput {
  orgName: string;
  logo: { data: Buffer; contentType: string } | null;
  from: string;
  to: string;
  person: StaffCard | null;
  reports: WorkReportDetail[];
  totals: PulseCounts;
  generatedBy: string;
  timeZone: string;
}

type Doc = InstanceType<typeof PDFDocument>;
const RED = '#991b1b';
const RED_DARK = '#7f1d1d';
const INK = '#111827';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';
const SOFT = '#fef2f2';

export function renderWorkPulsePdf(input: PdfInput): Promise<Buffer> {
  return inLanguage(requestLanguage(), () => draw(input));
}

/** Text the built-in fonts can draw: typographic dashes and quotes become plain ones. */
const plain = (s: string) => s.replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...');

function fmtDay(day: string, opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }): string {
  return new Intl.DateTimeFormat(requestLocale(), { ...opts, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

function fmtTime(iso: string | null, tz: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(requestLocale(), { timeZone: tz, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

function draw(input: PdfInput): Promise<Buffer> {
  const rtl = requestLanguage() === 'ar';
  const unicode = rtl || hasArabic(JSON.stringify([input.orgName, input.person, input.reports.map((r) => [r.notes, r.activities, r.comments, r.header.person.name])]));
  const title = tr('Employee Daily Work Status Report');
  const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 56, left: 48, right: 48 }, bufferPages: true, lang: requestLanguage(), info: { Title: plain(`SampForce - ${title}`), Author: plain(input.orgName), Creator: 'SampForce WorkPulse' } });
  const chunks: Buffer[] = [];
  doc.on('data', (b: Buffer) => chunks.push(b));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const w = new PdfText(doc, { rtl, unicode, family: 'sans' });
  const say = (s: string) => (unicode ? s : plain(s));
  const W = doc.page.width;
  const L = 48;
  const CW = W - 96;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const need = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };

  // ── Cover band ──
  doc.rect(0, 0, W, 150).fill(RED_DARK);
  doc.save();
  doc.rect(0, 120, W, 30).fill(RED);
  doc.circle(W - 40, -10, 90).fillOpacity(0.08).fill('#ffffff');
  doc.circle(60, 160, 70).fillOpacity(0.06).fill('#ffffff');
  doc.restore();
  doc.fillOpacity(1);
  let logoDrawn = false;
  if (input.logo && /^image\/(png|jpe?g)$/.test(input.logo.contentType)) {
    try {
      doc.roundedRect(w.x(W - 48 - 84, 84), 28, 84, 84, 12).fill('#ffffff');
      doc.image(input.logo.data, w.x(W - 48 - 78, 72), 34, { fit: [72, 72], align: 'center', valign: 'center' });
      logoDrawn = true;
    } catch {
      logoDrawn = false;
    }
  }
  const bandW = logoDrawn ? CW - 100 : CW;
  doc.fillColor('#fecaca').fontSize(10);
  w.text(say('SAMPFORCE · WORKPULSE'), L, 34, { bold: true, width: bandW });
  doc.fillColor('#ffffff').fontSize(21);
  w.text(say(title), L, 50, { bold: true, width: bandW });
  doc.fillColor('#fee2e2').fontSize(11);
  w.text(say(input.orgName), L, 80, { bold: false, width: bandW });
  const range = input.from === input.to ? fmtDay(input.from) : `${fmtDay(input.from, { day: '2-digit', month: 'short', year: 'numeric' })} – ${fmtDay(input.to, { day: '2-digit', month: 'short', year: 'numeric' })}`;
  doc.fillColor('#ffffff').fontSize(10.5);
  w.text(say(range), L, 127, { bold: true, width: CW });

  // ── Person card ──
  doc.y = 168;
  const p = input.person;
  const fields: [string, string][] = p
    ? [
        [tr('Employee Name'), p.name],
        [tr('Employee ID'), p.employeeCode ?? '—'],
        [tr('Department'), p.department ?? '—'],
        [tr('Designation'), p.designation ?? '—'],
        [tr('Reporting Manager'), p.managers.map((m) => m.name).join(', ') || '—'],
        [tr('Selected Date Range'), range],
      ]
    : [
        [tr('People'), String(new Set(input.reports.map((r) => r.header.person.id)).size)],
        [tr('Selected Date Range'), range],
      ];
  fields.push([tr('Generated by'), `${input.generatedBy} · ${fmtTime(new Date().toISOString(), input.timeZone)}`]);
  const rows = Math.ceil(fields.length / 2);
  const cardH = 18 + rows * 34;
  doc.roundedRect(L, doc.y, CW, cardH, 10).fillAndStroke('#ffffff', LINE);
  const top = doc.y + 12;
  fields.forEach(([k, v], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = L + 14 + col * (CW / 2);
    const y = top + row * 34;
    doc.fillColor(MUTED).fontSize(8.5);
    w.text(say(k.toUpperCase()), x, y, { bold: true, width: CW / 2 - 24 });
    doc.fillColor(INK).fontSize(11);
    w.text(say(v), x, y + 11, { bold: false, width: CW / 2 - 24 });
  });
  doc.y = top - 12 + cardH + 14;

  // ── Summary tiles ──
  const t = input.totals;
  const tiles: [string, number, string][] = [
    [tr('Reports'), input.reports.length, '#991b1b'],
    [tr('Activities'), t.activities, '#b45309'],
    [tr('Calls'), t.calls, '#dc2626'],
    [tr('Meetings'), t.meetings, '#7c3aed'],
    [tr('Off-site'), t.offsite, '#16a34a'],
    [tr('Follow-ups'), t.followUps, '#0284c7'],
  ];
  const tw = (CW - 5 * 8) / 6;
  const ty = doc.y;
  tiles.forEach(([label, n, colour], i) => {
    const x = w.x(L + i * (tw + 8), tw);
    doc.roundedRect(x, ty, tw, 54, 8).fill(colour);
    doc.fillColor('#ffffff').fontSize(18);
    w.text(String(n), L + i * (tw + 8), ty + 9, { bold: true, width: tw, align: 'center' });
    doc.fillColor('#ffffff').fontSize(8);
    w.text(say(label), L + i * (tw + 8), ty + 34, { bold: false, width: tw, align: 'center' });
  });
  doc.y = ty + 70;

  if (!input.reports.length) {
    doc.fillColor(MUTED).fontSize(11);
    w.text(say(tr('No daily work status was submitted in this period.')), L, doc.y, { width: CW, align: 'center' });
  }

  // ── Every day ──
  for (const r of input.reports) {
    need(90);
    const y0 = doc.y;
    doc.roundedRect(L, y0, CW, 30, 8).fill(SOFT);
    doc.rect(w.x(L, 5), y0, 5, 30).fill(RED);
    doc.fillColor(RED_DARK).fontSize(12);
    const head = input.person ? fmtDay(r.header.day) : `${fmtDay(r.header.day)} · ${r.header.person.name}`;
    w.text(say(head), L + 14, y0 + 9, { bold: true, width: CW - 270 });
    doc.fillColor(MUTED).fontSize(9);
    w.text(say(`${tr(WORK_REPORT_STATUS_LABEL[r.status])} · ${tr('Submitted')}: ${fmtTime(r.firstSubmittedAt, input.timeZone)}${r.version > 1 ? ` · ${tr('Version {n}', { n: r.version })}` : ''}`), L + CW - 256, y0 + 10, { bold: false, width: 246, align: 'right' });
    doc.y = y0 + 40;

    // Counts line
    doc.fillColor(INK).fontSize(9.5);
    const c = r.counts;
    w.text(say(`${tr('Activities')}: ${c.activities}   ${tr('Calls')}: ${c.calls}   ${tr('Meetings')}: ${c.meetings}   ${tr('Off-site')}: ${c.offsite}   ${tr('Follow-ups')}: ${c.followUps}   ${tr('Pending')}: ${c.pending}`), L, doc.y, { bold: false, width: CW });
    doc.moveDown(0.5);

    // Notes
    for (const s of WORK_NOTE_SECTIONS) {
      const v = r.notes[s];
      if (!v) continue;
      need(36);
      doc.fillColor(RED).fontSize(9.5);
      w.text(say(tr(WORK_NOTE_SECTION_LABEL[s])), L, doc.y, { bold: true, width: CW });
      doc.fillColor(INK).fontSize(10);
      w.text(say(v), L, doc.y + 1, { bold: false, width: CW });
      doc.moveDown(0.4);
    }

    // Activities
    if (r.activities.length) {
      need(30);
      doc.moveDown(0.2);
      doc.fillColor(INK).fontSize(10.5);
      w.text(say(tr('Activities')), L, doc.y, { bold: true, width: CW });
      doc.moveDown(0.2);
      for (const a of r.activities) activity(a);
    }

    // Comments
    const comments = r.comments.filter((x) => x.body || x.kind === 'REVIEWED');
    if (comments.length) {
      need(30);
      doc.fillColor(INK).fontSize(10.5);
      w.text(say(tr('Manager Comments')), L, doc.y + 4, { bold: true, width: CW });
      for (const cm of comments) {
        need(26);
        doc.fillColor(MUTED).fontSize(8.5);
        w.text(say(`${cm.author.name} · ${fmtTime(cm.createdAt, input.timeZone)} · ${tr(KIND_LABEL[cm.kind])}`), L + 8, doc.y + 2, { bold: true, width: CW - 8 });
        doc.fillColor(INK).fontSize(9.5);
        if (cm.body) w.text(say(cm.body), L + 8, doc.y, { bold: false, width: CW - 8 });
      }
    }
    // Submission timestamps
    doc.fillColor(MUTED).fontSize(8.5);
    need(18);
    const stamps = [
      `${tr('Created')}: ${fmtTime(r.header.createdAt, input.timeZone)}`,
      `${tr('Submitted')}: ${fmtTime(r.firstSubmittedAt, input.timeZone)}`,
      ...(r.version > 1 ? [`${tr('Last amended')}: ${fmtTime(r.submittedAt, input.timeZone)}`] : []),
      ...(r.reviewedAt ? [`${tr('Reviewed')}: ${fmtTime(r.reviewedAt, input.timeZone)}${r.reviewedBy ? ` (${r.reviewedBy.name})` : ''}`] : []),
    ];
    w.text(say(stamps.join('   ·   ')), L, doc.y + 6, { bold: false, width: CW });
    doc.moveDown(1.2);
  }

  function activity(a: WorkActivityRow) {
    const lines: string[] = [];
    const time = a.startTime ? `${a.startTime}${a.endTime ? ` – ${a.endTime}` : ''}` : tr('No time recorded');
    const kind = a.category.kind;
    if (a.company) lines.push(`${tr('Company')}: ${a.company.name}`);
    if (a.contact) lines.push(`${tr('Contact Person')}: ${a.contact.name}${a.contactNumber ? ` · ${a.contactNumber}` : ''}`);
    if ((kind === 'CALL' || kind === 'FOLLOW_UP') && a.durationMinutes !== null) lines.push(`${tr('Call Duration')}: ${tr('{n} min', { n: a.durationMinutes })}`);
    if (a.location || a.address) lines.push(`${tr('Location')}: ${[a.location, a.address].filter(Boolean).join(', ')}`);
    if (a.purpose) lines.push(`${tr('Purpose')}: ${a.purpose}`);
    if (a.description) lines.push(a.description);
    if (a.outcome) lines.push(`${tr('Outcome')}: ${a.outcome}`);
    if (a.followUpRequired || a.followUpDate) lines.push(`${tr('Next Follow-up')}: ${a.followUpDate ? fmtDay(a.followUpDate, { day: '2-digit', month: 'short', year: 'numeric' }) : tr('Required')}`);
    if (a.target) lines.push(`${tr('Linked target')}: ${a.target.label}${a.targetQuantity !== null ? ` · ${tr('Reported')}: ${a.targetQuantity}` : ''}`);
    if (a.remarks) lines.push(`${tr('Remarks')}: ${a.remarks}`);
    if (a.attachments.length) lines.push(`${tr('Attachments')}: ${a.attachments.map((f) => f.name).join(', ')}`);
    doc.fontSize(9.5).font('Helvetica');
    const body = lines.map(say).join('\n');
    const est = 34 + (body ? doc.heightOfString(body, { width: CW - 30 }) : 0);
    need(Math.min(est, 260));
    const y0 = doc.y + 4;
    doc.fillColor(INK).fontSize(10.5);
    w.text(say(a.title), L + 16, y0 + 6, { bold: true, width: CW - 140 });
    doc.fillColor(MUTED).fontSize(9);
    w.text(say(time), L + CW - 120, y0 + 7, { bold: false, width: 110, align: 'right' });
    doc.fillColor(a.category.colour).fontSize(8.5);
    w.text(say(localize(a.category.label).toUpperCase()), L + 16, doc.y + 1, { bold: true, width: CW - 30 });
    if (body) {
      doc.fillColor('#374151').fontSize(9.5);
      w.text(body, L + 16, doc.y + 2, { bold: false, width: CW - 30 });
    }
    const y1 = doc.y + 6;
    if (y1 > y0) {
      doc.rect(w.x(L, 4), y0, 4, y1 - y0).fill(a.category.colour);
      doc.moveTo(L + 16, y1).lineTo(L + CW, y1).lineWidth(0.5).strokeColor(LINE).stroke();
    }
    doc.y = y1 + 2;
  }

  // Footer on every page
  const range2 = doc.bufferedPageRange();
  for (let i = 0; i < range2.count; i++) {
    doc.switchToPage(range2.start + i);
    const fy = doc.page.height - 36;
    doc.save();
    doc.page.margins.bottom = 0;
    doc.moveTo(L, fy - 6).lineTo(W - L, fy - 6).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.fillColor(MUTED).fontSize(8);
    w.text(say(`SampForce WorkPulse · ${input.orgName}`), L, fy, { bold: false, width: CW / 2 });
    w.text(say(tr('Page {n} of {total}', { n: i + 1, total: range2.count })), L + CW / 2, fy, { bold: false, width: CW / 2, align: 'right' });
    doc.page.margins.bottom = 56;
    doc.restore();
  }
  w.end();
  return done;
}

const KIND_LABEL: Record<WorkCommentKind, string> = {
  COMMENT: 'Comment',
  CLARIFICATION_REQUEST: 'Clarification requested',
  CORRECTION_REQUEST: 'Correction requested',
  REPLY: 'Reply',
  AMENDMENT: 'Amendment',
  REVIEWED: 'Marked as reviewed',
};

export type { Doc };
