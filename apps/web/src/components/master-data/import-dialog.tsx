'use client';

import { type ImportFileResult, MASTER_KIND_LABELS, type MasterImportCode, type MasterImportOutcome, type MasterImportResult, type MasterImportRow, type MasterKind, parseCsv } from '@dealflow/types';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dealflow/ui';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet } from 'lucide-react';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { api } from '@/lib/api';
import { downloadCsv } from '@/lib/dashboard';
import { useMasterMutations } from '@/lib/master-data';
import { type MessageKey, useT } from '@/lib/i18n';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_BYTES = 2_000_000;

type Target = keyof MasterImportRow;
const TARGETS: { key: Target; label: MessageKey; words: string[]; kinds?: MasterKind[] }[] = [
  { key: 'name', label: 'Name', words: ['name', 'value', 'title', 'industry', 'department', 'designation', 'job title', 'city', 'state', 'province', 'country', 'category', 'type', 'size', 'pattern', 'status'] },
  { key: 'parent', label: 'Department(s) / industries it belongs to', words: ['department', 'departments', 'industry', 'industries', 'parent', 'function'], kinds: ['DESIGNATION', 'DEPARTMENT'] },
  { key: 'aliases', label: 'Other names (CEO, Sales Head...)', words: ['other names', 'aliases', 'alias', 'also known as', 'short form', 'job titles'], kinds: ['DESIGNATION', 'DEPARTMENT', 'INDUSTRY'] },
  { key: 'country', label: 'Country', words: ['country', 'country code', 'iso'], kinds: ['STATE', 'CITY'] },
  { key: 'state', label: 'State / province', words: ['state', 'province', 'region'], kinds: ['CITY'] },
  { key: 'code', label: 'Code', words: ['code', 'iso', 'abbreviation'], kinds: ['COUNTRY', 'STATE', 'CITY'] },
  { key: 'pattern', label: 'Pattern', words: ['pattern', 'format', 'template'], kinds: ['EMAIL_PATTERN'] },
  { key: 'minValue', label: 'From (employees)', words: ['min', 'from', 'minimum'], kinds: ['COMPANY_SIZE'] },
  { key: 'maxValue', label: 'To (empty = no limit)', words: ['max', 'to', 'maximum'], kinds: ['COMPANY_SIZE'] },
  { key: 'description', label: 'Description (optional)', words: ['description', 'notes', 'remarks'] },
  { key: 'active', label: 'Active (yes/no)', words: ['active', 'enabled', 'status'] },
];

const OUTCOME: Record<MasterImportOutcome, { label: MessageKey; tone: 'success' | 'primary' | 'neutral' | 'warning' | 'critical' }> = {
  new: { label: 'New', tone: 'success' },
  update: { label: 'Will change', tone: 'primary' },
  same: { label: 'Already in the list', tone: 'neutral' },
  duplicate: { label: 'Repeated in the file', tone: 'warning' },
  error: { label: 'Problem', tone: 'critical' },
};

const CODE_TEXT: Record<MasterImportCode, MessageKey> = {
  EMPTY: 'The name is empty.',
  TOO_LONG: 'Use 160 characters or fewer',
  UNKNOWN_COUNTRY: 'Unknown country: {country}',
  BAD_CODE: 'Use a two-letter code, or X and up to 8 letters or digits for a place without one.',
  SHIPPED_COUNTRY: 'Already in the built-in country list.',
  BAD_PATTERN: 'Use placeholders like {first}.{last}, with letters, digits, dots, dashes or underscores between them.',
  UNKNOWN_DEPARTMENT: 'Unknown department: {name}',
  UNKNOWN_INDUSTRY: 'Unknown industry: {name}',
  DUPLICATE: 'Same as row {line}.',
  DIFFERS: 'Already in the list; the file differs in {fields}. Tick “Update existing values” to change it.',
  CHANGES: 'Changes {fields}.',
};

/** Guesses which column holds what from the heading row. */
function guess(headers: string[], kind: MasterKind): Partial<Record<Target, number>> {
  const out: Partial<Record<Target, number>> = {};
  const used = new Set<number>();
  const norm = headers.map((h) => h.trim().toLowerCase());
  for (const target of TARGETS.filter((x) => !x.kinds || x.kinds.includes(kind))) {
    const i = norm.findIndex((h, idx) => !used.has(idx) && target.words.some((w) => h === w || h.includes(w)));
    if (i >= 0 && (target.key !== 'name' || !out.name)) {
      out[target.key] = i;
      used.add(i);
    }
  }
  if (out.name === undefined) out.name = norm.findIndex((_, i) => !used.has(i));
  return out;
}

