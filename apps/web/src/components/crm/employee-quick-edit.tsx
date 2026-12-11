'use client';

import {
  type BulkActionResult,
  type CompanyEmployeeRow,
  contactBulkChangesSchema,
  contactUpdateSchema,
  type ContactBulkChanges,
  type ContactInput,
} from '@dealflow/types';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@dealflow/ui';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { DesignationSelect, MasterSelect } from '@/components/master-data/master-pickers';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { PersonSelect, splitName, StatusSelect } from './lead-fields';
import { Textarea } from './select';

/*
 * Quick edit for the company's Employees / POCs table: change a person's name, designation, email, phone and remarks
 * right in the row (one row, or every row shown at once), and bulk edit the shared details of the ticked rows. Each
 * save goes through the same PATCH /contacts/:id rules as the full Edit form (duplicates, visibility, audit, time log);
 * the designation comes from the one Master Data Designation list (ADR 0151), as in the form.
 */

/** What quick edit holds for one row while it is open. Email and phone are the person's primary ones. */
export interface EmployeeDraft {
  name: string;
  jobTitle: string;
  department: string;
  email: string;
  phone: string;
  remarks: string;
}

export const draftFrom = (r: CompanyEmployeeRow): EmployeeDraft => ({
  name: r.name,
  jobTitle: r.jobTitle ?? '',
  department: r.department ?? '',
  email: r.email ?? '',
  phone: r.phone ?? '',
  remarks: r.remarks ?? '',
});

/** Only what changed, ready for PATCH /contacts/:id; empty text clears a value. */
export function draftPatch(r: CompanyEmployeeRow, d: EmployeeDraft): Partial<ContactInput> {
  const out: Record<string, string | null> = {};
  const same = (a: string | null | undefined, b: string) => (a ?? '').trim() === b.trim();
  if (d.name.trim().replace(/\s+/g, ' ') !== r.name.trim().replace(/\s+/g, ' ')) {
    const { firstName, lastName } = splitName(d.name);
    out.firstName = firstName;
    out.lastName = lastName;
  }
  if (!same(r.jobTitle, d.jobTitle)) out.jobTitle = d.jobTitle.trim();
  if (!same(r.department, d.department)) out.department = d.department.trim();
  if (!same(r.email, d.email)) out.email = d.email.trim();
  if (!same(r.phone, d.phone)) out.phone = d.phone.trim();
  if (!same(r.remarks, d.remarks)) out.remarks = d.remarks.trim();
  return out as Partial<ContactInput>;
}

const REFRESH = ['company-employees', 'contacts', 'company-dashboard', 'companies'];

/**
 * Rows open for quick edit, keyed by employee id, with saving one row or all of them. A row that saves closes; a row
 * that fails stays open with its message.
 */
