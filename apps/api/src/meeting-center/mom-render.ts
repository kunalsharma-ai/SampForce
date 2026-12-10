import { existsSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import {
  MEETING_KIND_LABELS,
  MEETING_PARTICIPANT_ROLE_LABELS,
  MOM_ACTION_STATUS_LABELS,
  MOM_NEXT_STATUS_LABELS,
  MOM_SECTION_LABELS,
  MOM_SIDE_LABELS,
  type MeetingDetail,
  type MomContent,
  type MomSection,
  type MomStatus,
} from '@dealflow/types';
import { hasArabic, PdfText } from '../commercial/pdf-text';

/*
 * The Universal MOM as a document (ADR 0146): the same 11 sections for the PDF, the email and the preview. The client
 * version leaves out the call notes, the internal notes and the review marks; the internal version has them.
 */

export type MomVersion = 'client' | 'internal';

export interface MomDocument {
  organisation: string;
  meeting: MeetingDetail;
  content: MomContent;
  status: MomStatus;
  version: MomVersion;
  preparedBy: string | null;
}

/** One labelled value of the overview. */
export function overviewRows(d: MomDocument): [string, string][] {
  const m = d.meeting;
  const tz = m.timeZone;
  const start = new Date(m.startAt);
  const end = new Date(m.endAt);
  const minutes = Math.round((end.getTime() - start.getTime()) / 60_000);
  const length = minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;
  const date = start.toLocaleDateString('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const time = `${start.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' })} – ${end.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' })} (${tz})`;
  return [
    ['Company', m.company?.name ?? m.client?.companyName ?? '—'],
    ['Meeting title', m.title],
    ['Date', date],
    ['Time', time],
    ['Duration', length],
    ['Platform', m.platform === 'SAMPCONNECT' ? 'SampConnect' : (m.platformName ?? 'External')],
    ['Meeting type', MEETING_KIND_LABELS[m.meetingType] ?? m.meetingType],
    ['Organiser', m.owner?.name ?? '—'],
    ['Reference', m.referenceNo ?? '—'],
  ];
}

export function participantRows(d: MomDocument): [string, string, string, string][] {
  const ours = d.organisation;
  return d.meeting.participants.map((p) => [
    p.name,
    p.company ?? (p.role === 'internal' ? ours : (d.meeting.company?.name ?? d.meeting.client?.companyName ?? '—')),
    [p.designation, p.role !== 'client' ? MEETING_PARTICIPANT_ROLE_LABELS[p.role] : null].filter(Boolean).join(' · ') || '—',
    p.email ?? '—',
  ]);
}

const has = (s: string | null | undefined) => !!s && !!s.trim();
const fmtDay = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** The requirement fields that have text, labelled. */
export function requirementRows(c: MomContent): [string, string][] {
  const r = c.requirements;
  return (
    [
      ['Client requirements', r.clientRequirements],
      ['Business challenges', r.businessChallenges],
      ['Expected deliverables', r.expectedDeliverables],
      ['Required services', r.requiredServices],
      ['Budget / commercial expectations', r.budget],
      ['Important specifications', r.specifications],
    ] as [string, string][]
  ).filter(([, v]) => has(v));
}

export const actionRows = (c: MomContent): [string, string, string, string][] =>
  c.actions.map((a) => [a.item, [a.owner, a.owner && MOM_SIDE_LABELS[a.side] !== a.owner ? `(${MOM_SIDE_LABELS[a.side]})` : !a.owner ? MOM_SIDE_LABELS[a.side] : ''].filter(Boolean).join(' '), fmtDay(a.deadline), MOM_ACTION_STATUS_LABELS[a.status]]);

export function nextMeetingRows(c: MomContent): [string, string][] {
  const n = c.nextMeeting;
  if (!n.date && !n.time && !has(n.objective) && !has(n.participants)) return [];
  return [
    ['Proposed date', fmtDay(n.date)],
    ['Proposed time', n.time ?? '—'],
    ['Objective', n.objective || '—'],
    ['Participants', n.participants || '—'],
    ['Scheduling status', MOM_NEXT_STATUS_LABELS[n.status]],
  ];
}

