import { Injectable } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { geoCountry, MASTER_KIND_LABELS, type MasterKind } from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { toCsv } from '../crm/csv';
import { MasterDataService } from './master-data.service';

export interface ExportFile {
  fileName: string;
  contentType: string;
  body: Buffer | string;
}

/** Excel or CSV of one Master Data list, in the same columns the import reads, so a list can be edited and imported back. */
@Injectable()
export class MasterExportService {
  constructor(private readonly master: MasterDataService) {}

  async list(auth: AuthContext, kind: MasterKind, format: 'csv' | 'xlsx'): Promise<ExportFile> {
    const res = await this.master.list(auth, { kind, active: 'all', withUsage: 'true', withUnlisted: 'false' });
    const byId = new Map<string, string>();
    if (kind === 'DESIGNATION' || kind === 'DEPARTMENT') {
      const parents = await this.master.list(auth, { kind: kind === 'DESIGNATION' ? 'DEPARTMENT' : 'INDUSTRY', active: 'all', withUsage: 'false', withUnlisted: 'false' });
      for (const p of parents.rows) byId.set(p.id, p.name);
    }
    const header = ['Name', 'Parent', 'Other names', 'Country', 'State', 'Code', 'Pattern', 'Min', 'Max', 'Description', 'Active', 'Used by', 'Source', 'Updated by', 'Updated at'];
    const rows = res.rows.map((r) => [
      r.name,
      r.parentIds.map((id) => byId.get(id) ?? '').filter(Boolean).join('; '),
      r.aliases.join('; '),
      r.countryCode ? (geoCountry(r.countryCode)?.name ?? r.countryCode) : '',
      r.kind === 'CITY' ? (r.regionCode ?? '') : '',
      r.code ?? '',
      r.pattern ?? '',
      r.minValue ?? '',
      r.maxValue ?? '',
      r.description ?? '',
      r.active ? 'Yes' : 'No',
      r.usage,
      r.source,
      r.updatedBy ?? r.createdBy ?? '',
      r.updatedAt.slice(0, 10),
    ]);
    const base = `master-data-${kind.toLowerCase().replace(/_/g, '-')}`;
    if (format === 'csv') return { fileName: `${base}.csv`, contentType: 'text/csv; charset=utf-8', body: toCsv(header, rows) };
    const wb = new Workbook();
    const ws = wb.addWorksheet(MASTER_KIND_LABELS[kind].slice(0, 31));
    ws.addRow(header);
    ws.getRow(1).font = { bold: true };
    for (const r of rows) ws.addRow(r);
    ws.columns.forEach((c, i) => (c.width = i === 0 || i === 2 || i === 9 ? 40 : 16));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return { fileName: `${base}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from(await wb.xlsx.writeBuffer()) };
  }
}
