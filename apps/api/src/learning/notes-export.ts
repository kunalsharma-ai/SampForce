import { existsSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import PDFDocument from 'pdfkit';
import type { LearningNoteRow, NoteExportFormat } from '@dealflow/types';
import { hasArabic, PdfText } from '../commercial/pdf-text';

/*
 * A learner's notes on a course, downloaded as a Word document (.docx), a text file or a PDF (ADR 0109). Each note
 * keeps its lesson, the moment in the video, whether it is a bookmark and when it was written.
 */

export interface NotesDocument {
  title: string;
  number: string;
  person: string;
  exportedAt: Date;
  notes: LearningNoteRow[];
}

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 16).replace('T', ' ');

/** The heading line of one note: lesson, moment and kind. */
export function noteHeading(n: LearningNoteRow): string {
  const parts = [n.lessonTitle ?? 'Whole course'];
  if (typeof n.positionSeconds === 'number') parts.push(`at ${clock(n.positionSeconds)}`);
  if (n.bookmark) parts.push('Bookmark');
  parts.push(day(n.createdAt));
  return parts.join(' · ');
}

export async function renderNotes(doc: NotesDocument, format: NoteExportFormat): Promise<Buffer> {
  if (format === 'txt') return Buffer.from(notesText(doc), 'utf8');
  if (format === 'docx') return notesDocx(doc);
  return notesPdf(doc);
}

export function notesText(doc: NotesDocument): string {
  const lines = [`Notes: ${doc.title} (${doc.number})`, `${doc.person} · downloaded ${day(doc.exportedAt)} UTC`, ''];
  if (!doc.notes.length) lines.push('No notes yet.');
  doc.notes.forEach((n, i) => {
    lines.push(`${i + 1}. ${noteHeading(n)}`);
    if (n.body) lines.push(...n.body.split('\n').map((l) => `   ${l}`));
    lines.push('');
  });
  return lines.join('\r\n');
}

// ───────────── Word ─────────────

/** Escaped for XML, without the control characters XML does not allow. */
const xml = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!).split('').filter((ch) => ch === '\t' || ch === '\n' || ch === '\r' || ch.charCodeAt(0) >= 32).join('');

function para(text: string, opts: { bold?: boolean; size?: number; color?: string; style?: string; rtl?: boolean } = {}): string {
  const runProps = [opts.bold ? '<w:b/>' : '', opts.color ? `<w:color w:val="${opts.color}"/>` : '', opts.size ? `<w:sz w:val="${opts.size}"/>` : '', opts.rtl ? '<w:rtl/>' : ''].join('');
  const paraProps = [opts.style ? `<w:pStyle w:val="${opts.style}"/>` : '', opts.rtl ? '<w:bidi/>' : '', '<w:spacing w:after="120"/>'].join('');
  const runs = text.split('\n').map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r><w:rPr>${runProps}</w:rPr><w:t xml:space="preserve">${xml(line)}</w:t></w:r>`);
  return `<w:p><w:pPr>${paraProps}</w:pPr>${runs.join('')}</w:p>`;
}

export async function notesDocx(doc: NotesDocument): Promise<Buffer> {
  const body: string[] = [
    para(`Notes: ${doc.title}`, { style: 'Title', bold: true, size: 40, color: '4338CA', rtl: hasArabic(doc.title) }),
    para(`${doc.number} · ${doc.person} · downloaded ${day(doc.exportedAt)} UTC`, { color: '64748B', size: 20 }),
  ];
  if (!doc.notes.length) body.push(para('No notes yet.'));
  doc.notes.forEach((n, i) => {
    body.push(para(`${i + 1}. ${noteHeading(n)}`, { bold: true, color: n.bookmark ? 'B45309' : '0F766E', size: 22, rtl: hasArabic(n.lessonTitle ?? '') }));
    if (n.body) body.push(para(n.body, { size: 22, rtl: hasArabic(n.body) }));
  });
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(`Notes: ${doc.title}`)}</dc:title><dc:creator>${xml(doc.person)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${doc.exportedAt.toISOString()}</dcterms:created></cp:coreProperties>`,
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ───────────── PDF ─────────────

const FONT_DIR = join(__dirname, '..', '..', 'assets', 'fonts');
const inter = (w: 'Regular' | 'SemiBold' | 'Bold') => {
  const p = join(FONT_DIR, `Inter-${w}.ttf`);
  if (!existsSync(p)) throw new Error(`Notes PDF font missing: ${p}`);
  return p;
};

export function notesPdf(doc: NotesDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 56, info: { Title: `Notes: ${doc.title}`, Author: doc.person } });
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    pdf.registerFont('inter', inter('Regular'));
    pdf.registerFont('inter-semi', inter('SemiBold'));
    pdf.registerFont('inter-bold', inter('Bold'));
    const all = [doc.title, doc.person, ...doc.notes.flatMap((n) => [n.body ?? '', n.lessonTitle ?? ''])].join(' ');
    const arabic = hasArabic(all) ? new PdfText(pdf, { rtl: false, unicode: true, family: 'sans' }) : null;
    // Text with Arabic in it goes through the shaping writer (ADR 0054); everything else is set in Inter.
    const write = (text: string, font: string, size: number, color: string, gap = 6) => {
      pdf.fillColor(color).fontSize(size);
      if (arabic && hasArabic(text)) arabic.text(text, undefined, undefined, { bold: font !== 'inter' });
      else pdf.font(font).text(text);
      pdf.moveDown(gap / size);
    };
    const width = pdf.page.width - 112;
    pdf.rect(0, 0, pdf.page.width, 8).fill('#4f46e5');
    pdf.y = 56;
    write('Notes', 'inter-semi', 10, '#6366f1', 2);
    write(doc.title, 'inter-bold', 20, '#0f172a', 4);
    write(`${doc.number} · ${doc.person} · downloaded ${day(doc.exportedAt)} UTC`, 'inter', 9, '#64748b', 14);
    if (!doc.notes.length) write('No notes yet.', 'inter', 11, '#334155');
    doc.notes.forEach((n, i) => {
      if (pdf.y > pdf.page.height - 120) pdf.addPage();
      const top = pdf.y;
      pdf.moveTo(56, top).lineTo(56 + width, top).lineWidth(0.5).strokeColor('#e2e8f0').stroke();
      pdf.y = top + 8;
      write(`${i + 1}. ${noteHeading(n)}`, 'inter-semi', 10, n.bookmark ? '#b45309' : '#0f766e', 4);
      if (n.body) write(n.body, 'inter', 11, '#1e293b', 10);
    });
    pdf.end();
  });
}