export function useEmployeeQuickEdit(rows: CompanyEmployeeRow[] | undefined) {
  const t = useT();
  const qc = useQueryClient();
  const [drafts, setDrafts] = React.useState<Record<string, EmployeeDraft>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState<Set<string>>(new Set());
  const [note, setNote] = React.useState<{ text: string; error: boolean } | null>(null);
  const byId = React.useMemo(() => new Map((rows ?? []).map((r) => [r.id, r])), [rows]);

  const open = (list: CompanyEmployeeRow[]) => {
    setNote(null);
    setDrafts((d) => ({
      ...Object.fromEntries(list.filter((r) => r.details).map((r) => [r.id, draftFrom(r)])),
      ...d,
    }));
  };
  const close = (id: string) => {
    setDrafts(({ [id]: _, ...rest }) => rest);
    setErrors(({ [id]: _, ...rest }) => rest);
  };
  const closeAll = () => {
    setDrafts({});
    setErrors({});
  };
  const change = (id: string, patch: Partial<EmployeeDraft>) =>
    setDrafts((d) => (d[id] ? { ...d, [id]: { ...d[id]!, ...patch } } : d));

  /** Saves one row; true when it saved (or had nothing to save). */
  const saveOne = async (id: string): Promise<boolean> => {
    const row = byId.get(id);
    const draft = drafts[id];
    if (!row || !draft) return true;
    const patch = draftPatch(row, draft);
    if (!Object.keys(patch).length) {
      close(id);
      return true;
    }
    const parsed = contactUpdateSchema.safeParse(patch);
    if (!parsed.success) {
      setErrors((e) => ({
        ...e,
        [id]: t.maybe(parsed.error.issues[0]?.message ?? 'Could not save.'),
      }));
      return false;
    }
    setSaving((s) => new Set(s).add(id));
    setErrors(({ [id]: _, ...rest }) => rest);
    try {
      await api(`/contacts/${id}`, { method: 'PATCH', json: patch });
      close(id);
      return true;
    } catch (err) {
      setErrors((e) => ({
        ...e,
        [id]: err instanceof Error ? t.maybe(err.message) : t('Could not save.'),
      }));
      return false;
    } finally {
      setSaving((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    }
  };
  const refresh = () => Promise.all(REFRESH.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const save = async (id: string) => {
    setNote(null);
    const ok = await saveOne(id);
    if (ok) await refresh();
  };
  /** Saves every open row, a few at a time, and says how it went. */
  const saveAll = async () => {
    setNote(null);
    const ids = Object.keys(drafts);
    const changed = ids.filter(
      (id) => byId.get(id) && Object.keys(draftPatch(byId.get(id)!, drafts[id]!)).length,
    );
    let saved = 0;
    let failed = 0;
    for (let i = 0; i < ids.length; i += 4) {
      const results = await Promise.all(
        ids.slice(i, i + 4).map(async (id) => ({ id, ok: await saveOne(id) })),
      );
      for (const r of results) {
        if (!changed.includes(r.id)) continue;
        if (r.ok) saved++;
        else failed++;
      }
    }
    await refresh();
    setNote(
      failed
        ? {
            text: t('Saved {saved}. {failed} could not be saved: see the rows still open.', {
              saved,
              failed,
            }),
            error: true,
          }
        : {
            text: saved
              ? t('Saved changes for {count} employees.', { count: saved })
              : t('Nothing changed.'),
            error: false,
          },
    );
  };
  const openCount = Object.keys(drafts).length;
  return { drafts, errors, saving, note, open, close, closeAll, change, save, saveAll, openCount };
}

export type EmployeeQuickEdit = ReturnType<typeof useEmployeeQuickEdit>;

/** Keys inside an open row: Enter saves (Shift+Enter is a new line in remarks), Escape closes without saving. */
export function quickKeys(q: EmployeeQuickEdit, id: string) {
  return (e: React.KeyboardEvent) => {
    // The designation picker handles its own Enter (choosing an option) and Escape (closing its list) first.
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      q.close(id);
    } else if (e.key === 'Enter' && !e.shiftKey && !(e.nativeEvent as KeyboardEvent).isComposing) {
      e.preventDefault();
      void q.save(id);
    }
  };
}

/** Name and designation, in the row's Employee cell. */
export function QuickNameCell({ q, row }: { q: EmployeeQuickEdit; row: CompanyEmployeeRow }) {
  const t = useT();
  const d = q.drafts[row.id]!;
  return (
    <div className="flex min-w-[13rem] flex-col gap-1.5" onKeyDown={quickKeys(q, row.id)}>
      <Input
        className="h-8"
        aria-label={t('Name of {name}', { name: row.name })}
        value={d.name}
        autoFocus
        onChange={(e) => q.change(row.id, { name: e.target.value })}
      />
      <DesignationSelect
        aria-label={t('Designation of {name}', { name: row.name })}
        department={d.department}
        value={d.jobTitle}
        onChange={(jobTitle) => q.change(row.id, { jobTitle })}
        onDepartment={(department) => q.change(row.id, { department })}
      />
    </div>
  );
}

/** Primary email and phone, in the row's Contact cell. Other addresses and numbers are kept. */
export function QuickContactCell({ q, row }: { q: EmployeeQuickEdit; row: CompanyEmployeeRow }) {
  const t = useT();
  const d = q.drafts[row.id]!;
  return (
    <div className="flex min-w-[13rem] flex-col gap-1.5" onKeyDown={quickKeys(q, row.id)}>
      <Input
        className="h-8"
        type="email"
        inputMode="email"
        placeholder={t('Email')}
        aria-label={t('Email of {name}', { name: row.name })}
        value={d.email}
        onChange={(e) => q.change(row.id, { email: e.target.value })}
      />
      <Input
        className="h-8"
        type="tel"
        inputMode="tel"
        placeholder={t('Phone')}
        aria-label={t('Phone of {name}', { name: row.name })}
        value={d.phone}
        onChange={(e) => q.change(row.id, { phone: e.target.value })}
      />
    </div>
  );
}

/** Remarks, in the row's Remarks cell (or under the contact details on the compact table). */
export function QuickRemarksCell({ q, row }: { q: EmployeeQuickEdit; row: CompanyEmployeeRow }) {
  const t = useT();
  const d = q.drafts[row.id]!;
  return (
    <Textarea
      className="min-h-[64px] min-w-[12rem] text-xs"
      rows={3}
      placeholder={t('Add a remark')}
      aria-label={t('Remarks for {name}', { name: row.name })}
      value={d.remarks}
      onKeyDown={quickKeys(q, row.id)}
      onChange={(e) => q.change(row.id, { remarks: e.target.value })}
    />
  );
}

/** Save and Cancel for one open row, with its error under them. */
export function QuickActionsCell({ q, row }: { q: EmployeeQuickEdit; row: CompanyEmployeeRow }) {
  const t = useT();
  const busy = q.saving.has(row.id);
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="inline-flex items-center gap-1">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void q.save(row.id)}
          aria-label={t('Save {name}', { name: row.name })}
        >
          {busy ? t('Saving…') : t('Save')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => q.close(row.id)}
          aria-label={t('Cancel editing {name}', { name: row.name })}
        >
          {t('Cancel')}
        </Button>
      </span>
      {q.errors[row.id] && (
        <p role="alert" className="max-w-[14rem] whitespace-normal text-end text-xs text-critical">
          {q.errors[row.id]}
        </p>
      )}
    </div>
  );
}

