'use client';

import { applyEmailPattern, EMAIL_PATTERN_PLACEHOLDERS, isGuardedKind, MASTER_KIND_ONE, type MasterKind, type MasterValueRow, normaliseEmailPattern } from '@dealflow/types';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import * as React from 'react';
import { MultiCombobox } from '@/components/forms/combobox';
import { CountrySelect } from '@/components/forms/inputs';
import { Textarea } from '@/components/crm/select';
import { ApiError } from '@/lib/api';
import { isPendingAdd, useMasterMutations, useMasterValues } from '@/lib/master-data';
import { useT } from '@/lib/i18n';

const SAMPLES: [string, string, string][] = [
  ['Priya', 'Sharma', 'Kumari'],
  ['John', 'Smith', 'Edward'],
  ['María', 'López', 'José'],
];

/** Live preview of an email pattern on sample names, as Kunal asked: what the addresses will look like. */
export function PatternPreview({ pattern, domain = 'company.com' }: { pattern: string; domain?: string }) {
  const t = useT();
  const p = normaliseEmailPattern(pattern);
  if (!pattern.trim()) return null;
  if (!p) return <p className="text-xs text-critical">{t('Use placeholders like {first}.{last}, with letters, digits, dots, dashes or underscores between them.')}</p>;
  return (
    <ul className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-sm" aria-label={t('Preview')}>
      {SAMPLES.map(([f, l, m]) => (
        <li key={f} className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground">
            {f} {m} {l}
          </span>
          <span className="font-mono">
            {applyEmailPattern(p, f, l, m) ?? '—'}@{domain}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Add or change one Master Data value: the fields its kind has, and on rename whether records follow. */
export function ValueDialog({ kind, value, prefill = '', countryCode, onClose }: { kind: MasterKind; value: MasterValueRow | null; prefill?: string; countryCode?: string; onClose: (notice?: string) => void }) {
  const t = useT();
  const m = useMasterMutations();
  const [name, setName] = React.useState(value?.name ?? prefill);
  const [code, setCode] = React.useState(value?.code ?? '');
  const [country, setCountry] = React.useState(value?.countryCode ?? countryCode ?? '');
  const [region, setRegion] = React.useState(value?.regionCode ?? '');
  const [pattern, setPattern] = React.useState(value?.pattern ?? '');
  const [min, setMin] = React.useState(value?.minValue != null ? String(value.minValue) : '');
  const [max, setMax] = React.useState(value?.maxValue != null ? String(value.maxValue) : '');
  const [description, setDescription] = React.useState(value?.description ?? '');
  const [color, setColor] = React.useState(value?.color ?? '');
  const [parentIds, setParentIds] = React.useState<string[]>(value?.parentIds ?? []);
  const [aliases, setAliases] = React.useState<string[]>(value?.aliases ?? []);
  const guarded = isGuardedKind(kind);
  const [updateRecords, setUpdateRecords] = React.useState(true);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const parentKind: MasterKind | null = kind === 'DESIGNATION' ? 'DEPARTMENT' : kind === 'DEPARTMENT' ? 'INDUSTRY' : null;
  const parents = useMasterValues(parentKind ?? 'DEPARTMENT', { active: 'all', enabled: !!parentKind });
  const parentOptions = (parents.data?.rows ?? []).map((p) => ({ value: p.id, label: p.name }));
  const renaming = !!value && name.trim() !== value.name && value.usage > 0;
  const one = t.maybe(MASTER_KIND_ONE[kind]);
  const pending = m.add.isPending || m.update.isPending;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(/,/g, '')));
    const fields = {
      ...(kind === 'COUNTRY' || kind === 'STATE' ? { code: code.trim() || null } : {}),
      ...(kind === 'CITY' ? { regionCode: region.trim() || null } : {}),
      ...(kind === 'EMAIL_PATTERN' ? { pattern: pattern.trim() || name.trim() } : {}),
      ...(kind === 'COMPANY_SIZE' ? { minValue: num(min), maxValue: num(max) } : {}),
      ...(parentKind ? { parentIds } : {}),
      ...(guarded ? { aliases } : {}),
      description: description.trim() || null,
      color: color || null,
    };
    const done = (msg: string) => onClose(msg);
    const fail = (err: Error) => {
      if (err instanceof ApiError && err.details?.length) setErrors(Object.fromEntries(err.details.map((d) => [String(Array.isArray(d.path) ? d.path[0] : d.path), t.maybe(d.message)])));
      setFormError(err.message);
    };
    if (value) {
      m.update.mutate(
        { id: value.id, input: { ...fields, name: name.trim(), updateRecords } },
        { onSuccess: (r) => done(r.recordsUpdated ? t('Saved. {count} records now use the new name.', { count: r.recordsUpdated }) : t('Saved.')), onError: fail },
      );
    } else {
      m.add.mutate({ kind, name: name.trim(), ...fields, ...(kind === 'STATE' || kind === 'CITY' ? { countryCode: country } : {}) }, {
          onSuccess: (r) =>
            done(isPendingAdd(r) ? t('{name} is sent to an administrator for approval. It can be picked once approved.', { name: r.pending.name }) : t('{name} added. Everyone can pick it now.', { name: r.name })),
          onError: fail,
        });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4dvh] max-h-[92dvh] max-w-lg overflow-y-auto p-0">
        <form onSubmit={save}>
          <div className="space-y-1 border-b border-border px-5 py-4 pe-12">
            <DialogTitle className="text-lg font-semibold">{value ? t('Edit {name}', { name: value.name }) : t('Add {item}', { item: one })}</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">{value ? t('Changes reach every picker at once.') : t('It is offered to everyone in your workspace as soon as you save.')}</DialogDescription>
          </div>
          <div className="space-y-4 px-5 py-4">
            {(kind === 'STATE' || kind === 'CITY') && !value && (
              <Field id="mv-country" label={t('Country')} error={errors.countryCode}>
                <CountrySelect value={country} onChange={setCountry} />
              </Field>
            )}
            <Field id="mv-name" label={t('Name')} error={errors.name}>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} autoFocus required />
            </Field>
            {kind === 'COUNTRY' && (
              <Field id="mv-code" label={t('Country code')} error={errors.code} hint={t('Two letters, or X and up to 8 letters or digits for a place without an official code (XK, XSOM).')}>
                <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={9} disabled={!!value} />
              </Field>
            )}
            {kind === 'STATE' && (
              <Field id="mv-code" label={t('Code (optional)')} error={errors.code}>
                <Input value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} />
              </Field>
            )}
            {kind === 'CITY' && (
              <Field id="mv-region" label={t('State / province')} error={errors.regionCode}>
                <Input value={region} onChange={(e) => setRegion(e.target.value)} maxLength={120} />
              </Field>
            )}
            {kind === 'EMAIL_PATTERN' && (
              <div className="space-y-2">
                <Field id="mv-pattern" label={t('Pattern')} error={errors.pattern} hint={t('Placeholders: {list}. The part after @ is the company’s own domain.', { list: EMAIL_PATTERN_PLACEHOLDERS.map((p) => `{${p}}`).join(' ') })}>
                  <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="{first}.{last}" className="font-mono" />
                </Field>
                <PatternPreview pattern={pattern || name} />
              </div>
            )}
            {kind === 'COMPANY_SIZE' && (
              <div className="grid grid-cols-2 gap-3">
                <Field id="mv-min" label={t('From (employees)')} error={errors.minValue}>
                  <Input inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/[^\d,]/g, ''))} />
                </Field>
                <Field id="mv-max" label={t('To (empty = no limit)')} error={errors.maxValue}>
                  <Input inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d,]/g, ''))} />
                </Field>
              </div>
            )}
            {kind === 'DESIGNATION' && (
              <Field id="mv-parents" label={t('Departments')} error={errors.parentIds} hint={t('Picking this designation on a contact fills in the department. With several, the contact’s own department is kept when it is one of them.')}>
                <MultiCombobox options={parentOptions} value={parentIds} onChange={setParentIds} itemLabel={t('department')} placeholder={t('Search departments')} />
              </Field>
            )}
            {kind === 'DEPARTMENT' && (
              <Field id="mv-parents" label={t('Industries')} error={errors.parentIds} hint={t('Industries where companies have this department. Used to suggest departments and in the Master Data drill-down.')}>
                <MultiCombobox options={parentOptions} value={parentIds} onChange={setParentIds} itemLabel={t('industry')} placeholder={t('Search industries')} maxShown={12} />
              </Field>
            )}
            {guarded && (
              <Field id="mv-aliases" label={t('Other names (CEO, Sales Head...)')} error={errors.aliases} hint={t('Short forms and other ways of writing it. Imports and searches that use them find this value.')}>
                <MultiCombobox options={aliases.map((a) => ({ value: a, label: a }))} value={aliases} onChange={setAliases} creatable itemLabel={t('other name')} maxLength={160} max={50} placeholder={t('Type a name and press Enter')} />
              </Field>
            )}
            <Field id="mv-description" label={t('Description (optional)')} error={errors.description}>
              <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
            </Field>
            <div className="flex items-center gap-3">
              <label htmlFor="mv-color" className="text-sm font-medium">
                {t('Colour (optional)')}
              </label>
              <input id="mv-color" type="color" value={color || '#2563eb'} onChange={(e) => setColor(e.target.value)} className="h-8 w-12 cursor-pointer rounded border border-border bg-surface" />
              {color && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setColor('')}>
                  {t('No colour')}
                </Button>
              )}
            </div>
            {renaming && (
              <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
                <input type="checkbox" className="mt-0.5" checked={updateRecords} onChange={(e) => setUpdateRecords(e.target.checked)} />
                <span>{t('Also rename it on the {count} records that use “{name}”. Untick to keep their old name as history.', { count: value!.usage, name: value!.name })}</span>
              </label>
            )}
            {formError && (
              <p role="alert" className="text-sm text-critical">
                {formError}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
            <Button type="button" variant="outline" onClick={() => onClose()}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={pending || !name.trim()}>
              {pending ? t('Saving…') : value ? t('Save') : t('Add')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
