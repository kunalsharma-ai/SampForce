'use client';

import type { CompanyEmployeeImportResult, CompanyRow, ImportFileResult } from '@dealflow/types';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@dealflow/ui';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, Download, FileSpreadsheet, FileText, Upload } from 'lucide-react';
import * as React from 'react';
import { UploadZone } from '@/components/forms/upload-zone';
import { api, downloadFile } from '@/lib/api';
import { useHasFeature } from '@/lib/features';
import { useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_BYTES = 2_000_000;

/**
 * Export the Employees / POCs of one company to Excel or CSV (ADR 0108). Only this company's employees go out, with
 * every column the import reads back, so the file can be edited in Excel and imported again.
 */
export function EmployeeExportMenu({ company, count }: { company: CompanyRow; count: number }) {
  const t = useT();
  const mayExport = useCan('data:export');
  const mayRead = useCan('contacts:read');
  const canExport = mayExport && mayRead;
  const excel = useHasFeature('excel_export');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  if (!canExport) return null;
  const run = (format: 'xlsx' | 'csv') => {
    setBusy(true);
    setError(null);
    downloadFile(`/companies/${company.id}/employees/export?format=${format}`, `sampforce-employees.${format}`)
      .catch((e: Error) => setError(t.maybe(e.message)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={busy} data-testid="employees-export">
            <Download aria-hidden /> {busy ? t('Exporting…') : t('Export')} <ChevronDown aria-hidden className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>{t('Export the {count} employees of {company}', { count, company: company.name })}</DropdownMenuLabel>
          {excel && (
            <DropdownMenuItem onSelect={() => run('xlsx')}>
              <FileSpreadsheet aria-hidden className="shrink-0" />
              <span className="flex flex-col">
                <span>{t('Excel workbook (.xlsx)')}</span>
                <span className="text-xs text-muted-foreground">{t('Edit it in Excel and import it back to update them')}</span>
              </span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => run('csv')}>
            <FileText aria-hidden /> {t('CSV file (.csv)')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <p role="alert" className="max-w-xs text-end text-xs text-critical">
          {error}
        </p>
      )}
    </div>
  );
}

/** The Import button and window of the Employees / POCs section (ADR 0108). */
export function EmployeeImportButton({ company }: { company: CompanyRow }) {
  const t = useT();
  const mayWrite = useCan('contacts:write');
  const imports = useHasFeature('data_import');
  const allowed = mayWrite && imports && !company.restricted;
  const [open, setOpen] = React.useState(false);
  if (!allowed) return null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="employees-import">
        <Upload aria-hidden /> {t('Import')}
      </Button>
      <EmployeeImportDialog company={company} open={open} onOpenChange={setOpen} />
    </>
  );
}

type Stage = { kind: 'pick' } | { kind: 'preview'; result: CompanyEmployeeImportResult } | { kind: 'done'; result: CompanyEmployeeImportResult };

export function EmployeeImportDialog({ company, open, onOpenChange }: { company: CompanyRow; open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [file, setFile] = React.useState<{ name: string; size: number } | null>(null);
  const [csv, setCsv] = React.useState<string | null>(null);
  const [duplicates, setDuplicates] = React.useState<'update' | 'skip'>('update');
  const [stage, setStage] = React.useState<Stage>({ kind: 'pick' });
  const [busy, setBusy] = React.useState<'read' | 'check' | 'import' | 'template' | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setFile(null);
      setCsv(null);
      setStage({ kind: 'pick' });
      setError(null);
      setDuplicates('update');
    }
  }, [open]);

  const check = async (text: string, dup: 'update' | 'skip') => {
    setBusy('check');
    setError(null);
    try {
      const result = await api<CompanyEmployeeImportResult>(`/companies/${company.id}/employees/import`, { method: 'POST', json: { csv: text, duplicates: dup, dryRun: true } });
      setStage({ kind: 'preview', result });
    } catch (err) {
      setStage({ kind: 'pick' });
      setError(err instanceof Error ? t.maybe(err.message) : t('Could not read this file.'));
    } finally {
      setBusy(null);
    }
  };

  const choose = async (f: File) => {
    setError(null);
    setBusy('read');
    try {
      let text: string;
      if (/\.xlsx$/i.test(f.name) || f.type === XLSX) text = (await api<ImportFileResult>('/imports/file', { method: 'POST', body: f, headers: { 'content-type': XLSX } })).csv;
      else text = await f.text();
      setFile({ name: f.name, size: f.size });
      setCsv(text);
      await check(text, duplicates);
    } catch (err) {
      setError(err instanceof Error ? t.maybe(err.message) : t('Could not read this file.'));
    } finally {
      setBusy(null);
    }
  };

  const changeDuplicates = (dup: 'update' | 'skip') => {
    setDuplicates(dup);
    if (csv) void check(csv, dup);
  };

  const run = async () => {
    if (!csv) return;
    setBusy('import');
    setError(null);
    try {
      const result = await api<CompanyEmployeeImportResult>(`/companies/${company.id}/employees/import`, { method: 'POST', json: { csv, duplicates, dryRun: false } });
      setStage({ kind: 'done', result });
      await Promise.all(['company-employees', 'contacts', 'company-dashboard', 'companies'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    } catch (err) {
      setError(err instanceof Error ? t.maybe(err.message) : t('Could not save.'));
    } finally {
      setBusy(null);
    }
  };

  const template = (format: 'xlsx' | 'csv') => {
    setBusy('template');
    setError(null);
    downloadFile(`/companies/${company.id}/employees/template?format=${format}`, `sampforce-employees-template.${format}`)
      .catch((e: Error) => setError(t.maybe(e.message)))
      .finally(() => setBusy(null));
  };

  const result = stage.kind === 'pick' ? null : stage.result;
  const changes = result ? result.created + result.updated : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Import employees into {company}', { company: company.name })}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('Choose an Excel (.xlsx) or CSV file with one employee per row. Every row joins this company. Use the Export file or the template to get the right columns.')}
        </DialogDescription>

        {stage.kind === 'done' ? (
          <div className="mt-4 space-y-4">
            <div role="status" className="flex items-start gap-2 rounded-md border border-success/40 bg-success/5 p-3 text-sm">
              <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
              <p>{t('Imported: {created} added, {updated} updated, {unchanged} unchanged.', { created: stage.result.created, updated: stage.result.updated, unchanged: stage.result.unchanged })}</p>
            </div>
            <RowNotes result={stage.result} />
            <div className="flex justify-end">
              <Button onClick={() => onOpenChange(false)}>{t('Done')}</Button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t('Need the columns?')}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy === 'template'} onClick={() => template('xlsx')} data-testid="employees-template">
                <FileSpreadsheet aria-hidden /> {t('Download template (.xlsx)')}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy === 'template'} onClick={() => template('csv')}>
                <FileText aria-hidden /> {t('Template (.csv)')}
              </Button>
            </div>

            <UploadZone
              label={t('Spreadsheet')}
              accept={['.xlsx', '.csv', XLSX, 'text/csv']}
              maxBytes={MAX_BYTES}
              file={file}
              onFile={(f) => void choose(f)}
              onClear={() => {
                setFile(null);
                setCsv(null);
                setStage({ kind: 'pick' });
              }}
              busy={busy === 'read' || busy === 'check'}
              hint={t('Excel or CSV, up to 2 MB.')}
            />

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('When a row is someone already saved')}</legend>
              <p className="text-xs text-muted-foreground">{t('Matched by SampForce employee ID, email, phone or LinkedIn.')}</p>
              {(
                [
                  ['update', t('Update them with the filled-in cells'), t('Blank cells keep what is saved.')],
                  ['skip', t('Leave them as they are'), t('Only new people are added.')],
                ] as const
              ).map(([value, label, hint]) => (
                <label key={value} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm', duplicates === value ? 'border-primary bg-primary/5' : 'border-border')}>
                  <input type="radio" name="employee-duplicates" className="mt-0.5 size-4 accent-primary" checked={duplicates === value} onChange={() => changeDuplicates(value)} />
                  <span className="flex flex-col">
                    <span>{label}</span>
                    <span className="text-xs text-muted-foreground">{hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            {result && (
              <div className="space-y-3" data-testid="employees-import-preview">
                <p className="text-sm font-medium">{t('{rows} rows checked. Nothing is saved until you import.', { rows: result.totalRows })}</p>
                <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <Count label={t('New employees')} value={result.created} tone="success" />
                  <Count label={t('Updated')} value={result.updated} tone="primary" />
                  <Count label={t('Unchanged')} value={result.unchanged} />
                  <Count label={t('Skipped or with problems')} value={result.skipped.length + result.errors.length} tone={result.errors.length ? 'critical' : undefined} />
                </ul>
                <Columns result={result} />
                <RowNotes result={result} />
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm text-critical">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('Cancel')}
              </Button>
              <Button type="button" disabled={!result || changes === 0 || !!busy} onClick={() => void run()}>
                {busy === 'import' ? t('Importing…') : t('Import {count} employees', { count: changes })}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone?: 'success' | 'primary' | 'critical' }) {
  return (
    <li className="rounded-md border border-border p-2">
      <p className={cn('text-lg font-semibold tabular-nums', tone === 'success' && 'text-success', tone === 'primary' && 'text-primary', tone === 'critical' && 'text-critical')}>{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </li>
  );
}

function Columns({ result }: { result: CompanyEmployeeImportResult }) {
  const t = useT();
  const used = result.columns.filter((c) => c.field);
  const ignored = result.columns.filter((c) => !c.field);
  return (
    <div className="space-y-1 text-xs">
      <p>
        <span className="font-medium">{t('Columns read:')}</span> <span className="text-muted-foreground">{used.map((c) => c.heading).join(', ')}</span>
      </p>
      {ignored.length > 0 && (
        <p>
          <span className="font-medium">{t('Columns left out:')}</span> <span className="text-muted-foreground">{ignored.map((c) => c.heading).join(', ')}</span>
        </p>
      )}
    </div>
  );
}

function RowNotes({ result }: { result: CompanyEmployeeImportResult }) {
  const t = useT();
  const notes = [...result.errors.map((e) => ({ ...e, error: true })), ...result.skipped.map((s) => ({ ...s, error: false }))].sort((a, b) => a.row - b.row);
  if (!notes.length) return null;
  return (
    <div className="max-h-48 overflow-y-auto rounded-md border border-border">
      <table className="w-full text-xs" aria-label={t('Rows not imported')}>
        <thead className="sticky top-0 bg-surface text-muted-foreground">
          <tr>
            <th scope="col" className="px-2 py-1 text-start font-medium">
              {t('Row')}
            </th>
            <th scope="col" className="px-2 py-1 text-start font-medium">
              {t('Why it is not imported')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {notes.slice(0, 200).map((n) => (
            <tr key={`${n.row}-${n.message}`}>
              <td className="px-2 py-1 tabular-nums">{n.row}</td>
              <td className={cn('px-2 py-1', n.error ? 'text-critical' : 'text-muted-foreground')}>{n.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