// ─────────────────────────── HTML (email body and printable preview) ───────────────────────────

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const para = (s: string) => esc(s).replace(/\n/g, '<br>');
const TH = 'style="text-align:left;padding:8px 10px;background:#eef2ff;color:#3730a3;font-size:12px;border-bottom:1px solid #c7d2fe"';
const TD = 'style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;vertical-align:top"';
const H2 = (n: number, title: string) =>
  `<h2 style="margin:24px 0 8px;font-size:15px;color:#4338ca;border-bottom:2px solid #e0e7ff;padding-bottom:4px">${n}. ${esc(title)}</h2>`;
const table = (head: string[], rows: string[][]) =>
  `<table role="table" style="width:100%;border-collapse:collapse;margin:4px 0"><thead><tr>${head.map((h) => `<th ${TH}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td ${TD}>${para(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const list = (items: string[]) => `<ul style="margin:4px 0;padding-inline-start:20px">${items.map((i) => `<li style="margin:3px 0;font-size:13px">${para(i)}</li>`).join('')}</ul>`;
const none = '<p style="color:#94a3b8;font-size:13px;margin:4px 0">None recorded.</p>';

/** The 11 sections as email-safe HTML (inline styles only). */
export function momHtml(d: MomDocument): string {
  const c = d.content;
  const out: string[] = [];
  out.push(
    `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a;max-width:760px"><div style="background:linear-gradient(135deg,#4338ca,#7c3aed,#c026d3);background-color:#4f46e5;color:#fff;padding:20px 24px;border-radius:12px"><div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;opacity:.8">Minutes of Meeting${d.status === 'DRAFT' ? ' · Draft' : ''}${d.version === 'internal' ? ' · Internal' : ''}</div><div style="font-size:22px;font-weight:700;margin-top:4px">${esc(d.meeting.title)}</div><div style="font-size:13px;opacity:.9;margin-top:4px">${esc(d.organisation)}${d.meeting.company ? ` &amp; ${esc(d.meeting.company.name)}` : ''}</div></div>`,
  );
  out.push(H2(1, MOM_SECTION_LABELS.overview), table(['Detail', 'Value'], overviewRows(d)));
  out.push(H2(2, MOM_SECTION_LABELS.participants), d.meeting.participants.length ? table(['Name', 'Company', 'Designation', 'Email'], participantRows(d)) : none);
  out.push(H2(3, MOM_SECTION_LABELS.objective), has(c.objective) ? `<p style="font-size:13px;margin:4px 0">${para(c.objective)}</p>` : none);
  out.push(H2(4, MOM_SECTION_LABELS.discussion));
  if (!c.discussion.length) out.push(none);
  c.discussion.forEach((p, i) => {
    out.push(`<h3 style="font-size:14px;margin:12px 0 4px">${i + 1}. ${esc(p.topic || 'Discussion')}</h3>`);
    if (has(p.detail)) out.push(`<p style="font-size:13px;margin:4px 0">${para(p.detail)}</p>`);
    for (const [label, v] of [
      ['Client feedback', p.clientFeedback],
      ['Business requirements', p.requirements],
      ['Observations', p.observations],
    ] as const)
      if (has(v)) out.push(`<p style="font-size:13px;margin:4px 0"><strong>${label}:</strong> ${para(v)}</p>`);
  });
  const req = requirementRows(c);
  out.push(H2(5, MOM_SECTION_LABELS.requirements), req.length ? table(['Area', 'Details'], req) : none);
  out.push(H2(6, MOM_SECTION_LABELS.decisions), c.decisions.length ? list(c.decisions) : none);
  out.push(H2(7, MOM_SECTION_LABELS.actions), c.actions.length ? table(['Action item', 'Responsible', 'Deadline', 'Status'], actionRows(c)) : none);
  out.push(H2(8, MOM_SECTION_LABELS.questions), c.questions.length ? list(c.questions) : none);
  out.push(H2(9, MOM_SECTION_LABELS.nextSteps), c.nextSteps.length ? list(c.nextSteps) : none);
  const next = nextMeetingRows(c);
  out.push(H2(10, MOM_SECTION_LABELS.nextMeeting), next.length ? table(['Detail', 'Value'], next) : none);
  out.push(H2(11, MOM_SECTION_LABELS.closing), has(c.closing) ? `<p style="font-size:13px;margin:4px 0">${para(c.closing)}</p>` : none);
  if (d.version === 'internal') {
    out.push(`<div style="margin-top:24px;padding:12px 14px;border:1px dashed #f59e0b;border-radius:10px;background:#fffbeb"><div style="font-weight:700;color:#92400e;font-size:13px">Internal only: never sent to the client</div>`);
    if (has(c.internalNotes)) out.push(`<p style="font-size:13px;margin:6px 0"><strong>Internal notes:</strong><br>${para(c.internalNotes)}</p>`);
    if (has(c.notes)) out.push(`<p style="font-size:13px;margin:6px 0"><strong>Call notes as written:</strong><br>${para(c.notes)}</p>`);
    if (c.review.length) out.push(`<p style="font-size:13px;margin:6px 0"><strong>Marked for review:</strong></p>${list(c.review.map((r) => `${MOM_SECTION_LABELS[r.section]}: ${r.note}`))}`);
    out.push('</div>');
  }
  if (d.preparedBy) out.push(`<p style="color:#64748b;font-size:12px;margin-top:20px">Prepared by ${esc(d.preparedBy)}, ${esc(d.organisation)}</p>`);
  out.push('</div>');
  return out.join('');
}

/** The email to the client: the sender's message, then the client version of the minutes (never the internal one). */
export function momEmailHtml(d: MomDocument, message: string, openPixel: string | null): string {
  if (d.version !== 'client') throw new Error('Only the client version of a MOM is emailed');
  const intro = message.trim() ? `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a;font-size:14px;line-height:1.5;max-width:760px;margin-bottom:20px">${para(message.trim())}</div>` : '';
  const pixel = openPixel ? `<img src="${esc(openPixel)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">` : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;background:#ffffff">${intro}${momHtml(d)}${pixel}</body></html>`;
}

/** Plain-text version of the email, for mail apps that do not show HTML. */
export function momText(d: MomDocument, message: string): string {
  if (d.version !== 'client') throw new Error('Only the client version of a MOM is emailed');
  const c = d.content;
  const out: string[] = [];
  if (message.trim()) out.push(message.trim(), '', '────────────────────────', '');
  out.push(`MINUTES OF MEETING: ${d.meeting.title}`, '');
  const head = (n: number, s: MomSection) => out.push('', `${n}. ${MOM_SECTION_LABELS[s].toUpperCase()}`);
  const lines = (items: string[]) => (items.length ? items.forEach((i) => out.push(`- ${i}`)) : out.push('None recorded.'));
  head(1, 'overview');
  overviewRows(d).forEach(([k, v]) => out.push(`${k}: ${v}`));
  head(2, 'participants');
  lines(participantRows(d).map((r) => r.filter(Boolean).join(', ')));
  head(3, 'objective');
  out.push(has(c.objective) ? c.objective : 'None recorded.');
  head(4, 'discussion');
  if (!c.discussion.length) out.push('None recorded.');
  c.discussion.forEach((p, i) => {
    out.push(`${i + 1}. ${p.topic || 'Discussion'}`);
    if (has(p.detail)) out.push(p.detail);
    if (has(p.clientFeedback)) out.push(`Client feedback: ${p.clientFeedback}`);
    if (has(p.requirements)) out.push(`Business requirements: ${p.requirements}`);
    if (has(p.observations)) out.push(`Observations: ${p.observations}`);
  });
  head(5, 'requirements');
  lines(requirementRows(c).map(([k, v]) => `${k}: ${v}`));
  head(6, 'decisions');
  lines(c.decisions);
  head(7, 'actions');
  lines(actionRows(c).map(([item, who, when, status]) => `${item} (${[who, when, status].filter((x) => x && x !== '—').join(', ')})`));
  head(8, 'questions');
  lines(c.questions);
  head(9, 'nextSteps');
  lines(c.nextSteps);
  head(10, 'nextMeeting');
  lines(nextMeetingRows(c).map(([k, v]) => `${k}: ${v}`));
  head(11, 'closing');
  out.push(has(c.closing) ? c.closing : 'None recorded.');
  if (d.preparedBy) out.push('', `Prepared by ${d.preparedBy}, ${d.organisation}`);
  return out.join('\n');
}

// ─────────────────────────── PDF ───────────────────────────

const FONT_DIR = join(__dirname, '..', '..', 'assets', 'fonts');
const inter = (w: 'Regular' | 'SemiBold' | 'Bold') => {
  const p = join(FONT_DIR, `Inter-${w}.ttf`);
  if (!existsSync(p)) throw new Error(`MOM PDF font missing: ${p}`);
  return p;
};

export function momPdf(d: MomDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true, info: { Title: `Minutes of Meeting: ${d.meeting.title}`, Author: d.organisation } });
    const chunks: Buffer[] = [];
    pdf.on('data', (ch: Buffer) => chunks.push(ch));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    pdf.registerFont('r', inter('Regular'));
    pdf.registerFont('s', inter('SemiBold'));
    pdf.registerFont('b', inter('Bold'));
    const c = d.content;
    const all = JSON.stringify(c) + JSON.stringify(d.meeting.participants) + d.meeting.title;
    const arabic = hasArabic(all) ? new PdfText(pdf, { rtl: false, unicode: true, family: 'sans' }) : null;
    const left = 50;
    const width = pdf.page.width - 100;
    const room = (h: number) => {
      if (pdf.y + h > pdf.page.height - 60) pdf.addPage();
    };
    const write = (text: string, font: 'r' | 's' | 'b', size: number, color: string, opts: { x?: number; width?: number; gap?: number } = {}) => {
      pdf.fillColor(color).fontSize(size);
      if (arabic && hasArabic(text)) arabic.text(text, opts.x ?? left, undefined, { bold: font !== 'r', width: opts.width ?? width });
      else pdf.font(font).text(text, opts.x ?? left, pdf.y, { width: opts.width ?? width });
      pdf.moveDown((opts.gap ?? 4) / size);
    };
    const heading = (n: number, title: string) => {
      room(60);
      pdf.moveDown(0.6);
      const y = pdf.y;
      pdf.roundedRect(left, y, 22, 22, 6).fill('#4f46e5');
      pdf.fillColor('#ffffff').font('b').fontSize(10).text(String(n), left, y + 6, { width: 22, align: 'center' });
      pdf.fillColor('#312e81').font('b').fontSize(13).text(title, left + 30, y + 4, { width: width - 30 });
      pdf.y = y + 28;
    };
    const empty = () => write('None recorded.', 'r', 10, '#94a3b8');
    /** A simple table: header row, then rows with wrapped cells; widths are fractions of the page width. */
    const grid = (head: string[], rows: string[][], fractions: number[]) => {
      const cols = fractions.map((f) => f * width);
      const draw = (cells: string[], header: boolean) => {
        pdf.font(header ? 's' : 'r').fontSize(header ? 9 : 9.5);
        const h = Math.max(...cells.map((cell, i) => pdf.heightOfString(cell || '—', { width: cols[i]! - 12 }))) + 10;
        room(h);
        const y = pdf.y;
        if (header) pdf.rect(left, y, width, h).fill('#eef2ff');
        let x = left;
        cells.forEach((cell, i) => {
          pdf.fillColor(header ? '#3730a3' : '#0f172a').font(header ? 's' : 'r').fontSize(header ? 9 : 9.5);
          if (arabic && hasArabic(cell)) {
            const keep = pdf.y;
            arabic.text(cell, x + 6, y + 5, { width: cols[i]! - 12, bold: header });
            pdf.y = keep;
          } else pdf.text(cell || '—', x + 6, y + 5, { width: cols[i]! - 12 });
          x += cols[i]!;
        });
        pdf.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.5).strokeColor('#e2e8f0').stroke();
        pdf.y = y + h;
      };
      draw(head, true);
      rows.forEach((r) => draw(r, false));
      pdf.x = left;
      pdf.moveDown(0.3);
    };
    const bullets = (items: string[]) => {
      for (const it of items) {
        room(20);
        const y = pdf.y;
        pdf.circle(left + 4, y + 6, 2).fill('#7c3aed');
        write(it, 'r', 10, '#0f172a', { x: left + 14, width: width - 14, gap: 3 });
      }
    };

    // Banner
    pdf.rect(0, 0, pdf.page.width, 110).fill('#4338ca');
    pdf.rect(pdf.page.width * 0.55, 0, pdf.page.width * 0.45, 110).fill('#6d28d9');
    pdf.fillColor('#c7d2fe').font('s').fontSize(9).text(`MINUTES OF MEETING${d.status === 'DRAFT' ? '  ·  DRAFT' : ''}${d.version === 'internal' ? '  ·  INTERNAL' : ''}`, left, 30, { characterSpacing: 1.5, width });
    pdf.y = 46;
    write(d.meeting.title, 'b', 20, '#ffffff', { gap: 2 });
    write(`${d.organisation}${d.meeting.company ? `  &  ${d.meeting.company.name}` : ''}${d.meeting.referenceNo ? `  ·  ${d.meeting.referenceNo}` : ''}`, 'r', 10, '#e0e7ff');
    pdf.y = 130;

    heading(1, MOM_SECTION_LABELS.overview);
    grid(['Detail', 'Value'], overviewRows(d), [0.28, 0.72]);
    heading(2, MOM_SECTION_LABELS.participants);
    if (d.meeting.participants.length) grid(['Name', 'Company', 'Designation', 'Email'], participantRows(d), [0.24, 0.24, 0.22, 0.3]);
    else empty();
    heading(3, MOM_SECTION_LABELS.objective);
    if (has(c.objective)) write(c.objective, 'r', 10, '#0f172a');
    else empty();
    heading(4, MOM_SECTION_LABELS.discussion);
    if (!c.discussion.length) empty();
    c.discussion.forEach((p, i) => {
      room(40);
      write(`${i + 1}. ${p.topic || 'Discussion'}`, 's', 11, '#1e1b4b', { gap: 3 });
      if (has(p.detail)) write(p.detail, 'r', 10, '#0f172a');
      for (const [label, v] of [
        ['Client feedback', p.clientFeedback],
        ['Business requirements', p.requirements],
        ['Observations', p.observations],
      ] as const)
        if (has(v)) write(`${label}: ${v}`, 'r', 10, '#334155');
    });
    const req = requirementRows(c);
    heading(5, MOM_SECTION_LABELS.requirements);
    if (req.length) grid(['Area', 'Details'], req, [0.3, 0.7]);
    else empty();
    heading(6, MOM_SECTION_LABELS.decisions);
    if (c.decisions.length) bullets(c.decisions);
    else empty();
    heading(7, MOM_SECTION_LABELS.actions);
    if (c.actions.length) grid(['Action item', 'Responsible', 'Deadline', 'Status'], actionRows(c), [0.46, 0.22, 0.16, 0.16]);
    else empty();
    heading(8, MOM_SECTION_LABELS.questions);
    if (c.questions.length) bullets(c.questions);
    else empty();
    heading(9, MOM_SECTION_LABELS.nextSteps);
    if (c.nextSteps.length) bullets(c.nextSteps);
    else empty();
    const next = nextMeetingRows(c);
    heading(10, MOM_SECTION_LABELS.nextMeeting);
    if (next.length) grid(['Detail', 'Value'], next, [0.28, 0.72]);
    else empty();
    heading(11, MOM_SECTION_LABELS.closing);
    if (has(c.closing)) write(c.closing, 'r', 10, '#0f172a');
    else empty();

    if (d.version === 'internal') {
      heading(12, 'Internal only (never sent to the client)');
      if (has(c.internalNotes)) write(`Internal notes: ${c.internalNotes}`, 'r', 10, '#92400e');
      if (has(c.notes)) write(`Call notes as written:\n${c.notes}`, 'r', 9.5, '#334155');
      if (c.review.length) bullets(c.review.map((r) => `Review (${MOM_SECTION_LABELS[r.section]}): ${r.note}`));
    }
    if (d.preparedBy) {
      pdf.moveDown(1);
      write(`Prepared by ${d.preparedBy}, ${d.organisation}`, 'r', 9, '#64748b');
    }

    // Footer on every page.
    const range = pdf.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      pdf.switchToPage(i);
      const bottom = pdf.page.margins.bottom;
      pdf.page.margins.bottom = 0;
      pdf.fillColor('#94a3b8').font('r').fontSize(8).text(`${d.meeting.referenceNo ?? ''}  ·  ${d.organisation}  ·  Page ${i + 1} of ${range.count}`, left, pdf.page.height - 35, { width, align: 'center' });
      pdf.page.margins.bottom = bottom;
    }
    pdf.end();
  });
}
