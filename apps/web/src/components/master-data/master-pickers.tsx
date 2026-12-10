'use client';

import type { MasterKind } from '@dealflow/types';
import * as React from 'react';
import { Combobox, type ComboOption, MultiCombobox } from '@/components/forms/combobox';
import { isPendingAdd, useMasterMutations, useMasterValues } from '@/lib/master-data';
import { useT } from '@/lib/i18n';

/**
 * Pickers fed by the Master Data lists (ADR 0128). Records keep the value's name, as they always did; "+ Add" puts a
 * new value in the shared list (for everyone in the workspace) when the person may add to it. A value already on a
 * record that the list no longer has still shows, so nothing typed earlier is lost.
 */

interface AriaProps {
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-label'?: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A new industry, department or designation from someone who is not an administrator goes for approval (ADR 0151):
 * the record keeps what was typed, and this line says so.
 */
function usePendingNote() {
  const t = useT();
  const [name, setName] = React.useState<string | null>(null);
  const note = name ? (
    <span role="status" className="mt-1 block text-xs text-muted-foreground">
      {t('“{name}” is sent to an administrator for approval. It stays on this record meanwhile.', { name })}
    </span>
  ) : null;
  const onAdded = (r: Parameters<typeof isPendingAdd>[0]) => setName(isPendingAdd(r) ? r.pending.name : null);
  return { note, onAdded };
}

function useMasterOptions(kind: MasterKind) {
  const list = useMasterValues(kind);
  const options = React.useMemo<ComboOption[]>(
    () =>
      (list.data?.rows ?? []).map((r) => ({
        value: r.name,
        label: r.name,
        keywords: [r.code, r.description].filter(Boolean).join(' '),
      })),
    [list.data],
  );
  return { options, canAdd: !!list.data?.canAdd, loading: list.isLoading };
}

/** One value from a list (company type, company size...), with "+ Add" for a value the list does not have. */
export function MasterSelect({
  kind,
  value,
  onChange,
  placeholder,
  disabled,
  ...aria
}: AriaProps & {
  kind: MasterKind;
  value: string;
  onChange: (name: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const t = useT();
  const { options, canAdd } = useMasterOptions(kind);
  const m = useMasterMutations();
  const pending = usePendingNote();
  return (
    <>
      <Combobox
        {...aria}
        disabled={disabled}
        options={options}
        value={value}
        onChange={onChange}
        freeText
        placeholder={placeholder ?? t('Search or choose')}
        onCreate={canAdd ? (name) => m.add.mutate({ kind, name }, { onSuccess: pending.onAdded, onSettled: () => onChange(name) }) : undefined}
        createLabel={t('Add “{value}” to the list')}
      />
      {pending.note}
    </>
  );
}

/** Several values from a list (industries, business categories); the first chosen is the main one. */
export function MasterMultiPicker({
  kind,
  value,
  onChange,
  itemLabel,
  placeholder,
  max = 30,
  ...aria
}: AriaProps & {
  kind: MasterKind;
  value: string[];
  onChange: (names: string[]) => void;
  itemLabel: string;
  placeholder?: string;
  max?: number;
}) {
  const t = useT();
  const { options, canAdd } = useMasterOptions(kind);
  const m = useMasterMutations();
  const pending = usePendingNote();
  const change = (next: string[]) => {
    // A typed value the list does not have goes into the list (or for approval), spelled as typed.
    for (const v of next) if (!value.some((x) => same(x, v)) && !options.some((o) => same(o.value, v))) m.add.mutate({ kind, name: v }, { onSuccess: pending.onAdded });
    // A typed value that only differs in case from a listed one takes the list's spelling.
    onChange(next.map((v) => options.find((o) => same(o.value, v))?.value ?? v));
  };
  return (
    <>
      <MultiCombobox
        {...aria}
        options={options}
        value={value}
        onChange={change}
        creatable={canAdd}
        itemLabel={itemLabel}
        maxLength={120}
        max={max}
        maxShown={80}
        placeholder={placeholder ?? t('Search or choose')}
      />
      {pending.note}
    </>
  );
}

/** The ready-made and saved email patterns, as the master list keeps them. */
export function useEmailPatterns() {
  const list = useMasterValues('EMAIL_PATTERN');
  return {
    rows: (list.data?.rows ?? []).filter((r) => r.pattern),
    canAdd: !!list.data?.canAdd,
    loading: list.isLoading,
  };
}

/**
 * Department, then designation (ADR 0136): a chosen department narrows the designations to its own; with none chosen
 * the designations are searched as the person types. Picking a designation with no department fills the department
 * the list links it to. Both stay free text, so a title the list does not know is kept as typed.
 */
export function useDepartmentDesignation(department: string) {
  const departments = useMasterValues('DEPARTMENT');
  const dept = (departments.data?.rows ?? []).find((r) => same(r.name, department)) ?? null;
  const [text, setText] = React.useState('');
  const search = text.trim().length >= 2 ? text.trim() : '';
  const designations = useMasterValues('DESIGNATION', dept ? { parentId: dept.id } : { q: search, enabled: !!search });
  const rows = designations.data?.rows ?? [];
  const departmentOf = (designation: string) => {
    const row = rows.find((r) => same(r.name, designation));
    const parent = row?.parentIds.map((id) => departments.data?.rows.find((d) => d.id === id)).find(Boolean);
    return parent?.name ?? null;
  };
  return { dept, rows, canAdd: !!designations.data?.canAdd || !!departments.data?.canAdd, setText, departmentOf };
}

export function DesignationSelect({
  department,
  value,
  onChange,
  onDepartment,
  ...aria
}: AriaProps & {
  department: string;
  value: string;
  onChange: (name: string) => void;
  /** Called with the department a picked designation belongs to, when no department is chosen yet. */
  onDepartment?: (name: string) => void;
}) {
  const t = useT();
  const dd = useDepartmentDesignation(department);
  const m = useMasterMutations();
  const pending = usePendingNote();
  const options = React.useMemo<ComboOption[]>(() => dd.rows.map((r) => ({ value: r.name, label: r.name })), [dd.rows]);
  const pick = (name: string) => onChange(options.find((o) => same(o.value, name))?.value ?? name);
  // With no department yet, a designation the list knows brings its department (also once a search answers).
  const parent = !department.trim() && value.trim() ? dd.departmentOf(value) : null;
  React.useEffect(() => {
    if (parent && onDepartment) onDepartment(parent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parent]);
  return (
    <>
      <Combobox
        {...aria}
        options={options}
        value={value}
        onChange={pick}
        onTextChange={dd.setText}
        freeText
        placeholder={dd.dept ? t('Search or choose') : t('Type to search designations')}
        onCreate={dd.canAdd && dd.dept ? (name) => m.add.mutate({ kind: 'DESIGNATION', name, parentIds: [dd.dept!.id] }, { onSuccess: pending.onAdded, onSettled: () => onChange(name) }) : undefined}
        createLabel={t('Add “{value}” to the list')}
      />
      {pending.note}
    </>
  );
}
