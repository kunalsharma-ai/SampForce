'use client';

import {
  WORK_ACTIVITY_KIND_LABEL,
  WORK_ACTIVITY_KINDS,
  WORK_CATEGORY_GROUP_LABEL,
  WORK_CATEGORY_GROUPS,
  WORK_EXCEPTION_KIND_LABEL,
  WORK_EXCEPTION_KINDS,
  type WorkActivityKind,
  type WorkCategoryGroup,
  type WorkExceptionKind,
  type WorkPolicy,
  type WorkSchedule,
  type WorkSettingsView,
} from '@dealflow/types';
import { Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import { CalendarOff, Clock, Eye, EyeOff, Plus, Tags, Trash2, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { useT } from '@/lib/i18n';
import { longDay, useWorkSettings, useWorkSettingsMutations, weekdayName } from '@/lib/workpulse';

/*
 * WorkPulse settings (spec 6, 4.4): the organisation's office hours, deadline and reminders (Super Workspace), a
 * manager's own team hours where allowed, leave and other exceptions (no reminders, not counted as missing), and the
 * activity categories (also reached from Master Data, anchor #categories).
 */

export function SettingsTab() {
  const t = useT();
  const q = useWorkSettings();
  useEffect(() => {
    if (q.data && window.location.hash === '#categories') document.getElementById('categories')?.scrollIntoView();
  }, [q.data]);
  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.error) return <ErrorText error={q.error} />;
  const v = q.data;
  return (
    <div className="space-y-6" data-workpulse-settings>
      <p className="text-sm text-muted-foreground">{t('Times are in {zone}.', { zone: v.timeZone })}</p>
      {v.canEditPolicy ? <PolicyForm v={v} /> : <ScheduleSummary title={t('Your working hours')} s={v.mine} />}
      {v.team && <TeamSchedule v={v} />}
      {v.canEditPolicy && v.teams.length > 0 && (
        <Card className="p-4">
          <h3 className="mb-2 font-semibold">{t('Teams with their own hours')}</h3>
          <ul className="divide-y divide-border text-sm">
            {v.teams.map((x) => (
              <li key={x.manager.id} className="flex flex-wrap gap-2 py-2">
                <span className="font-medium">{x.manager.name}</span>
                <span className="text-muted-foreground">{x.workspace}</span>
                <span className="ms-auto tabular-nums text-muted-foreground">
                  {x.schedule.officeStart}–{x.schedule.officeEnd} · {t('Deadline {time}', { time: x.schedule.deadline })}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {(v.canSetExceptions || v.exceptions.length > 0) && <Exceptions v={v} />}
      <Categories v={v} />
    </div>
  );
}

function ScheduleSummary({ title, s }: { title: string; s: WorkSchedule }) {
  const t = useT();
  return (
    <Card className="p-4" data-schedule-summary>
      <h3 className="mb-2 flex items-center gap-2 font-semibold">
        <Clock className="size-4" aria-hidden />
        {title}
      </h3>
      <dl className="grid gap-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">{t('Office hours')}</dt>
          <dd className="font-medium tabular-nums">
            {s.officeStart}–{s.officeEnd}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('Deadline')}</dt>
          <dd className="font-medium tabular-nums">{s.deadline}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('Reminders')}</dt>
          <dd className="font-medium tabular-nums">{s.reminders.join(', ') || '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('Working days')}</dt>
          <dd className="font-medium">{s.workingDays.map((d) => weekdayName(isoOfWeekday(d), t.formatLocale, 'short')).join(', ')}</dd>
        </div>
      </dl>
    </Card>
  );
}

/** A Monday-based date for weekday names: 2024-01-01 was a Monday. */
const isoOfWeekday = (d: number) => `2024-01-0${d}`;

const REMINDER_LABELS = ['First reminder', 'Second reminder', 'Final reminder'] as const;

function ScheduleFields({ s, onChange, idPrefix }: { s: WorkSchedule; onChange: (s: WorkSchedule) => void; idPrefix: string }) {
  const t = useT();
  const set = (patch: Partial<WorkSchedule>) => onChange({ ...s, ...patch });
  const reminders = [0, 1, 2].map((i) => s.reminders[i] ?? '');
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Field id={`${idPrefix}-start`} label={t('Office opens')}>
        <Input id={`${idPrefix}-start`} type="time" value={s.officeStart} onChange={(e) => set({ officeStart: e.target.value })} />
      </Field>
      <Field id={`${idPrefix}-end`} label={t('Office closes')}>
        <Input id={`${idPrefix}-end`} type="time" value={s.officeEnd} onChange={(e) => set({ officeEnd: e.target.value })} />
      </Field>
      <Field id={`${idPrefix}-deadline`} label={t('Submission deadline')}>
        <Input id={`${idPrefix}-deadline`} type="time" value={s.deadline} onChange={(e) => set({ deadline: e.target.value })} data-deadline />
      </Field>
      {reminders.map((r, i) => (
        <Field key={i} id={`${idPrefix}-r${i}`} label={t(REMINDER_LABELS[i]!)}>
          <Input
            id={`${idPrefix}-r${i}`}
            type="time"
            value={r}
            onChange={(e) => {
              const next = [...reminders];
              next[i] = e.target.value;
              set({ reminders: next.filter(Boolean).sort() });
            }}
          />
        </Field>
      ))}
      <fieldset className="sm:col-span-3">
        <legend className="mb-1 text-sm font-medium">{t('Working days')}</legend>
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => {
            const on = s.workingDays.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => set({ workingDays: on ? s.workingDays.filter((x) => x !== d) : [...s.workingDays, d].sort() })}
                className={cn('h-9 min-w-14 rounded-full border px-3 text-sm font-medium transition', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface text-muted-foreground')}
                data-weekday={d}
              >
                {weekdayName(isoOfWeekday(d), t.formatLocale, 'short')}
              </button>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

function PolicyForm({ v }: { v: WorkSettingsView }) {
  const t = useT();
  const m = useWorkSettingsMutations();
  const [p, setP] = useState<WorkPolicy>(v.policy);
  const [holiday, setHoliday] = useState({ date: '', name: '' });
  const [saved, setSaved] = useState(false);
  useEffect(() => setP(v.policy), [v.policy]);
  const set = (patch: Partial<WorkPolicy>) => {
    setSaved(false);
    setP({ ...p, ...patch });
  };
  return (
    <Card className="space-y-5 p-5" data-policy-form>
      <div>
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <Clock className="size-5" aria-hidden />
          {t('Office hours and reminders')}
        </h3>
        <p className="text-sm text-muted-foreground">{t('Reminders go to people who have not submitted yet. Nobody is reminded on leave, holidays or days off.')}</p>
      </div>
      <ScheduleFields s={p.schedule} onChange={(schedule) => set({ schedule })} idPrefix="wp-org" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle checked={p.reminders} onChange={(reminders) => set({ reminders })} label={t('Send reminders')} />
        <Toggle checked={p.email} onChange={(email) => set({ email })} label={t('Also send by email')} hint={v.emailAvailable ? undefined : t('Email is not set up for your organisation yet; only in-app notifications go out.')} />
        <Toggle checked={p.notifyManagersAfterDeadline} onChange={(notifyManagersAfterDeadline) => set({ notifyManagersAfterDeadline })} label={t('Tell managers about reports still pending after the deadline')} />
        <Toggle checked={p.managersSetTeamSchedule} onChange={(managersSetTeamSchedule) => set({ managersSetTeamSchedule })} label={t('Managers may set their own team’s hours')} />
        <Toggle checked={p.managersSetExceptions} onChange={(managersSetExceptions) => set({ managersSetExceptions })} label={t('Managers may mark leave for their team')} />
        <Field id="wp-super-notices" label={t('What Super Workspace administrators hear')}>
          <Select id="wp-super-notices" value={p.superNotices} onChange={(e) => set({ superNotices: e.target.value as WorkPolicy['superNotices'] })}>
            <option value="ALL">{t('Every submission')}</option>
            <option value="MANAGERS_AND_MISSED">{t('Managers’ reports and missed days')}</option>
            <option value="OFF">{t('Nothing')}</option>
          </Select>
        </Field>
      </div>
      <div className="space-y-2">
        <h4 className="flex items-center gap-2 font-semibold">
          <CalendarOff className="size-4" aria-hidden />
          {t('Holidays')}
        </h4>
        <div className="flex flex-wrap items-end gap-2">
          <Input type="date" aria-label={t('Holiday date')} className="h-9 w-40" value={holiday.date} onChange={(e) => setHoliday({ ...holiday, date: e.target.value })} />
          <Input aria-label={t('Holiday name')} placeholder={t('Holiday name')} className="h-9 w-56" value={holiday.name} maxLength={80} onChange={(e) => setHoliday({ ...holiday, name: e.target.value })} />
          <Button
            size="sm"
            variant="outline"
            disabled={!holiday.date || holiday.name.trim().length < 2 || p.holidays.some((h) => h.date === holiday.date)}
            onClick={() => {
              set({ holidays: [...p.holidays, { date: holiday.date, name: holiday.name.trim() }].sort((a, b) => a.date.localeCompare(b.date)) });
              setHoliday({ date: '', name: '' });
            }}
            data-add-holiday
          >
            <Plus className="me-1 size-4" aria-hidden />
            {t('Add holiday')}
          </Button>
        </div>
        {p.holidays.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {p.holidays.map((h) => (
              <li key={h.date} className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs">
                <span className="font-medium">{longDay(h.date, t.formatLocale)}</span> {h.name}
                <button type="button" className="-me-1 grid size-6 place-items-center rounded-full" aria-label={t('Remove {name}', { name: h.name })} onClick={() => set({ holidays: p.holidays.filter((x) => x.date !== h.date) })}>
                  <Trash2 className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {saved && <span className="me-auto text-sm text-success">{t('Saved')}</span>}
        <ErrorText error={m.policy.error as Error | null} />
        <Button onClick={() => m.policy.mutate(p, { onSuccess: () => setSaved(true) })} disabled={m.policy.isPending} data-save-policy>
          {t('Save settings')}
        </Button>
      </div>
    </Card>
  );
}

function TeamSchedule({ v }: { v: WorkSettingsView }) {
  const t = useT();
  const m = useWorkSettingsMutations();
  const own = v.team!.schedule;
  const [s, setS] = useState<WorkSchedule>(own ?? v.policy.schedule);
  const [custom, setCustom] = useState(!!own);
  if (!v.team!.editable) return own ? <ScheduleSummary title={t('Your team’s hours')} s={own} /> : null;
  return (
    <Card className="space-y-4 p-5" data-team-schedule>
      <h3 className="flex items-center gap-2 text-lg font-semibold">
        <Users className="size-5" aria-hidden />
        {t('Your team’s hours')}
      </h3>
      <Toggle checked={custom} onChange={setCustom} label={t('Use different hours for my team')} hint={t('Otherwise your team follows the organisation’s hours.')} />
      {custom && <ScheduleFields s={s} onChange={setS} idPrefix="wp-team" />}
      <div className="flex justify-end gap-2">
        <ErrorText error={m.team.error as Error | null} />
        <Button onClick={() => m.team.mutate(custom ? s : null)} disabled={m.team.isPending} data-save-team-schedule>
          {t('Save team hours')}
        </Button>
      </div>
    </Card>
  );
}

function Exceptions({ v }: { v: WorkSettingsView }) {
  const t = useT();
  const m = useWorkSettingsMutations();
  const [e, setE] = useState<{ userId: string; kind: WorkExceptionKind; from: string; to: string; note: string }>({ userId: v.people[0]?.id ?? '', kind: 'LEAVE', from: '', to: '', note: '' });
  return (
    <Card className="space-y-4 p-5" data-exceptions>
      <div>
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <CalendarOff className="size-5" aria-hidden />
          {t('Leave and exceptions')}
        </h3>
        <p className="text-sm text-muted-foreground">{t('People on these days get no reminders and are not counted as missing.')}</p>
      </div>
      {v.canSetExceptions && v.people.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-5 sm:items-end">
          <Field id="wp-ex-person" label={t('Person')}>
            <Select id="wp-ex-person" value={e.userId} onChange={(x) => setE({ ...e, userId: x.target.value })}>
              {v.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="wp-ex-kind" label={t('Kind')}>
            <Select id="wp-ex-kind" value={e.kind} onChange={(x) => setE({ ...e, kind: x.target.value as WorkExceptionKind })}>
              {WORK_EXCEPTION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t.maybe(WORK_EXCEPTION_KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="wp-ex-from" label={t('From')}>
            <Input id="wp-ex-from" type="date" value={e.from} onChange={(x) => setE({ ...e, from: x.target.value, to: e.to || x.target.value })} />
          </Field>
          <Field id="wp-ex-to" label={t('To')}>
            <Input id="wp-ex-to" type="date" value={e.to} min={e.from} onChange={(x) => setE({ ...e, to: x.target.value })} />
          </Field>
          <Button
            onClick={() => m.addException.mutate({ ...e, note: e.note || null }, { onSuccess: () => setE({ ...e, from: '', to: '', note: '' }) })}
            disabled={!e.userId || !e.from || !e.to || m.addException.isPending}
            data-add-exception
          >
            <Plus className="me-1 size-4" aria-hidden />
            {t('Add')}
          </Button>
          <Field id="wp-ex-note" label={t('Note (optional)')} className="sm:col-span-5">
            <Input id="wp-ex-note" value={e.note} maxLength={300} onChange={(x) => setE({ ...e, note: x.target.value })} />
          </Field>
        </div>
      )}
      <ErrorText error={(m.addException.error ?? m.removeException.error) as Error | null} />
      {v.exceptions.length ? (
        <ul className="divide-y divide-border text-sm" data-exception-list>
          {v.exceptions.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2 py-2" data-exception={x.person.name}>
              <span className="font-medium">{x.person.name}</span>
              <span className="rounded-full bg-[#0ea5e9]/15 px-2 py-0.5 text-xs text-[#0369a1] dark:text-[#7dd3fc]">{t.maybe(WORK_EXCEPTION_KIND_LABEL[x.kind])}</span>
              <span className="text-muted-foreground">{x.from === x.to ? longDay(x.from, t.formatLocale) : `${longDay(x.from, t.formatLocale)} – ${longDay(x.to, t.formatLocale)}`}</span>
              {x.note && <span className="text-muted-foreground">· {x.note}</span>}
              {v.canSetExceptions && (
                <Button size="icon" variant="ghost" className="ms-auto" aria-label={t('Remove {name}', { name: x.person.name })} onClick={() => m.removeException.mutate(x.id)}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t('No leave or exceptions marked.')}</p>
      )}
    </Card>
  );
}

function Categories({ v }: { v: WorkSettingsView }) {
  const t = useT();
  const m = useWorkSettingsMutations();
  const [c, setC] = useState<{ label: string; group: WorkCategoryGroup; kind: WorkActivityKind; colour: string }>({ label: '', group: 'SALES', kind: 'GENERAL', colour: '#0ea5e9' });
  return (
    <Card id="categories" className="scroll-mt-24 space-y-4 p-5" data-categories>
      <div>
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <Tags className="size-5" aria-hidden />
          {t('Work activity categories')}
        </h3>
        <p className="text-sm text-muted-foreground">{t('The categories people pick for each activity. Hidden ones stay on old reports.')}</p>
      </div>
      {v.canEditPolicy && (
        <div className="grid gap-3 sm:grid-cols-5 sm:items-end">
          <Field id="wp-cat-label" label={t('Name')} className="sm:col-span-2">
            <Input id="wp-cat-label" value={c.label} maxLength={60} onChange={(e) => setC({ ...c, label: e.target.value })} data-category-name />
          </Field>
          <Field id="wp-cat-group" label={t('Group')}>
            <Select id="wp-cat-group" value={c.group} onChange={(e) => setC({ ...c, group: e.target.value as WorkCategoryGroup })}>
              {WORK_CATEGORY_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {t.maybe(WORK_CATEGORY_GROUP_LABEL[g])}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="wp-cat-kind" label={t('Kind of work')}>
            <Select id="wp-cat-kind" value={c.kind} onChange={(e) => setC({ ...c, kind: e.target.value as WorkActivityKind })}>
              {WORK_ACTIVITY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t.maybe(WORK_ACTIVITY_KIND_LABEL[k])}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-end gap-2">
            <input type="color" aria-label={t('Colour')} className="h-10 w-12 cursor-pointer rounded border border-border bg-transparent" value={c.colour} onChange={(e) => setC({ ...c, colour: e.target.value })} />
            <Button className="flex-1" onClick={() => m.addCategory.mutate(c, { onSuccess: () => setC({ ...c, label: '' }) })} disabled={c.label.trim().length < 2 || m.addCategory.isPending} data-add-category>
              <Plus className="me-1 size-4" aria-hidden />
              {t('Add')}
            </Button>
          </div>
        </div>
      )}
      <ErrorText error={(m.addCategory.error ?? m.updateCategory.error) as Error | null} />
      <div className="grid gap-4 md:grid-cols-2">
        {WORK_CATEGORY_GROUPS.map((g) => (
          <div key={g}>
            <h4 className="mb-1 text-sm font-semibold text-muted-foreground">{t.maybe(WORK_CATEGORY_GROUP_LABEL[g])}</h4>
            <ul className="space-y-1">
              {v.categories
                .filter((x) => x.group === g)
                .map((x) => (
                  <li key={x.key} className={cn('flex items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-sm', x.hidden && 'opacity-50')} data-category={x.label}>
                    <span className="size-3 rounded-full" style={{ background: x.colour }} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{t.maybe(x.label)}</span>
                    <span className="text-xs text-muted-foreground">{t.maybe(WORK_ACTIVITY_KIND_LABEL[x.kind])}</span>
                    {v.canEditPolicy && (
                      <Button size="icon" variant="ghost" className="size-7" aria-label={x.hidden ? t('Show {name}', { name: x.label }) : t('Hide {name}', { name: x.label })} onClick={() => m.updateCategory.mutate({ key: x.key, input: { hidden: !x.hidden } })}>
                        {x.hidden ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />}
                      </Button>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </Card>
  );
}
