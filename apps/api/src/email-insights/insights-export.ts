import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Workbook } from 'exceljs';
import PDFDocument from 'pdfkit';
import {
  EMAIL_INSIGHT_STATUS_LABELS,
  type InsightCampaignRow,
  type InsightCompanyRow,
  type InsightExportFormat,
  type InsightExportView,
  type InsightRates,
  type InsightTotals,
  PROBLEM_STOPPED_BY_LABELS,
  TRACKED_EMAIL_SOURCE_LABELS,
  type TrackedEmailRow,
} from '@dealflow/types';
import { toCsv } from '../crm/csv';

/*
 * Email Insights exports (2026-12-09): the filtered emails, bounces, campaigns or companies as CSV or Excel, and a PDF
 * report with the headline figures and the table. Every number comes from the same counting as the dashboard.
 */

export interface ExportInput {
  view: InsightExportView;
  format: InsightExportFormat;
  periodLabel: string;
  totals: InsightTotals;
  rates: InsightRates;
  emails: TrackedEmailRow[];
  campaigns: InsightCampaignRow[];
  companies: InsightCompanyRow[];
  truncated: boolean;
}

export interface ExportFile {
  filename: string;
  type: string;
  body: Buffer;
}

const at = (s: string | null) => (s ? s.slice(0, 16).replace('T', ' ') : '');
const openText = (r: TrackedEmailRow) =>
  r.untrackable ? 'Not trackable (sent outside SampForce)' : r.openCount > 0 || r.clickCount > 0 || r.repliedAt ? 'Opened' : r.uncertainOpenCount > 0 ? 'Uncertain (automatic)' : r.trackOpens ? 'No open recorded' : 'Not tracked';

export function tableOf(input: ExportInput): { title: string; header: string[]; rows: (string | number)[][] } {
  if (input.view === 'campaigns') {
    return {
      title: 'Campaigns',
      header: ['Campaign', 'Type', 'First sent', 'Last sent', 'Emails', 'Sent', 'Delivered', 'Hard bounced', 'Soft bounced', 'Rejected', 'Failed', 'Opened', 'Clicked', 'Replied', 'Unsubscribed', 'Spam complaints', 'Open rate %', 'Click rate %', 'Reply rate %', 'Bounce rate %', 'Complaint rate %'],
      rows: input.campaigns.map((c) => [
        c.name, c.kind, at(c.firstSentAt), at(c.lastSentAt), c.totals.total, c.totals.sent, c.totals.delivered, c.totals.hardBounced, c.totals.softBounced, c.totals.rejected, c.totals.failed,
        c.totals.opened, c.totals.clicked, c.totals.replied, c.totals.unsubscribed, c.totals.spamComplaints, c.rates.open, c.rates.click, c.rates.reply, c.rates.bounce, c.rates.spamComplaint,
      ]),
    };
  }
  if (input.view === 'companies') {
    return {
      title: 'Companies',
      header: ['Company', 'Domain', 'In CRM', 'Emails', 'Sent', 'Delivered', 'Opened', 'Clicked', 'Replied', 'Bounced', 'People', 'Open rate %', 'Reply rate %', 'Bounce rate %', 'Last sent'],
      rows: input.companies.map((c) => [
        c.name, c.domain ?? '', c.inCrm ? 'Yes' : 'No', c.totals.total, c.totals.sent, c.totals.delivered, c.totals.opened, c.totals.clicked, c.totals.replied,
        c.totals.hardBounced + c.totals.softBounced + c.totals.rejected, c.totals.people, c.rates.open, c.rates.reply, c.rates.bounce, at(c.lastSentAt),
      ]),
    };
  }
  if (input.view === 'bounces') {
    const problems = input.emails.filter((r) => r.problem);
    return {
      title: 'Bounces and failures',
      header: ['Recipient', 'Email', 'Company', 'Campaign', 'Subject', 'Failure date', 'Type', 'Stopped by', 'SMTP code', 'Reason', 'Recommended action'],
      rows: problems.map((r) => [
        r.toName ?? '', r.toAddress, r.companyName, r.campaignName ?? r.sequenceName ?? '', r.subject, at(r.bouncedAt ?? r.sentAt ?? r.queuedAt), r.problem!.kind.replace('_', ' '),
        PROBLEM_STOPPED_BY_LABELS[r.problem!.stoppedBy], r.problem!.code ?? '', r.problem!.reason ?? r.failureReason ?? '', r.problem!.recommendation,
      ]),
    };
  }
  return {
    title: 'Emails',
    header: ['Recipient', 'Email', 'Designation', 'Company', 'Campaign', 'Source', 'Subject', 'Sender', 'Sent', 'Delivery', 'Status', 'Open', 'Opens', 'First open', 'Clicks', 'Replied', 'Bounce', 'Unsubscribed', 'Spam complaint'],
    rows: input.emails.map((r) => [
      r.toName ?? '', r.toAddress, r.designation ?? '', r.companyName, r.campaignName ?? r.sequenceName ?? '', TRACKED_EMAIL_SOURCE_LABELS[r.source], r.subject, r.senderName ?? r.senderAddress, at(r.sentAt ?? r.queuedAt),
      r.delivery, EMAIL_INSIGHT_STATUS_LABELS[r.status], openText(r), r.openCount, at(r.firstOpenedAt), r.clickCount, at(r.repliedAt), r.problem ? `${r.problem.kind.replace('_', ' ')}${r.bounceCode ? ` (${r.bounceCode})` : ''}` : '',
      at(r.unsubscribedAt), at(r.complainedAt),
    ]),
  };
}

