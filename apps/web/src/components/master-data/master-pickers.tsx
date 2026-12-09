'use client';

import type { MasterKind } from '@dealflow/types';
import * as React from 'react';
import { Combobox, type ComboOption, MultiCombobox } from '@/components/forms/combobox';
import { useMasterMutations, useMasterValues } from '@/lib/master-data';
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
  return (
    <Combobox
      {...aria}
      disabled={disabled}
      options={options}
      value={value}
      onChange={onChange}
      freeText
      placeholder={placeholder ?? t('Search or choose')}
      onCreate={canAdd ? (name) => m.add.mutate({ kind, name }, { onSettled: () => onChange(name) }) : undefined}
      createLabel={t('Add “{value}” to the list')}
    />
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
  const change = (next: string[]) => {
    // A typed value the list does not have goes into the list, spelled as typed.
    for (const v of next) if (!value.some((x) => same(x, v)) && !options.some((o) => same(o.value, v))) m.add.mutate({ kind, name: v });
    // A typed value that only differs in case from a listed one takes the list's spelling.
    onChange(next.map((v) => options.find((o) => same(o.value, v))?.value ?? v));
  };
  return (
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
