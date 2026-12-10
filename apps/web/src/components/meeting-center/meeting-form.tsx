'use client';

import {
  type CompanyRow,
  type ContactRow,
  EXTERNAL_PLATFORM_SUGGESTIONS,
  MEETING_KIND_LABELS,
  MEETING_KINDS,
  MEETING_PARTICIPANT_ROLE_LABELS,
  MEETING_PARTICIPANT_ROLES,
  type MeetingDetail,
  type MeetingHost,
  type MeetingKind,
  type MeetingMedia,
  type MeetingParticipantRole,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Building2, CalendarClock, Check, Link2, Loader2, Plus, Search, Trash2, UserPlus, Users, Video, X } from 'lucide-react';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { TimeZoneSelect } from '@/components/forms/inputs';
import { api, ApiError } from '@/lib/api';
import { useMembers, useRecordList } from '@/lib/crm';
import { useCompanyClientLogins, useMeetingConflicts, useMeetingMutations, useMeetingOverview } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';
import { useCan, useSession } from '@/lib/session';
import { browserTimeZone, formatTimeIn, minutesToHHMM, hhmmToMinutes, zoned, zonedToIso } from '@/lib/zoned-time';
import { Monogram } from './parts';

interface Person {
  key: string;
  name: string;
  email: string;
  designation: string;
  phone: string;
  role: MeetingParticipantRole;
  contactId: string | null;
}

interface CompanyPick {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  country: string | null;
}

let seq = 0;
const newKey = () => `p${++seq}`;
const DURATIONS = [30, 45, 60, 90, 120];

/**
 * Add Meeting / Edit meeting (ADR 0146): when, the company and its people, the team, what it is about, and how you will
 * meet (SampConnect or a link of your own). Clashes with the organiser's and the team's calendar are shown as you type.
 */