/** The headline figures, as label / count / percent of sent. */
export function summaryOf(t: InsightTotals, r: InsightRates): [string, number, string][] {
  const p = (n: number) => (t.sent ? `${Math.round((n / t.sent) * 1000) / 10}%` : '');
  return [
    ['Emails submitted', t.total, ''],
    ['Sent (accepted by your mail server)', t.sent, ''],
    ['Delivered (confirmed)', t.delivered, `${r.deliveredConfirmed}%`],
    ['Accepted, no delivery evidence yet', t.acceptedNoEvidence, p(t.acceptedNoEvidence)],
    ['Hard bounced', t.hardBounced, p(t.hardBounced)],
    ['Soft bounced', t.softBounced, p(t.softBounced)],
    ['Rejected', t.rejected, `${r.rejected}%`],
    ['Failed to send', t.failed, ''],
    ['Suppressed (do-not-email list)', t.suppressed, ''],
    ['Opened (recorded, likely a person)', t.opened, `${r.open}%`],
    ['Uncertain opens only (automatic)', t.openedUncertain, p(t.openedUncertain)],
    ['No open recorded', t.notOpened, p(t.notOpened)],
    ['Clicked', t.clicked, `${r.click}%`],
    ['Replied', t.replied, `${r.reply}%`],
    ['Unsubscribed', t.unsubscribed, `${r.unsubscribe}%`],
    ['Spam complaints', t.spamComplaints, `${r.spamComplaint}%`],
  ];
}