/** Upload → match columns → check (nothing saved) → import → summary, with the problem rows as a file to fix. */
export function ImportDialog({ kind, onClose }: { kind: MasterKind; onClose: () => void }) {
  const t = useT();
  const m = useMasterMutations();
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [table, setTable] = React.useState<string[][] | null>(null);
  const [mapping, setMapping] = React.useState<Partial<Record<Target, number>>>({});
  const [overwrite, setOverwrite] = React.useState(false);
  const [createParents, setCreateParents] = React.useState(true);
  const [result, setResult] = React.useState<MasterImportResult | null>(null);
  const [show, setShow] = React.useState<MasterImportOutcome | 'all'>('all');
  const [error, setError] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const targets = TARGETS.filter((x) => !x.kinds || x.kinds.includes(kind));
  const headers = table?.[0] ?? [];

  const read = async (file: File | undefined) => {
    setError(null);
    setResult(null);
    if (!file) return;
    if (file.size > MAX_BYTES) return setError(t('This file is larger than 2 MB. Split it into smaller files.'));
    setReading(true);
    try {
      const text = /\.xlsx$/i.test(file.name) || file.type === XLSX ? (await api<ImportFileResult>('/imports/file', { method: 'POST', body: file, headers: { 'content-type': XLSX } })).csv : await file.text();
      const rows = parseCsv(text).filter((r) => r.some((c) => c.trim()));
      if (rows.length < 2) throw new Error(t('The file has no rows'));
      setTable(rows);
      setMapping(guess(rows[0]!, kind));
      setFileName(file.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not read this file.'));
    } finally {
      setReading(false);
    }
  };

  const rows = (): MasterImportRow[] =>
    (table ?? []).slice(1).map((r) => {
      const row: Record<string, string> = { name: '' };
      for (const [k, i] of Object.entries(mapping)) if (i !== undefined && i >= 0) row[k] = (r[i] ?? '').trim();
      return row as MasterImportRow;
    });

  const run = (commit: boolean) => {
    setError(null);
    m.importRows.mutate({ kind, rows: rows(), commit, overwrite, createParents, fileName: fileName ?? undefined }, { onSuccess: setResult, onError: (e) => setError(e.message) });
  };

  const message = (r: MasterImportResult['rows'][number]) => (r.code ? t(CODE_TEXT[r.code], r.params) : r.message ? t.maybe(r.message) : '');
  const problems = result?.rows.filter((r) => r.outcome === 'error' || r.outcome === 'duplicate') ?? [];
  const downloadProblems = () => {
    const src = (table ?? []).slice(1);
    downloadCsv(`${kind.toLowerCase()}-import-problems.csv`, [...headers, t('Problem')], problems.map((p) => [...(src[p.line - 1] ?? []), message(p)]));
  };
  const shown = (result?.rows ?? []).filter((r) => show === 'all' || r.outcome === show);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4dvh] flex max-h-[92dvh] max-w-3xl flex-col p-0">
        <div className="space-y-1 border-b border-border px-5 py-4 pe-12">
          <DialogTitle className="text-lg font-semibold">{t('Import {list}', { list: t.maybe(MASTER_KIND_LABELS[kind]) })}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Excel (.xlsx) or CSV with a heading row. You see what will happen before anything is saved; existing values change only if you say so.')}</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <label className={cn('flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-border p-4 hover:border-primary/60', reading && 'opacity-60')}>
            <FileSpreadsheet aria-hidden className="size-8 text-primary" />
            <span className="flex-1 text-sm">
              <span className="block font-medium">{fileName ?? t('Choose a file')}</span>
              <span className="text-muted-foreground">{table ? t('{count} rows', { count: table.length - 1 }) : t('.xlsx or .csv, up to 2 MB and 20,000 rows')}</span>
            </span>
            <input type="file" accept=".csv,.xlsx,text/csv" className="sr-only" aria-label={t('Choose a file')} onChange={(e) => void read(e.target.files?.[0])} />
          </label>

          {table && !result?.committed && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-semibold">{t('Match the columns')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {targets.map((x) => (
                  <label key={x.key} className="flex items-center gap-2 text-sm">
                    <span className="w-44 shrink-0 text-muted-foreground">{t(x.label)}</span>
                    <Select
                      value={mapping[x.key] ?? -1}
                      onChange={(e) => {
                        setResult(null);
                        setMapping((mp) => ({ ...mp, [x.key]: Number(e.target.value) }));
                      }}
                    >
                      <option value={-1}>{t('Not in the file')}</option>
                      {headers.map((h, i) => (
                        <option key={i} value={i}>
                          {h || t('Column {n}', { n: i + 1 })}
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
              <label className="flex items-center gap-2 pt-2 text-sm">
                <input type="checkbox" checked={overwrite} onChange={(e) => (setOverwrite(e.target.checked), setResult(null))} />
                {t('Update existing values')}
              </label>
              {kind === 'DESIGNATION' && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={createParents} onChange={(e) => (setCreateParents(e.target.checked), setResult(null))} />
                  {t('Create departments the file names that are not in the list')}
                </label>
              )}
            </fieldset>
          )}

          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}

          {result && (
            <section aria-live="polite" className="space-y-3">
              <div className={cn('flex items-center gap-2 rounded-lg p-3 text-sm', result.committed ? 'bg-success/10 text-success' : 'bg-muted/60')}>
                {result.committed ? <CheckCircle2 aria-hidden className="size-4" /> : <AlertTriangle aria-hidden className="size-4 text-warning" />}
                {result.committed
                  ? t('Imported: {new} new, {update} changed. {problems} rows were left out.', { new: result.counts.new, update: result.counts.update, problems: result.counts.error + result.counts.duplicate })
                  : t('Checked, nothing saved yet: {new} new, {update} to change, {same} already in the list, {problems} with problems.', { new: result.counts.new, update: result.counts.update, same: result.counts.same, problems: result.counts.error + result.counts.duplicate })}
              </div>
              {!!result.newParents.length && <p className="text-sm">{t('New departments: {list}', { list: result.newParents.join(', ') })}</p>}
              <div className="flex flex-wrap gap-1" role="group" aria-label={t('Show')}>
                {(['all', 'new', 'update', 'same', 'duplicate', 'error'] as const).map((o) => (
                  <Button key={o} type="button" size="sm" variant={show === o ? 'default' : 'outline'} onClick={() => setShow(o)} aria-pressed={show === o}>
                    {o === 'all' ? t('All') : t(OUTCOME[o].label)} ({o === 'all' ? result.rows.length : result.counts[o]})
                  </Button>
                ))}
              </div>
              <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-start">{t('Row')}</th>
                      <th scope="col" className="px-3 py-2 text-start">{t('Name')}</th>
                      <th scope="col" className="px-3 py-2 text-start">{t('Result')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {shown.slice(0, 500).map((r) => (
                      <tr key={r.line}>
                        <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{r.line}</td>
                        <td className="px-3 py-1.5">
                          {r.name || '—'}
                          {!!r.parents.length && <span className="block text-xs text-muted-foreground">{r.parents.join(' · ')}</span>}
                        </td>
                        <td className="px-3 py-1.5">
                          <Badge tone={OUTCOME[r.outcome].tone}>{t(OUTCOME[r.outcome].label)}</Badge>
                          {(r.code || r.message) && <span className="ms-2 text-xs text-muted-foreground">{message(r)}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!!problems.length && (
                <Button type="button" variant="outline" size="sm" onClick={downloadProblems}>
                  <Download aria-hidden /> {t('Download the rows with problems')}
                </Button>
              )}
            </section>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            {result?.committed ? t('Close') : t('Cancel')}
          </Button>
          {table && !result?.committed && (
            <>
              <Button type="button" variant="outline" onClick={() => run(false)} disabled={m.importRows.isPending || mapping.name === undefined || mapping.name < 0}>
                {t('Check the file')}
              </Button>
              <Button type="button" onClick={() => run(true)} disabled={m.importRows.isPending || !result || result.counts.new + result.counts.update === 0}>
                {m.importRows.isPending ? t('Working…') : t('Import {count} rows', { count: (result?.counts.new ?? 0) + (result?.counts.update ?? 0) })}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