// ─── Bulk edit ───

type BulkField = 'designation' | 'status' | 'owner' | 'followUp' | 'remarks';

/**
 * Changes the shared details of every ticked employee at once: designation (with its department), status, assigned
 * executive, next follow-up date and remarks (added under each person's own remarks, or replacing them). Names, emails
 * and phones belong to one person, so they are changed in the row instead. Only ticked fields are sent.
 */
export function BulkEditEmployeesDialog({
  ids,
  open,
  onOpenChange,
  onDone,
}: {
  ids: string[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (note: { text: string; error: boolean }) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [on, setOn] = React.useState<Set<BulkField>>(new Set());
  const [jobTitle, setJobTitle] = React.useState('');
  const [department, setDepartment] = React.useState('');
  const [statusId, setStatusId] = React.useState('');
  const [ownerId, setOwnerId] = React.useState('');
  const [followUp, setFollowUp] = React.useState('');
  const [remarks, setRemarks] = React.useState('');
  const [remarksMode, setRemarksMode] = React.useState<'append' | 'replace'>('append');
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    if (!open) return;
    setOn(new Set());
    setJobTitle('');
    setDepartment('');
    setStatusId('');
    setOwnerId('');
    setFollowUp('');
    setRemarks('');
    setRemarksMode('append');
    setError(null);
  }, [open]);
  const toggle = (f: BulkField) =>
    setOn((s) => {
      const n = new Set(s);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });
  // Changing a field turns its tick on, so nobody types a value that is then left out.
  const touch = (f: BulkField) => setOn((s) => (s.has(f) ? s : new Set(s).add(f)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const changes: Record<string, unknown> = {};
    if (on.has('designation')) Object.assign(changes, { jobTitle, department });
    if (on.has('status')) changes.statusId = statusId || null;
    if (on.has('owner')) changes.ownerId = ownerId || null;
    // A follow-up date is kept as 9 AM in the user's own time zone, as in the employee form.
    if (on.has('followUp'))
      changes.nextFollowUpAt = followUp ? new Date(`${followUp}T09:00:00`).toISOString() : null;
    if (on.has('remarks')) Object.assign(changes, { remarks, remarksMode });
    const parsed = contactBulkChangesSchema.safeParse(changes);
    if (!parsed.success) {
      setError(t.maybe(parsed.error.issues[0]?.message ?? 'Could not save.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let updated = 0;
      const failed: BulkActionResult['failed'] = [];
      for (let i = 0; i < ids.length; i += 1000) {
        const r = await api<BulkActionResult>('/records/bulk', {
          method: 'POST',
          json: {
            entity: 'contacts',
            ids: ids.slice(i, i + 1000),
            action: 'edit',
            changes: changes as ContactBulkChanges,
          },
        });
        updated += r.updated;
        failed.push(...r.failed);
      }
      await Promise.all(REFRESH.map((k) => qc.invalidateQueries({ queryKey: [k] })));
      const more = failed.length
        ? ` ${t('{count} could not be changed: {reason}', { count: failed.length, reason: t.maybe(failed[0]!.message) })}`
        : '';
      onDone({
        text: `${t('Updated {count} employees.', { count: updated })}${more}`,
        error: failed.length > 0,
      });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? t.maybe(err.message) : t('Could not save.'));
    } finally {
      setSaving(false);
    }
  };

  const row = (f: BulkField, label: string, control: React.ReactNode) => (
    <div className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[11rem_1fr] sm:items-start">
      <label className="flex min-h-8 items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={on.has(f)}
          onChange={() => toggle(f)}
        />
        {label}
      </label>
      <div className={on.has(f) ? '' : 'opacity-60'}>{control}</div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[5%] max-h-[90vh] max-w-2xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">
          {t('Edit {count} employees', { count: ids.length })}
        </DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">
          {t(
            'Tick what to change. Only ticked details change, for every selected employee. Names, emails and phones are changed in each row with Quick edit.',
          )}
        </DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-3">
          {row(
            'designation',
            t('Designation'),
            <div className="grid gap-2 sm:grid-cols-2">
              <MasterSelect
                kind="DEPARTMENT"
                aria-label={t('Department')}
                placeholder={t('Department')}
                value={department}
                onChange={(v) => {
                  setDepartment(v);
                  touch('designation');
                }}
              />
              <DesignationSelect
                aria-label={t('Designation')}
                department={department}
                value={jobTitle}
                onChange={(v) => {
                  setJobTitle(v);
                  touch('designation');
                }}
                onDepartment={setDepartment}
              />
            </div>,
          )}
          {row(
            'status',
            t('Employee status'),
            <StatusSelect
              kind="EMPLOYEE"
              aria-label={t('Employee status')}
              value={statusId}
              onChange={(v) => {
                setStatusId(v);
                touch('status');
              }}
            />,
          )}
          {row(
            'owner',
            t('Assigned sales executive'),
            <PersonSelect
              aria-label={t('Assigned sales executive')}
              value={ownerId}
              onChange={(v) => {
                setOwnerId(v);
                touch('owner');
              }}
            />,
          )}
          {row(
            'followUp',
            t('Next follow-up date'),
            <Input
              type="date"
              aria-label={t('Next follow-up date')}
              value={followUp}
              onChange={(e) => {
                setFollowUp(e.target.value);
                touch('followUp');
              }}
            />,
          )}
          {row(
            'remarks',
            t('Remarks'),
            <div className="space-y-2">
              <Textarea
                rows={3}
                aria-label={t('Remark')}
                placeholder={t('Add a remark')}
                value={remarks}
                onChange={(e) => {
                  setRemarks(e.target.value);
                  touch('remarks');
                }}
              />
              <div
                role="radiogroup"
                aria-label={t('How to save the remark')}
                className="flex flex-wrap gap-4 text-sm"
              >
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="bulk-remarks-mode"
                    className="accent-primary"
                    checked={remarksMode === 'append'}
                    onChange={() => setRemarksMode('append')}
                  />
                  {t('Add under each person’s remarks')}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="bulk-remarks-mode"
                    className="accent-primary"
                    checked={remarksMode === 'replace'}
                    onChange={() => setRemarksMode('replace')}
                  />
                  {t('Replace their remarks')}
                </label>
              </div>
            </div>,
          )}
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={saving || !on.size}>
              {saving ? t('Saving…') : t('Update {count} employees', { count: ids.length })}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