export async function renderExport(input: ExportInput): Promise<ExportFile> {
  const stamp = new Date().toISOString().slice(0, 10);
  const table = tableOf(input);
  const base = `email-insights-${input.view}-${stamp}`;
  if (input.format === 'csv') {
    const rows = input.view === 'summary' ? summaryOf(input.totals, input.rates) : table.rows;
    const header = input.view === 'summary' ? ['Figure', 'Count', 'Percent of sent'] : table.header;
    return { filename: `${base}.csv`, type: 'text/csv; charset=utf-8', body: Buffer.from(toCsv(header, rows), 'utf8') };
  }
  if (input.format === 'xlsx') {
    const wb = new Workbook();
    const summary = wb.addWorksheet('Summary');
    summary.addRow(['Email Insights', input.periodLabel]).font = { bold: true };
    summary.addRow([]);
    summary.addRow(['Figure', 'Count', 'Percent of sent']).font = { bold: true };
    for (const row of summaryOf(input.totals, input.rates)) summary.addRow(row);
    summary.addRow([]);
    summary.addRow(['Opens can be blocked or made automatically (Apple Mail Privacy Protection, security scanners): uncertain opens are not counted as opened. Accepted by your server is not proof of inbox placement.']);
    summary.columns.forEach((c, i) => (c.width = i === 0 ? 42 : 18));
    if (input.view !== 'summary') {
      const ws = wb.addWorksheet(table.title);
      ws.addRow(table.header).font = { bold: true };
      for (const r of table.rows) ws.addRow(r);
      ws.columns.forEach((c) => (c.width = 20));
      ws.views = [{ state: 'frozen', ySplit: 1 }];
    }
    return { filename: `${base}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from(await wb.xlsx.writeBuffer()) };
  }
  return { filename: `${base}.pdf`, type: 'application/pdf', body: await pdfOf(input, table) };
}

const FONT_DIR = join(__dirname, '..', '..', 'assets', 'fonts');

function pdfOf(input: ExportInput, table: ReturnType<typeof tableOf>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: `Email Insights: ${table.title}` } });
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    const font = (w: 'Regular' | 'SemiBold' | 'Bold') => {
      const p = join(FONT_DIR, `Inter-${w}.ttf`);
      return existsSync(p) ? p : w === 'Regular' ? 'Helvetica' : 'Helvetica-Bold';
    };
    pdf.registerFont('r', font('Regular'));
    pdf.registerFont('b', font('Bold'));
    const width = pdf.page.width - 72;

    pdf.font('b').fontSize(18).fillColor('#111827').text('Email Insights report');
    pdf.font('r').fontSize(10).fillColor('#6b7280').text(`${input.periodLabel} · generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    pdf.moveDown(0.8);

    // Headline figures as tiles, four to a row.
    const tiles = summaryOf(input.totals, input.rates);
    const tileW = (width - 30) / 4;
    let y = pdf.y;
    tiles.forEach(([label, count, share], i) => {
      const x = 36 + (i % 4) * (tileW + 10);
      if (i && i % 4 === 0) y += 46;
      pdf.roundedRect(x, y, tileW, 40, 4).fillAndStroke('#f9fafb', '#e5e7eb');
      pdf.fillColor('#111827').font('b').fontSize(13).text(`${count}${share ? `  (${share})` : ''}`, x + 8, y + 6, { width: tileW - 16, lineBreak: false });
      pdf.fillColor('#6b7280').font('r').fontSize(7.5).text(label, x + 8, y + 25, { width: tileW - 16, lineBreak: false });
    });
    pdf.y = y + 54;
    pdf.x = 36;

    // Delivery breakdown as one stacked bar.
    const t = input.totals;
    const parts: [string, number, string][] = [
      ['Delivered', t.delivered, '#16a34a'], ['Accepted', t.acceptedNoEvidence, '#93c5fd'], ['Soft bounced', t.softBounced, '#f59e0b'], ['Hard bounced', t.hardBounced, '#dc2626'],
      ['Rejected', t.rejected, '#7f1d1d'], ['Failed', t.failed, '#6b7280'], ['Suppressed', t.suppressed, '#a855f7'],
    ];
    const all = parts.reduce((n, p) => n + p[1], 0);
    if (all > 0) {
      pdf.font('b').fontSize(10).fillColor('#111827').text('Delivery', 36, pdf.y);
      const barY = pdf.y + 4;
      let x = 36;
      for (const [, n, color] of parts) {
        const w = (n / all) * width;
        if (w > 0) pdf.rect(x, barY, w, 12).fill(color);
        x += w;
      }
      let lx = 36;
      const ly = barY + 18;
      pdf.font('r').fontSize(7.5);
      for (const [label, n, color] of parts) {
        if (!n) continue;
        pdf.rect(lx, ly + 1, 7, 7).fill(color);
        const text = `${label} ${n}`;
        pdf.fillColor('#374151').text(text, lx + 10, ly, { lineBreak: false });
        lx += pdf.widthOfString(text) + 24;
      }
      pdf.y = ly + 18;
      pdf.x = 36;
    }

    pdf.font('r').fontSize(7.5).fillColor('#6b7280').text('Opens can be blocked or made automatically (Apple Mail Privacy Protection, security scanners); uncertain opens are not counted as opened. "Sent" means your mail server accepted it, which is not proof of inbox placement. Junk-folder placement is never guessed.', 36, pdf.y, { width });
    pdf.moveDown(0.8);

    if (input.view !== 'summary' && table.rows.length) {
      // The table, with the columns that fit a landscape page.
      const cols = table.header.length > 10 ? pickColumns(table.header) : table.header.map((_, i) => i);
      const colW = width / cols.length;
      const drawHeader = () => {
        const hy = pdf.y;
        pdf.rect(36, hy, width, 14).fill('#111827');
        cols.forEach((c, i) => pdf.fillColor('#ffffff').font('b').fontSize(7).text(table.header[c]!, 36 + i * colW + 3, hy + 4, { width: colW - 6, lineBreak: false, ellipsis: true }));
        pdf.y = hy + 16;
      };
      pdf.font('b').fontSize(11).fillColor('#111827').text(table.title, 36, pdf.y);
      pdf.moveDown(0.3);
      drawHeader();
      const max = 1000;
      table.rows.slice(0, max).forEach((row, n) => {
        if (pdf.y > pdf.page.height - 50) {
          pdf.addPage();
          drawHeader();
        }
        const ry = pdf.y;
        if (n % 2) pdf.rect(36, ry - 1, width, 12).fill('#f3f4f6');
        cols.forEach((c, i) => pdf.fillColor('#111827').font('r').fontSize(6.8).text(String(row[c] ?? ''), 36 + i * colW + 3, ry + 1, { width: colW - 6, lineBreak: false, ellipsis: true }));
        pdf.y = ry + 12;
      });
      if (table.rows.length > max) pdf.moveDown().font('r').fontSize(8).fillColor('#6b7280').text(`The first ${max} of ${table.rows.length} rows are shown. Download Excel or CSV for all of them.`, 36);
    }
    if (input.truncated) pdf.moveDown().font('r').fontSize(8).fillColor('#b45309').text('The period holds more emails than one report reads; the figures cover the newest 50,000.', 36);
    pdf.end();
  });
}

/** The ten most useful columns of a wide table (recipient, company, campaign, dates and outcomes). */
function pickColumns(header: string[]): number[] {
  const wanted = ['Recipient', 'Email', 'Company', 'Campaign', 'Subject', 'Sent', 'Failure date', 'Status', 'Open', 'Replied', 'Type', 'Stopped by', 'SMTP code', 'Reason', 'Emails', 'Delivered', 'Opened', 'Clicked', 'Open rate %', 'Reply rate %', 'Bounce rate %'];
  return wanted.map((w) => header.indexOf(w)).filter((i) => i >= 0).slice(0, 11);
}