export function MeetingFormDialog({
  existing,
  followUpOf,
  agenda: agendaSeed,
  day,
  time,
  company,
  onClose,
  onSaved,
}: {
  existing?: MeetingDetail;
  /** Book a follow-up of this meeting: company, people, host and time zone are copied. */
  followUpOf?: MeetingDetail;
  agenda?: string;
  day?: string;
  time?: string;
  company?: CompanyPick;
  onClose: () => void;
  onSaved?: (m: MeetingDetail) => void;
}) {
  const base = existing ?? followUpOf;
  const t = useT();
  const overview = useMeetingOverview();
  const session = useSession();
  const me = session.data?.user.id ?? '';
  const orgZone = overview.data?.timeZone ?? browserTimeZone();
  const m = useMeetingMutations();
  const canSavePeople = useCan('contacts:write');

  const startZone = base?.timeZone ?? orgZone;
  const initialDay = existing ? zoned(existing.startAt, startZone).day : (day ?? zoned(new Date(), orgZone).day);
  const [zone, setZone] = React.useState(startZone);
  const [date, setDate] = React.useState(initialDay);
  const [start, setStart] = React.useState(existing ? minutesToHHMM(zoned(existing.startAt, startZone).minutes) : (time ?? nextHalfHour(orgZone, initialDay)));
  const [length, setLength] = React.useState(existing ? Math.round((new Date(existing.endAt).getTime() - new Date(existing.startAt).getTime()) / 60_000) : 60);
  const [kind, setKind] = React.useState<MeetingKind>(existing?.meetingType ?? (followUpOf ? 'follow_up' : 'discovery'));
  const [title, setTitle] = React.useState(existing?.title ?? '');
  const [titleTouched, setTitleTouched] = React.useState(!!existing);
  const [co, setCo] = React.useState<CompanyPick | null>(base?.company ?? company ?? null);
  const [accountId, setAccountId] = React.useState<string | null>(base?.client?.id ?? null);
  const [people, setPeople] = React.useState<Person[]>(
    (base?.participants ?? []).map((p) => ({ key: newKey(), name: p.name, email: p.email ?? '', designation: p.designation ?? '', phone: p.phone ?? '', role: p.role, contactId: p.contactId })),
  );
  const [savePeople, setSavePeople] = React.useState(true);
  const [ownerId, setOwnerId] = React.useState<string>(base?.owner?.id ?? '');
  const [team, setTeam] = React.useState<string[]>((base?.team ?? []).map((u) => u.id).filter((id) => id !== base?.owner?.id));
  const [agenda, setAgenda] = React.useState(existing?.agenda ?? agendaSeed ?? '');
  const [description, setDescription] = React.useState(existing?.description ?? '');
  const [notes, setNotes] = React.useState(existing?.internalNotes ?? '');
  const [host, setHost] = React.useState<MeetingHost>(base?.platform ?? 'SAMPCONNECT');
  const [platformName, setPlatformName] = React.useState(base?.platformName ?? '');
  const [media, setMedia] = React.useState<MeetingMedia>(base?.media ?? 'video');
  const [link, setLink] = React.useState(existing?.meetingLink ?? '');
  const [reason, setReason] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [failure, setFailure] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!ownerId && me) setOwnerId(me);
  }, [me, ownerId]);
  // A title that follows the type and company until the person writes their own.
  React.useEffect(() => {
    if (!titleTouched) setTitle(co ? `${t.maybe(MEETING_KIND_LABELS[kind])} – ${co.name}` : t.maybe(MEETING_KIND_LABELS[kind]));
  }, [kind, co, titleTouched, t]);

  const startAt = safeIso(date, start, zone);
  const endAt = startAt ? new Date(new Date(startAt).getTime() + length * 60_000).toISOString() : null;
  const conflicts = useMeetingConflicts(startAt && endAt ? { startAt, endAt, excludeId: existing?.id, ownerId: ownerId || undefined, teamUserIds: team } : null);
  const logins = useCompanyClientLogins(co?.id ?? null);
  const moved = !!existing && !!startAt && (startAt !== new Date(existing.startAt).toISOString() || endAt !== new Date(existing.endAt).toISOString());
  const pending = m.create.isPending || m.update.isPending || m.reschedule.isPending;

  const save = async () => {
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = t('Give the meeting a title');
    if (!startAt) e.start = t('Pick a date and a start time');
    people.forEach((p, i) => {
      if (!p.name.trim()) e[`p${i}.name`] = t('Give the participant a name');
      if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim())) e[`p${i}.email`] = t('Enter a valid email address');
    });
    if (host === 'EXTERNAL' && link && !/^https?:\/\/\S+$/i.test(link.trim())) e.link = t('Enter a full link starting with https://');
    setErrors(e);
    if (Object.keys(e).length || !startAt || !endAt) return;
    setFailure(null);
    const participants = people.map((p) => ({ name: p.name.trim(), email: p.email.trim() || null, designation: p.designation.trim() || null, company: p.role === 'internal' ? null : (co?.name ?? null), phone: p.phone.trim() || null, role: p.role, contactId: p.contactId }));
    const details = {
      title: title.trim(),
      meetingType: kind,
      companyId: co?.id ?? null,
      accountId,
      timeZone: zone,
      agenda: agenda.trim() || null,
      description: description.trim() || null,
      internalNotes: notes.trim() || null,
      platform: host,
      platformName: host === 'EXTERNAL' ? platformName.trim() || null : null,
      media,
      meetingLink: host === 'EXTERNAL' ? link.trim() || null : (existing?.meetingLink ?? null),
      ownerId: ownerId || null,
      teamUserIds: team,
      participants,
      saveNewPeople: savePeople,
    };
    try {
      let saved: MeetingDetail;
      if (existing) {
        saved = await m.update.mutateAsync({ id: existing.id, ...details });
        if (moved) saved = await m.reschedule.mutateAsync({ id: existing.id, startAt, endAt, reason: reason.trim() || null });
      } else {
        saved = await m.create.mutateAsync({ ...details, startAt, endAt, followUpOf: followUpOf?.id ?? null });
      }
      onSaved?.(saved);
      onClose();
    } catch (err) {
      const details = err instanceof ApiError ? (err.details as { path?: string; message?: string }[] | undefined) : undefined;
      if (details?.length) setErrors(Object.fromEntries(details.map((d) => [d.path ?? 'form', d.message ?? ''])));
      setFailure(err instanceof Error ? err.message : t('Could not save the meeting.'));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4%] max-h-[92dvh] max-w-4xl p-0">
        <div className="sticky top-0 z-10 border-b border-border bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 px-6 py-4 text-white">
          <DialogTitle className="text-lg font-semibold">{existing ? t('Edit meeting') : followUpOf ? t('Book a follow-up meeting') : t('Add a meeting')}</DialogTitle>
          <DialogDescription className="text-sm text-white/80">
            {existing ? (existing.referenceNo ?? '') : t('Pick the company and the people, say what it is about, and choose how you will meet.')}
          </DialogDescription>
        </div>
        <div className="space-y-6 p-6">
          {/* When */}
          <FormSection icon={CalendarClock} title={t('When')}>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field id="mf-date" label={t('Date')} error={errors.start}>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field id="mf-start" label={t('Start time')}>
                <Input type="time" step={300} value={start} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field id="mf-end" label={t('End time')}>
                <Input
                  type="time"
                  step={300}
                  value={endAt ? minutesToHHMM(zoned(endAt, zone).minutes) : ''}
                  onChange={(e) => {
                    const mins = hhmmToMinutes(e.target.value || start) - hhmmToMinutes(start);
                    if (mins > 0) setLength(mins);
                  }}
                />
              </Field>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="mf-zone">
                  {t('Time zone')}
                </label>
                <TimeZoneSelect id="mf-zone" value={zone} onChange={setZone} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{t('Length')}</span>
              {DURATIONS.map((d) => (
                <button key={d} type="button" onClick={() => setLength(d)} className={cn('rounded-full px-3 py-1 text-xs ring-1 transition', length === d ? 'bg-primary text-primary-foreground ring-primary' : 'ring-border hover:bg-muted')}>
                  {d < 60 ? t('{count} min', { count: d }) : d % 60 ? t('{hours} h {minutes} min', { hours: Math.floor(d / 60), minutes: d % 60 }) : t('{hours} h', { hours: d / 60 })}
                </button>
              ))}
              {zone !== orgZone && startAt && <span className="text-xs text-muted-foreground">{t('{time} in {zone}', { time: formatTimeIn(startAt, orgZone, t.formatLocale), zone: orgZone })}</span>}
            </div>
            {moved && (
              <Field id="mf-reason" label={t('Why it moves (optional, kept in the history and sent to the client)')}>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
              </Field>
            )}
            {!!conflicts.data?.length && (
              <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
                <p className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="size-4" aria-hidden /> {t('This time clashes with {count} other things on the calendar', { count: conflicts.data.length })}
                </p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {conflicts.data.slice(0, 6).map((c) => (
                    <li key={`${c.kind}-${c.id}`}>
                      {formatTimeIn(c.startAt, zone, t.formatLocale)}–{formatTimeIn(c.endAt, zone, t.formatLocale)} · {c.title}
                      {c.people.filter(Boolean).length ? ` (${c.people.filter(Boolean).join(', ')})` : ''}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs">{t('You can still save it.')}</p>
              </div>
            )}
          </FormSection>

          {/* Company */}
          <FormSection icon={Building2} title={t('Company')}>
            <CompanyPicker value={co} onChange={(c) => { setCo(c); setAccountId(null); }} />
            {co && !!logins.data?.length && (
              <Field id="mf-account" label={t('Show in the client’s Client Workspace')} hint={t('The client then sees this meeting (never your internal notes) in their portal.')}>
                <Select value={accountId ?? ''} onChange={(e) => setAccountId(e.target.value || null)}>
                  <option value="">{t('Not shown to the client')}</option>
                  {logins.data.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.companyName} · {a.username}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </FormSection>

          {/* Participants */}
          <FormSection icon={Users} title={t('Participants')}>
            {co && <CompanyPeople companyId={co.id} chosen={people} onToggle={(c) => setPeople((ps) => (ps.some((p) => p.contactId === c.id) ? ps.filter((p) => p.contactId !== c.id) : [...ps, { key: newKey(), name: c.fullName, email: c.email ?? '', designation: c.jobTitle ?? '', phone: c.phone ?? '', role: 'client', contactId: c.id }]))} />}
            <div className="space-y-2">
              {people.map((p, i) => (
                <div key={p.key} className="grid gap-2 rounded-xl border border-border bg-surface p-3 sm:grid-cols-[1.2fr_1fr_1.3fr_1fr_auto]">
                  <Input aria-label={t('Name')} placeholder={t('Name')} value={p.name} aria-invalid={!!errors[`p${i}.name`]} onChange={(e) => setPeople((ps) => ps.map((x) => (x.key === p.key ? { ...x, name: e.target.value } : x)))} />
                  <Input aria-label={t('Designation')} placeholder={t('Designation')} value={p.designation} onChange={(e) => setPeople((ps) => ps.map((x) => (x.key === p.key ? { ...x, designation: e.target.value } : x)))} />
                  <Input aria-label={t('Email')} type="email" placeholder={t('Email')} value={p.email} aria-invalid={!!errors[`p${i}.email`]} onChange={(e) => setPeople((ps) => ps.map((x) => (x.key === p.key ? { ...x, email: e.target.value } : x)))} />
                  <Select aria-label={t('Meeting role')} value={p.role} onChange={(e) => setPeople((ps) => ps.map((x) => (x.key === p.key ? { ...x, role: e.target.value as MeetingParticipantRole } : x)))}>
                    {MEETING_PARTICIPANT_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t.maybe(MEETING_PARTICIPANT_ROLE_LABELS[r])}
                      </option>
                    ))}
                  </Select>
                  <Button variant="ghost" size="icon" aria-label={t('Remove {name}', { name: p.name || t('participant') })} onClick={() => setPeople((ps) => ps.filter((x) => x.key !== p.key))}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                  <Input aria-label={t('Contact number (optional)')} placeholder={t('Contact number (optional)')} value={p.phone} className="sm:col-span-2" onChange={(e) => setPeople((ps) => ps.map((x) => (x.key === p.key ? { ...x, phone: e.target.value } : x)))} />
                  {p.contactId ? <span className="self-center text-xs text-emerald-700 dark:text-emerald-300 sm:col-span-3">{t('Employee of the company')}</span> : <span className="self-center text-xs text-muted-foreground sm:col-span-3">{t('New person')}</span>}
                  {(errors[`p${i}.name`] || errors[`p${i}.email`]) && <p role="alert" className="text-xs text-critical sm:col-span-5">{errors[`p${i}.name`] ?? errors[`p${i}.email`]}</p>}
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" onClick={() => setPeople((ps) => [...ps, { key: newKey(), name: '', email: '', designation: '', phone: '', role: 'client', contactId: null }])}>
                  <UserPlus className="size-4" aria-hidden /> {t('Add participant')}
                </Button>
                {co && canSavePeople && people.some((p) => !p.contactId && p.email && p.role !== 'internal') && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={savePeople} onChange={(e) => setSavePeople(e.target.checked)} /> {t('Save new people as employees of {company}', { company: co.name })}
                  </label>
                )}
              </div>
            </div>
            <TeamPicker ownerId={ownerId} setOwnerId={setOwnerId} team={team} setTeam={setTeam} />
          </FormSection>

          {/* About */}
          <FormSection icon={Video} title={t('About the meeting')}>
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <Field id="mf-title" label={t('Meeting title')} error={errors.title}>
                <Input value={title} maxLength={200} onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }} />
              </Field>
              <Field id="mf-kind" label={t('Meeting type')}>
                <Select value={kind} onChange={(e) => setKind(e.target.value as MeetingKind)}>
                  {MEETING_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t.maybe(MEETING_KIND_LABELS[k])}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field id="mf-agenda" label={t('Agenda')} hint={t('One point per line.')}>
              <Textarea rows={3} value={agenda} maxLength={5000} onChange={(e) => setAgenda(e.target.value)} />
            </Field>
            <Field id="mf-description" label={t('Description')}>
              <Textarea rows={2} value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <Field id="mf-notes" label={t('Internal notes')} hint={t('Only your team sees these. They are never sent to the client, SampConnect or any email.')}>
              <Textarea rows={2} value={notes} maxLength={10000} onChange={(e) => setNotes(e.target.value)} className="border-amber-500/40 bg-amber-500/5" />
            </Field>
          </FormSection>

          {/* How */}
          <FormSection icon={Link2} title={t('How you will meet')}>
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('How you will meet')}>
              <HostCard active={host === 'SAMPCONNECT'} onClick={() => setHost('SAMPCONNECT')} title={t('Schedule through SampConnect')} body={overview.data?.sampconnect.connected ? t('The meeting goes to your SampConnect calendar and its meeting link comes back here.') : t('SampConnect is not connected yet. The meeting is saved here and sent to SampConnect once it is connected under Integrations.')} warn={!overview.data?.sampconnect.connected} />
              <HostCard active={host === 'EXTERNAL'} onClick={() => setHost('EXTERNAL')} title={t('Meeting scheduled elsewhere')} body={t('Zoom, Teams, a phone call or in person: add its link yourself.')} />
            </div>
            {host === 'SAMPCONNECT' && (
              <div role="radiogroup" aria-label={t('SampConnect room')} className="flex flex-wrap items-center gap-2" data-meeting-media>
                <span className="text-xs text-muted-foreground">{t('SampConnect room')}</span>
                {(['video', 'audio'] as const).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={media === v} onClick={() => setMedia(v)} className={cn('rounded-full px-3 py-1 text-xs ring-1 transition', media === v ? 'bg-primary text-primary-foreground ring-primary' : 'ring-border hover:bg-muted')}>
                    {v === 'video' ? t('Video call') : t('Audio only')}
                  </button>
                ))}
              </div>
            )}
            {host === 'EXTERNAL' && (
              <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
                <Field id="mf-platform" label={t('Platform')}>
                  <Input list="mf-platforms" value={platformName} maxLength={80} onChange={(e) => setPlatformName(e.target.value)} placeholder="Zoom" />
                </Field>
                <datalist id="mf-platforms">
                  {EXTERNAL_PLATFORM_SUGGESTIONS.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
                <Field id="mf-link" label={t('Meeting link')} error={errors.link}>
                  <Input type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
                </Field>
              </div>
            )}
          </FormSection>
          {failure && (
            <p role="alert" className="rounded-xl border border-critical/40 bg-critical/5 p-3 text-sm">
              {failure}
            </p>
          )}
        </div>
        <div className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-popover/95 px-6 py-3 backdrop-blur">
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {existing ? t('Save changes') : t('Save meeting')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FormSection({ icon: Icon, title, children }: { icon: typeof Users; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        <span className="inline-flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function HostCard({ active, onClick, title, body, warn }: { active: boolean; onClick: () => void; title: string; body: string; warn?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={active} onClick={onClick} className={cn('rounded-2xl border p-4 text-start transition', active ? 'border-primary bg-primary/5 ring-2 ring-primary/40' : 'border-border hover:bg-muted/60')}>
      <span className="flex items-center gap-2 font-semibold">
        <span className={cn('size-3 rounded-full ring-2', active ? 'bg-primary ring-primary/30' : 'ring-border')} aria-hidden /> {title}
      </span>
      <span className={cn('mt-1 block text-xs', warn && active ? 'text-amber-800 dark:text-amber-300' : 'text-muted-foreground')}>{body}</span>
    </button>
  );
}

/** Search the companies you can see; pick one, or make a new one. */
function CompanyPicker({ value, onChange }: { value: CompanyPick | null; onChange: (c: CompanyPick | null) => void }) {
  const t = useT();
  const [q, setQ] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const canCreate = useCan('companies:write');
  const list = useRecordList<CompanyRow>('companies', { q: q.trim() || undefined, pageSize: 8 }, !value && q.trim().length > 0);
  if (value)
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-gradient-to-r from-primary/5 to-transparent p-3">
        <Monogram name={value.name} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{value.name}</p>
          <p className="truncate text-xs text-muted-foreground">{[value.domain, value.industry, value.country].filter(Boolean).join(' · ') || t('Company record')}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
          <X className="size-4" aria-hidden /> {t('Change')}
        </Button>
      </div>
    );
  if (creating) return <QuickCompany initialName={q} onCancel={() => setCreating(false)} onCreated={(c) => { setCreating(false); onChange(c); }} />;
  const items = list.data?.items ?? [];
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input aria-label={t('Search companies')} placeholder={t('Type a company name, e.g. Binary')} value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
      </div>
      {q.trim() && (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border" aria-label={t('Companies found')}>
          {list.isFetching && !items.length && <li className="p-3 text-sm text-muted-foreground">{t('Searching…')}</li>}
          {items.map((c) => (
            <li key={c.id}>
              <button type="button" className="flex w-full items-center gap-3 p-3 text-start hover:bg-muted" onClick={() => onChange({ id: c.id, name: c.name, domain: c.domain, industry: c.industry, country: c.country })}>
                <Monogram name={c.name} className="size-8" />
                <span className="min-w-0">
                  <span className="block font-medium">{c.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[c.domain, c.industry, c.country].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            </li>
          ))}
          {!list.isFetching && !items.length && <li className="p-3 text-sm text-muted-foreground">{t('No company called “{name}” yet.', { name: q.trim() })}</li>}
          {canCreate && (
            <li>
              <button type="button" className="flex w-full items-center gap-2 p-3 text-start text-sm font-medium text-primary hover:bg-muted" onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden /> {t('Create a new company “{name}”', { name: q.trim() })}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function QuickCompany({ initialName, onCancel, onCreated }: { initialName: string; onCancel: () => void; onCreated: (c: CompanyPick) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [name, setName] = React.useState(initialName.trim());
  const [website, setWebsite] = React.useState('');
  const [industry, setIndustry] = React.useState('');
  const create = useMutation({
    mutationFn: () => api<CompanyRow>('/companies', { method: 'POST', json: { name: name.trim(), ...(website.trim() ? { website: website.trim() } : {}), ...(industry.trim() ? { industry: industry.trim() } : {}) } }),
    onSuccess: async () => qc.invalidateQueries({ queryKey: ['companies'] }),
  });
  return (
    <div className="space-y-3 rounded-2xl border border-dashed border-primary/40 bg-primary/5 p-4">
      <p className="text-sm font-semibold">{t('New company')}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="qc-name" label={t('Company name')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="qc-site" label={t('Website')}>
          <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" />
        </Field>
        <Field id="qc-industry" label={t('Industry')}>
          <Input value={industry} onChange={(e) => setIndustry(e.target.value)} />
        </Field>
      </div>
      {create.isError && <p role="alert" className="text-sm text-critical">{create.error.message}</p>}
      <div className="flex gap-2">
        <Button variant="outline" onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button disabled={!name.trim() || create.isPending} onClick={() => create.mutateAsync().then((c) => onCreated({ id: c.id, name: c.name, domain: c.domain, industry: c.industry, country: c.country }), () => undefined)}>
          {create.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} {t('Create company')}
        </Button>
      </div>
    </div>
  );
}

/** The company's employees as chips: tap to add or take off the meeting. */
function CompanyPeople({ companyId, chosen, onToggle }: { companyId: string; chosen: Person[]; onToggle: (c: ContactRow) => void }) {
  const t = useT();
  const list = useRecordList<ContactRow>('contacts', { companyId, pageSize: 100 });
  const items = list.data?.items ?? [];
  if (!items.length) return list.isPending ? null : <p className="text-xs text-muted-foreground">{t('No employees saved for this company yet. Add the people below.')}</p>;
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{t('Employees of the company: tap to add them')}</p>
      <div className="flex flex-wrap gap-2">
        {items.map((c) => {
          const on = chosen.some((p) => p.contactId === c.id);
          return (
            <button key={c.id} type="button" aria-pressed={on} onClick={() => onToggle(c)} className={cn('inline-flex items-center gap-2 rounded-full py-1 pe-3 ps-1 text-xs ring-1 transition', on ? 'bg-primary/10 ring-primary' : 'ring-border hover:bg-muted')}>
              <Monogram name={c.fullName} className="size-6 rounded-full text-[10px]" />
              <span className="font-medium">{c.fullName}</span>
              {c.jobTitle && <span className="text-muted-foreground">{c.jobTitle}</span>}
              {on && <Check className="size-3.5 text-primary" aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TeamPicker({ ownerId, setOwnerId, team, setTeam }: { ownerId: string; setOwnerId: (v: string) => void; team: string[]; setTeam: (v: string[]) => void }) {
  const t = useT();
  const members = useMembers();
  const active = (members.data ?? []).filter((x) => x.status === 'ACTIVE');
  if (!active.length) return null;
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-[1fr_2fr]">
      <Field id="mf-owner" label={t('Meeting organiser')}>
        <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
          {active.map((x) => (
            <option key={x.userId} value={x.userId}>
              {x.name}
            </option>
          ))}
        </Select>
      </Field>
      <div className="space-y-2">
        <p className="text-sm font-medium">{t('Internal team members')}</p>
        <div className="flex flex-wrap gap-2">
          {active
            .filter((x) => x.userId !== ownerId)
            .map((x) => {
              const on = team.includes(x.userId);
              return (
                <button key={x.userId} type="button" aria-pressed={on} onClick={() => setTeam(on ? team.filter((u) => u !== x.userId) : [...team, x.userId])} className={cn('rounded-full px-3 py-1 text-xs ring-1 transition', on ? 'bg-emerald-500/15 text-emerald-800 ring-emerald-500/50 dark:text-emerald-300' : 'ring-border hover:bg-muted')}>
                  {on && <Check className="me-1 inline size-3" aria-hidden />}
                  {x.name}
                </button>
              );
            })}
        </div>
      </div>
    </div>
  );
}

function safeIso(day: string, hhmm: string, zone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  try {
    return zonedToIso(day, hhmm, zone);
  } catch {
    return null;
  }
}

function nextHalfHour(zone: string, day: string): string {
  const now = zoned(new Date(), zone);
  if (now.day !== day) return '10:00';
  const m = Math.min(23 * 60, Math.ceil((now.minutes + 15) / 30) * 30);
  return minutesToHHMM(m);
}

