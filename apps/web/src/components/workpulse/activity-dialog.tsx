'use client';

import {
  type PulseCategory,
  TARGET_METRIC_LABEL,
  TARGET_PERIOD_LABEL,
  WORK_ATTACHMENT_MAX_BYTES,
  WORK_ATTACHMENTS_PER_ACTIVITY,
  WORK_CATEGORY_GROUP_LABEL,
  WORK_CATEGORY_GROUPS,
  type WorkActivityInput,
  type WorkActivityRow,
} from '@dealflow/types';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@dealflow/ui';
import { Paperclip, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { type PickerValue, RecordPicker } from '@/components/crm/record-picker';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { useT } from '@/lib/i18n';
import { useTargets } from '@/lib/workspace-work';
import { useWorkCategories } from '@/lib/workpulse';

/** An activity as the form holds it: what is sent, plus the id of an activity being kept in an amendment. */
export type ActivityDraft = WorkActivityInput & { id?: string };

/** The form's values from a saved activity. */
export function draftOf(a: WorkActivityRow): ActivityDraft {
  return {
    id: a.id,
    title: a.title,
    categoryKey: a.category.key,
    description: a.description,
    startTime: a.startTime,
    endTime: a.endTime,
    activityDate: a.activityDate,
    companyId: a.company?.id ?? null,
    companyName: a.company && !a.company.id ? a.company.name : null,
    contactId: a.contact?.id ?? null,
    contactName: a.contact && !a.contact.id ? a.contact.name : null,
    contactNumber: a.contactNumber,
    location: a.location,
    address: a.address,
    purpose: a.purpose,
    outcome: a.outcome,
    durationMinutes: a.durationMinutes,
    followUpRequired: a.followUpRequired,
    followUpDate: a.followUpDate,
    remarks: a.remarks,
    targetId: a.target?.id ?? null,
    targetQuantity: a.targetQuantity,
  };
}

const empty = (day: string, categoryKey: string): ActivityDraft => ({ title: '', categoryKey, activityDate: day, followUpRequired: false, startTime: null, endTime: null });

/**
 * Add or change one activity (spec 4.3). The category's kind brings its own fields: a client call asks for the number
 * and the minutes on the call, an off-site meeting for the place, address and purpose. Files can be chosen here too;
 * they are uploaded once the activity is saved.
 */
export function ActivityDialog({
  day,
  initial,
  names,
  onClose,
  onSave,
  saving,
  error,
  allowFiles,
}: {
  day: string;
  initial: ActivityDraft | null;
  /** Names of a saved activity's company and contact, for the pickers. */
  names?: { company: PickerValue | null; contact: PickerValue | null };
  onClose: () => void;
  onSave: (draft: ActivityDraft, files: File[]) => void;
  saving: boolean;
  error: Error | null;
  allowFiles: boolean;
}) {
  const t = useT();
  const cats = useWorkCategories();
  const targets = useTargets();
  const offered = useMemo(() => (cats.data ?? []).filter((c) => !c.hidden || c.key === initial?.categoryKey), [cats.data, initial?.categoryKey]);
  const [a, setA] = useState<ActivityDraft>(() => initial ?? empty(day, 'client_calls'));
  const [company, setCompany] = useState<PickerValue | null>(names?.company ?? null);
  const [contact, setContact] = useState<PickerValue | null>(names?.contact ?? null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const cat: PulseCategory | undefined = offered.find((c) => c.key === a.categoryKey);
  const kind = cat?.kind ?? 'GENERAL';
  const set = <K extends keyof ActivityDraft>(k: K, v: ActivityDraft[K]) => setA((x) => ({ ...x, [k]: v }));
  const mine = (targets.data?.targets ?? []).filter((r) => r.workspace.id === targets.data?.myWorkspaceId && r.state !== 'UPCOMING');
  const id = (k: string) => `wp-activity-${k}`;

  const save = () => {
    if (a.title.trim().length < 2) return setLocal(t.maybe('Give the activity a title'));
    if (a.startTime && a.endTime && a.endTime < a.startTime) return setLocal(t.maybe('The end time is before the start time.'));
    setLocal(null);
    onSave(
      {
        ...a,
        companyId: company?.id ?? null,
        companyName: company ? null : a.companyName || null,
        contactId: contact?.id ?? null,
        contactName: contact ? null : a.contactName || null,
        followUpDate: a.followUpRequired ? a.followUpDate || null : null,
        targetQuantity: a.targetId ? a.targetQuantity ?? null : null,
      },
      files,
    );
  };

  const pick = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    const big = next.find((f) => f.size > WORK_ATTACHMENT_MAX_BYTES);
    if (big) return setFileError(t('{name} is larger than 10 MB.', { name: big.name }));
    if (next.length > WORK_ATTACHMENTS_PER_ACTIVITY) return setFileError(t.maybe('An activity can have up to 5 files.'));
    setFileError(null);
    setFiles(next);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl p-0" data-activity-dialog>
        <div className="border-b border-border bg-gradient-to-r from-[#dc2626]/10 via-[#f97316]/10 to-transparent px-6 py-4">
          <DialogTitle>{initial?.title ? t('Change activity') : t('Add activity')}</DialogTitle>
          <DialogDescription>{t('Record what you did. Only you can change it until you submit the day.')}</DialogDescription>
        </div>
        <div className="grid gap-4 px-6 py-5 sm:grid-cols-2">
          <Field id={id('title')} label={t.maybe('Activity Title')} className="sm:col-span-2">
            <Input id={id('title')} value={a.title} maxLength={160} onChange={(e) => set('title', e.target.value)} placeholder={t('For example: Call with the purchase team')} autoFocus />
          </Field>
          <Field id={id('category')} label={t.maybe('Activity Category')}>
            <Select id={id('category')} value={a.categoryKey} onChange={(e) => set('categoryKey', e.target.value)}>
              {WORK_CATEGORY_GROUPS.map((g) => (
                <optgroup key={g} label={t.maybe(WORK_CATEGORY_GROUP_LABEL[g])}>
                  {offered
                    .filter((c) => c.group === g)
                    .map((c) => (
                      <option key={c.key} value={c.key}>
                        {t.maybe(c.label)}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Select>
          </Field>
          <Field id={id('date')} label={t('Activity date')} hint={kind === 'OFFSITE' ? t('An off-site meeting can be recorded for the day it happened.') : undefined}>
            <Input id={id('date')} type="date" value={a.activityDate ?? day} max={day} onChange={(e) => set('activityDate', e.target.value || null)} />
          </Field>
          <Field id={id('start')} label={t.maybe('Start Time')}>
            <Input id={id('start')} type="time" value={a.startTime ?? ''} onChange={(e) => set('startTime', e.target.value || null)} />
          </Field>
          <Field id={id('end')} label={t.maybe('End Time')}>
            <Input id={id('end')} type="time" value={a.endTime ?? ''} onChange={(e) => set('endTime', e.target.value || null)} />
          </Field>

          <Field id={id('company')} label={t('Company')} hint={company ? undefined : t('Pick a company from the CRM, or type a name below.')}>
            <RecordPicker id={id('company')} entity="companies" value={company} onChange={setCompany} placeholder={t('Search companies')} />
          </Field>
          <Field id={id('contact')} label={t('Contact person')}>
            <RecordPicker id={id('contact')} entity="contacts" value={contact} onChange={setContact} placeholder={t('Search contacts')} />
          </Field>
          {!company && (
            <Field id={id('companyName')} label={t('Company name (not in the CRM)')}>
              <Input id={id('companyName')} value={a.companyName ?? ''} maxLength={200} onChange={(e) => set('companyName', e.target.value)} />
            </Field>
          )}
          {!contact && (
            <Field id={id('contactName')} label={t('Contact name (not in the CRM)')}>
              <Input id={id('contactName')} value={a.contactName ?? ''} maxLength={160} onChange={(e) => set('contactName', e.target.value)} />
            </Field>
          )}

          {kind === 'CALL' || kind === 'FOLLOW_UP' ? (
            <>
              <Field id={id('number')} label={t.maybe('Contact Number')}>
                <Input id={id('number')} type="tel" value={a.contactNumber ?? ''} maxLength={40} onChange={(e) => set('contactNumber', e.target.value)} />
              </Field>
              <Field id={id('duration')} label={t('Call duration (minutes)')}>
                <Input id={id('duration')} type="number" min={0} max={1440} value={a.durationMinutes ?? ''} onChange={(e) => set('durationMinutes', e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value))))} />
              </Field>
            </>
          ) : null}
          {kind === 'OFFSITE' || kind === 'MEETING' ? (
            <Field id={id('location')} label={kind === 'OFFSITE' ? t('Meeting location') : t('Location or meeting link')} className={kind === 'OFFSITE' ? undefined : 'sm:col-span-2'}>
              <Input id={id('location')} value={a.location ?? ''} maxLength={200} onChange={(e) => set('location', e.target.value)} />
            </Field>
          ) : null}
          {kind === 'OFFSITE' && (
            <>
              <Field id={id('address')} label={t('Address')}>
                <Input id={id('address')} value={a.address ?? ''} maxLength={500} onChange={(e) => set('address', e.target.value)} />
              </Field>
              <Field id={id('purpose')} label={t('Purpose of the meeting')} className="sm:col-span-2">
                <Input id={id('purpose')} value={a.purpose ?? ''} maxLength={1000} onChange={(e) => set('purpose', e.target.value)} />
              </Field>
            </>
          )}

          <Field id={id('description')} label={t('Description')} className="sm:col-span-2">
            <Textarea id={id('description')} rows={3} value={a.description ?? ''} maxLength={5000} onChange={(e) => set('description', e.target.value)} />
          </Field>
          <Field id={id('outcome')} label={t('Outcome')} className="sm:col-span-2">
            <Textarea id={id('outcome')} rows={2} value={a.outcome ?? ''} maxLength={2000} onChange={(e) => set('outcome', e.target.value)} />
          </Field>

          <div className="flex items-end gap-3 sm:col-span-2">
            <label className="flex h-10 items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="size-4 accent-primary" checked={!!a.followUpRequired} onChange={(e) => set('followUpRequired', e.target.checked)} data-follow-up />
              {t.maybe('Follow-up Required')}
            </label>
            {a.followUpRequired && (
              <Field id={id('followUpDate')} label={t('Next follow-up date')} className="flex-1">
                <Input id={id('followUpDate')} type="date" value={a.followUpDate ?? ''} onChange={(e) => set('followUpDate', e.target.value || null)} />
              </Field>
            )}
          </div>

          <Field id={id('target')} label={t('Assigned target (optional)')} hint={t('Linking shows what the work was towards. It is reported, never counted as achievement.')}>
            <Select id={id('target')} value={a.targetId ?? ''} onChange={(e) => set('targetId', e.target.value || null)}>
              <option value="">{t('No target')}</option>
              {mine.map((r) => (
                <option key={r.id} value={r.id}>
                  {`${t.maybe(TARGET_METRIC_LABEL[r.metric])} · ${t.maybe(TARGET_PERIOD_LABEL[r.period])} · ${r.startsOn} – ${r.endsOn}`}
                </option>
              ))}
            </Select>
          </Field>
          {a.targetId ? (
            <Field id={id('quantity')} label={t('Reported towards the target')}>
              <Input id={id('quantity')} type="number" min={0} value={a.targetQuantity ?? ''} onChange={(e) => set('targetQuantity', e.target.value === '' ? null : Number(e.target.value))} />
            </Field>
          ) : (
            <div className="hidden sm:block" />
          )}

          <Field id={id('remarks')} label={t('Remarks')} className="sm:col-span-2">
            <Textarea id={id('remarks')} rows={2} value={a.remarks ?? ''} maxLength={2000} onChange={(e) => set('remarks', e.target.value)} />
          </Field>

          {allowFiles && (
            <div className="space-y-2 sm:col-span-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-sm hover:bg-muted/60">
                <Paperclip className="size-4" aria-hidden />
                {t('Attach files')}
                <input type="file" multiple className="sr-only" onChange={(e) => pick(e.target.files)} data-activity-files />
              </label>
              <span className="ms-2 text-xs text-muted-foreground">{t('Up to 5 files, 10 MB each.')}</span>
              {files.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
                      {f.name}
                      <button type="button" className="-me-1 grid size-6 place-items-center rounded-full" aria-label={t('Remove {name}', { name: f.name })} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                        <X className="size-3" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {fileError && <p className="text-xs text-critical" role="alert">{fileError}</p>}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-4">
          {local ? <p className="me-auto text-sm text-critical" role="alert">{local}</p> : <div className="me-auto"><ErrorText error={error} /></div>}
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={save} disabled={saving || !cat} data-save-activity>
            {t('Save activity')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
