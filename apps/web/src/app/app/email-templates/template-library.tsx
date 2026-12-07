'use client';

import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  Input,
  Skeleton,
  cn,
} from '@dealflow/ui';
import {
  EMAIL_ACTIVITY_COLORS,
  EMAIL_ACTIVITY_ICONS,
  MERGE_FIELDS,
  renderMerge,
  type EmailActivityColor,
  type EmailActivityIcon,
  type EmailActivityRow,
  type EmailTemplateLibrary,
  type EmailTemplateRow,
  type MergeField,
} from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, Layers, LayoutTemplate, Loader2, MoreHorizontal, Pencil, Plus, RotateCcw, Search, Send, Sparkles, Trash2, Users, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ACTIVITY_ICON, ACTIVITY_TONE, OTHER_ACTIVITY, useTemplateLibrary } from '@/components/email-templates/activity-style';
import { PageHelp } from '@/components/page-help';
import { Select, Textarea } from '@/components/crm/select';
import { api } from '@/lib/api';
import { useCanDelete } from '@/lib/features';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';

type Sort = 'used' | 'name' | 'recent';
const OTHER = 'other';

/** Sample person for previews, so a template reads as it will arrive. */
const SAMPLE = { first_name: 'Priya', last_name: 'Shah', full_name: 'Priya Shah', email: 'priya.shah@client.example', company: 'Northwind Research', job_title: 'Project Manager', country: 'India' };
const FIELD_BUTTONS: MergeField[] = ['first_name', 'full_name', 'company', 'job_title', 'sender_name', 'sender_email'];

/**
 * Email template library (ADR 0113): ready-made emails grouped by activity (Bids, Project management, Follow-ups and
 * any activity you add), shown as cards with a preview, and opened in Mail with one click.
 */
export function TemplateLibraryPage() {
  const t = useT();
  const lib = useTemplateLibrary();
  const [activity, setActivity] = useState<string>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('used');
  const [editing, setEditing] = useState<EmailTemplateRow | 'new' | null>(null);
  const [previewing, setPreviewing] = useState<EmailTemplateRow | null>(null);
  const [activityDialog, setActivityDialog] = useState<EmailActivityRow | 'new' | null>(null);

  if (lib.isPending) return <Skeleton className="h-[60dvh] w-full rounded-3xl" />;
  if (lib.error) return <p className="text-sm text-critical">{lib.error.message}</p>;
  const data = lib.data;
  const known = new Set(data.activities.map((a) => a.id));
  const inActivity = (tpl: EmailTemplateRow, id: string) => (id === OTHER ? !tpl.activityId || !known.has(tpl.activityId) : tpl.activityId === id);
  const others = data.templates.filter((x) => inActivity(x, OTHER));
  const search = q.trim().toLowerCase();
  const matches = (tpl: EmailTemplateRow) => !search || `${tpl.name}\n${tpl.subject}\n${tpl.body}`.toLowerCase().includes(search);
  const sorted = (list: EmailTemplateRow[]) =>
    [...list].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'recent' ? b.updatedAt.localeCompare(a.updatedAt) : b.useCount - a.useCount || a.name.localeCompare(b.name)));
  const totalUses = data.templates.reduce((n, x) => n + x.useCount, 0);
  const groups: { key: string; activity: EmailActivityRow | null; list: EmailTemplateRow[] }[] =
    activity === 'all'
      ? [
          ...data.activities.map((a) => ({ key: a.id, activity: a, list: sorted(data.templates.filter((x) => inActivity(x, a.id) && matches(x))) })),
          { key: OTHER, activity: null, list: sorted(others.filter(matches)) },
        ].filter((g) => g.list.length > 0 || (!search && g.activity))
      : [{ key: activity, activity: data.activities.find((a) => a.id === activity) ?? null, list: sorted(data.templates.filter((x) => inActivity(x, activity) && matches(x))) }];

  return (
    <div className="space-y-6">
      <Hero data={data} totalUses={totalUses} onNewTemplate={() => setEditing('new')} onNewActivity={() => setActivityDialog('new')} />

      <section aria-label={t('Activities')} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-label={t('Activities')}>
          <ActivityTile
            name={t('All templates')}
            description={t('Every template you can use, grouped by activity.')}
            count={data.templates.length}
            color="slate"
            icon="mail"
            Icon={Layers}
            active={activity === 'all'}
            onClick={() => setActivity('all')}
          />
          {data.activities.map((a) => (
            <ActivityTile
              key={a.id}
              name={a.name}
              description={a.description}
              count={a.templates}
              color={a.color}
              icon={a.icon}
              active={activity === a.id}
              onClick={() => setActivity(a.id)}
              onEdit={data.can.manageActivities ? () => setActivityDialog(a) : undefined}
            />
          ))}
          {others.length > 0 && (
            <ActivityTile name={t('Other')} description={t('Templates not in an activity.')} count={others.length} {...OTHER_ACTIVITY} active={activity === OTHER} onClick={() => setActivity(OTHER)} />
          )}
          {data.can.write && (
            <button
              type="button"
              onClick={() => setActivityDialog('new')}
              className="flex min-h-24 items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border p-4 text-sm font-medium text-muted-foreground transition hover:border-primary hover:text-primary"
            >
              <Plus className="size-4" aria-hidden /> {t('Add an activity')}
            </button>
          )}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search templates')} aria-label={t('Search templates')} className="ps-9" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="whitespace-nowrap text-muted-foreground">{t('Sort by')}</span>
          <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t('Sort by')}>
            <option value="used">{t('Most used')}</option>
            <option value="name">{t('Name')}</option>
            <option value="recent">{t('Recently changed')}</option>
          </Select>
        </label>
      </div>

      {groups.every((g) => g.list.length === 0) ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center">
          <LayoutTemplate className="mx-auto size-10 text-muted-foreground" aria-hidden />
          <p className="mt-3 font-medium">{search ? t('No templates match your search.') : t('No templates in this activity yet.')}</p>
          {data.can.write && !search && (
            <Button className="mt-4" onClick={() => setEditing('new')}>
              <Plus /> {t('New template')}
            </Button>
          )}
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-labelledby={`group-${g.key}`} className="space-y-3">
            <GroupHeading id={`group-${g.key}`} activity={g.activity} count={g.list.length} />
            {g.list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{t('No templates in this activity yet.')}</p>
            ) : (
              <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {g.list.map((tpl) => (
                  <li key={tpl.id}>
                    <TemplateCard tpl={tpl} activity={g.activity} can={data.can} onPreview={() => setPreviewing(tpl)} onEdit={(x) => setEditing(x)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}

      {editing && (
        <TemplateEditor
          key={editing === 'new' ? 'new' : editing.id}
          template={editing === 'new' ? null : editing}
          activities={data.activities}
          defaultActivity={activity !== 'all' && activity !== OTHER ? activity : null}
          canShare={data.can.share}
          onClose={() => setEditing(null)}
        />
      )}
      {previewing && <PreviewDialog tpl={previewing} activity={data.activities.find((a) => a.id === previewing.activityId) ?? null} onClose={() => setPreviewing(null)} />}
      {activityDialog && (
        <ActivityDialog
          activity={activityDialog === 'new' ? null : activityDialog}
          onClose={() => setActivityDialog(null)}
          onDeleted={() => {
            setActivity('all');
            setActivityDialog(null);
          }}
        />
      )}
    </div>
  );
}

function Hero({ data, totalUses, onNewTemplate, onNewActivity }: { data: EmailTemplateLibrary; totalUses: number; onNewTemplate: () => void; onNewActivity: () => void }) {
  const t = useT();
  const stats = [
    [String(data.templates.length), t('Templates')],
    [String(data.activities.length), t('Activities')],
    [String(totalUses), t('Times used')],
  ] as const;
  return (
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-700 via-violet-700 to-fuchsia-700 p-6 text-white shadow-lg sm:p-8">
      <div className="pointer-events-none absolute -end-16 -top-20 size-64 rounded-full bg-white/10 blur-2xl" aria-hidden />
      <div className="pointer-events-none absolute -bottom-24 start-1/3 size-72 rounded-full bg-fuchsia-400/20 blur-3xl" aria-hidden />
      <div className="relative flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl space-y-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium backdrop-blur">
            <Sparkles className="size-3.5" aria-hidden /> {t('Ready-made emails for every activity')}
          </span>
          <div className="flex items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t('Email templates')}</h1>
            <span className="rounded-full bg-white/90 text-slate-900">
              <PageHelp />
            </span>
          </div>
          <p className="text-white/85">{t('Pick a template while writing in Mail or on any contact, and the recipient’s name fills itself in. Group templates by activity and add your own.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.can.write && (
            <Button onClick={onNewTemplate} className="bg-white text-indigo-800 hover:bg-white/90">
              <Plus /> {t('New template')}
            </Button>
          )}
          {data.can.write && (
            <Button variant="outline" onClick={onNewActivity} className="border-white/40 bg-white/10 text-white hover:bg-white/20 hover:text-white">
              <Layers /> {t('New activity')}
            </Button>
          )}
        </div>
      </div>
      <dl className="relative mt-6 grid max-w-lg grid-cols-3 gap-3">
        {stats.map(([value, label]) => (
          <div key={label} className="rounded-2xl bg-white/10 px-4 py-3 backdrop-blur">
            <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
            <dt className="text-xs text-white/80">{label}</dt>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ActivityTile({
  name,
  description,
  count,
  color,
  icon,
  Icon,
  active,
  onClick,
  onEdit,
}: {
  name: string;
  description: string;
  count: number;
  color: EmailActivityColor;
  icon: EmailActivityIcon;
  Icon?: typeof Layers;
  active: boolean;
  onClick: () => void;
  onEdit?: () => void;
}) {
  const t = useT();
  const Glyph = Icon ?? ACTIVITY_ICON[icon];
  const tone = ACTIVITY_TONE[color];
  return (
    <div className="relative">
      <button
        type="button"
        role="radio"
        aria-checked={active}
        data-testid="activity-tile"
        onClick={onClick}
        className={cn(
          'flex h-full min-h-24 w-full items-start gap-3 rounded-2xl border bg-surface p-4 text-start transition hover:-translate-y-0.5 hover:shadow-md',
          active ? cn('border-transparent shadow-md ring-2', tone.ring) : 'border-border',
        )}
      >
        <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow', tone.tile)} aria-hidden>
          <Glyph className="size-5" />
        </span>
        <span className="min-w-0 flex-1 pe-6">
          <span className="flex items-center gap-2">
            <span className="truncate font-semibold">{name}</span>
            <span className={cn('rounded-full px-2 text-xs font-semibold tabular-nums', tone.soft, tone.text)}>{count}</span>
          </span>
          {description && <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{description}</span>}
        </span>
      </button>
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={t('Edit {name}', { name })}
          className="absolute end-2 top-2 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Pencil className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function GroupHeading({ id, activity, count }: { id: string; activity: EmailActivityRow | null; count: number }) {
  const t = useT();
  const look = activity ?? OTHER_ACTIVITY;
  const Icon = ACTIVITY_ICON[look.icon];
  return (
    <h2 id={id} className="flex items-center gap-2 text-lg font-semibold">
      <span className={cn('grid size-7 place-items-center rounded-lg bg-gradient-to-br text-white', ACTIVITY_TONE[look.color].tile)} aria-hidden>
        <Icon className="size-4" />
      </span>
      {activity?.name ?? t('Other')}
      <span className="text-sm font-normal text-muted-foreground">({count})</span>
    </h2>
  );
}

/** Body text with merge fields shown as small labelled pills, the way the recipient's details will slot in. */
function LetterText({ text, className }: { text: string; className?: string }) {
  const t = useT();
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return (
    <p className={cn('whitespace-pre-wrap break-words', className)}>
      {parts.map((part, i) => {
        const m = part.match(/^\{\{\s*([a-z0-9_.]+)\s*(?:\|[^}]*)?\}\}$/);
        if (!m) return part;
        const label = (MERGE_FIELDS as Record<string, string>)[m[1]!];
        return (
          <span key={i} className="mx-0.5 inline-flex items-center rounded-md bg-primary/10 px-1.5 text-[0.85em] font-medium text-primary">
            {label ? t.maybe(label) : m[1]}
          </span>
        );
      })}
    </p>
  );
}

function TemplateCard({
  tpl,
  activity,
  can,
  onPreview,
  onEdit,
}: {
  tpl: EmailTemplateRow;
  activity: EmailActivityRow | null;
  can: EmailTemplateLibrary['can'];
  onPreview: () => void;
  onEdit: (tpl: EmailTemplateRow) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const me = useSession().data?.user.id;
  const mayDelete = useCanDelete('email_templates');
  const look = activity ?? OTHER_ACTIVITY;
  const tone = ACTIVITY_TONE[look.color];
  const Icon = ACTIVITY_ICON[look.icon];
  const editable = can.write && (tpl.owner?.id === me || can.share);
  const refresh = () => qc.invalidateQueries({ queryKey: ['email-templates'] });
  const duplicate = useMutation({ mutationFn: () => api<EmailTemplateRow>(`/email-templates/${tpl.id}/duplicate`, { method: 'POST' }), onSuccess: async (copy) => { await refresh(); onEdit(copy); } });
  const restore = useMutation({ mutationFn: () => api(`/email-templates/${tpl.id}/restore`, { method: 'POST' }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api(`/email-templates/${tpl.id}`, { method: 'DELETE' }), onSuccess: refresh });
  const error = duplicate.error ?? restore.error ?? remove.error;
  return (
    <article data-testid="template-card" aria-label={tpl.name} className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
      <div className={cn('h-1.5 bg-gradient-to-r', tone.tile)} aria-hidden />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start gap-3">
          <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow', tone.tile)} aria-hidden>
            <Icon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold leading-tight">{tpl.name}</h3>
            <div className="mt-1 flex flex-wrap gap-1">
              {tpl.starterKey && (
                <Badge tone="warning">
                  <Sparkles className="me-1 size-3" aria-hidden /> {t('Ready-made')}
                </Badge>
              )}
              {tpl.shared ? (
                <Badge tone="primary">
                  <Users className="me-1 size-3" aria-hidden /> {t('Shared')}
                </Badge>
              ) : (
                <Badge>
                  <UserRound className="me-1 size-3" aria-hidden /> {t('Only you')}
                </Badge>
              )}
              {tpl.design && <Badge tone="accent">{t('Designed')}</Badge>}
            </div>
          </div>
          {(editable || can.write) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label={t('More actions for {name}', { name: tpl.name })}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => duplicate.mutate()}>
                  <Copy className="size-4" /> {t('Duplicate')}
                </DropdownMenuItem>
                {editable && tpl.starterKey && (
                  <DropdownMenuItem onSelect={() => restore.mutate()}>
                    <RotateCcw className="size-4" /> {t('Restore original text')}
                  </DropdownMenuItem>
                )}
                {editable && mayDelete && (
                  <DropdownMenuItem onSelect={() => remove.mutate()} className="text-critical">
                    <Trash2 className="size-4" /> {t('Delete')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="flex-1 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{t('Subject')}:</span> {tpl.subject}
          </p>
          <LetterText text={tpl.body} className="mt-2 line-clamp-6 text-muted-foreground" />
        </div>
        <p className="text-xs text-muted-foreground">{tpl.useCount > 0 ? t.plural('count.timesUsed', tpl.useCount) : t('Not used yet')}</p>
        {error && <p className="text-xs text-critical">{error.message}</p>}
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm">
            <Link href={`/app/communication?template=${tpl.id}&templateName=${encodeURIComponent(tpl.name)}`} aria-label={t('Write an email with {name}', { name: tpl.name })}>
              <Send /> {t('Write email')}
            </Link>
          </Button>
          <Button size="sm" variant="outline" onClick={onPreview} aria-label={t('Preview {name}', { name: tpl.name })}>
            <Eye /> {t('Preview')}
          </Button>
          {editable && (
            <Button size="sm" variant="ghost" onClick={() => onEdit(tpl)} aria-label={t('Edit {name}', { name: tpl.name })}>
              <Pencil /> {t('Edit')}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

function PreviewDialog({ tpl, activity, onClose }: { tpl: EmailTemplateRow; activity: EmailActivityRow | null; onClose: () => void }) {
  const t = useT();
  const user = useSession().data?.user;
  const values = { ...SAMPLE, sender_name: user?.name, sender_first_name: user?.name?.split(/\s+/)[0], sender_email: user?.email };
  const look = activity ?? OTHER_ACTIVITY;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl p-0">
        <div className={cn('bg-gradient-to-r p-5 text-white', ACTIVITY_TONE[look.color].tile)}>
          <DialogTitle className="text-lg font-semibold">{tpl.name}</DialogTitle>
          <DialogDescription className="text-sm text-white/85">{t('How it reads for a sample recipient, {name}.', { name: SAMPLE.full_name })}</DialogDescription>
        </div>
        <div className="space-y-3 p-5" data-testid="template-preview">
          <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t('To')}</dt>
            <dd>
              {SAMPLE.full_name} &lt;{SAMPLE.email}&gt;
            </dd>
            <dt className="text-muted-foreground">{t('Subject')}</dt>
            <dd className="font-medium">{renderMerge(tpl.subject, values).text}</dd>
          </dl>
          <div className="rounded-xl border border-border bg-background p-4 text-sm leading-relaxed">
            <p className="whitespace-pre-wrap break-words">{renderMerge(tpl.body, values).text}</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {t('Close')}
            </Button>
            <Button asChild>
              <Link href={`/app/communication?template=${tpl.id}&templateName=${encodeURIComponent(tpl.name)}`}>
                <Send /> {t('Write email')}
              </Link>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TemplateEditor({
  template,
  activities,
  defaultActivity,
  canShare,
  onClose,
}: {
  template: EmailTemplateRow | null;
  activities: EmailActivityRow[];
  defaultActivity: string | null;
  canShare: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const user = useSession().data?.user;
  const [v, setV] = useState({
    name: template?.name ?? '',
    subject: template?.subject ?? '',
    body: template?.body ?? 'Hi {{first_name|there}},\n\n',
    activityId: template ? (template.activityId ?? '') : (defaultActivity ?? activities[0]?.id ?? ''),
    shared: template?.shared ?? false,
  });
  const designed = !!template?.design;
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const last = useRef<'subject' | 'body'>('body');
  const save = useMutation({
    mutationFn: () =>
      api<EmailTemplateRow>(template ? `/email-templates/${template.id}` : '/email-templates', {
        method: template ? 'PUT' : 'POST',
        json: {
          name: v.name,
          subject: v.subject,
          body: designed ? '' : v.body,
          design: template?.design ?? null,
          shared: v.shared,
          activityId: v.activityId || null,
          category: null,
          campaignId: template?.campaign?.id ?? null,
        },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['email-templates'] });
      onClose();
    },
  });
  // Put the cursor after an inserted field as soon as the new text is on screen, before the next key press.
  const caret = useRef<{ el: HTMLInputElement | HTMLTextAreaElement | null; at: number } | null>(null);
  useLayoutEffect(() => {
    const c = caret.current;
    if (!c?.el) return;
    caret.current = null;
    c.el.focus();
    c.el.setSelectionRange(c.at, c.at);
  });
  const insert = (tag: string) => {
    const el = last.current === 'subject' ? subjectRef.current : bodyRef.current;
    const key = last.current;
    const text = `{{${tag}}}`;
    const current = v[key];
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    setV({ ...v, [key]: current.slice(0, start) + text + current.slice(end) });
    caret.current = { el, at: start + text.length };
  };
  const values = { ...SAMPLE, sender_name: user?.name, sender_first_name: user?.name?.split(/\s+/)[0], sender_email: user?.email };
  const activity = activities.find((a) => a.id === v.activityId) ?? null;
  const look = activity ?? OTHER_ACTIVITY;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-5xl p-6" data-testid="template-editor">
        <DialogTitle className="text-lg font-semibold">{template ? t('Edit {name}', { name: template.name }) : t('New template')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('Use the field buttons to add the recipient’s name and other details. They are filled in when you pick the template while writing.')}</DialogDescription>
        <form
          className="mt-4 grid gap-6 lg:grid-cols-[1fr,minmax(0,0.9fr)]"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-4">
            <Field id="lib-tpl-name" label={t('Template name')}>
              <Input required maxLength={120} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder={t('For example: Loop in Bids Team')} />
            </Field>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('Activity')}</legend>
              <div className="flex flex-wrap gap-2">
                {[...activities, null].map((a) => {
                  const id = a?.id ?? '';
                  const l = a ?? OTHER_ACTIVITY;
                  const Icon = ACTIVITY_ICON[l.icon];
                  const on = v.activityId === id;
                  return (
                    <label
                      key={id || OTHER}
                      className={cn('relative inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', on ? 'border-primary bg-primary/10 font-medium' : 'border-border hover:bg-muted')}
                    >
                      <input type="radio" name="lib-tpl-activity" className="sr-only" checked={on} onChange={() => setV({ ...v, activityId: id })} />
                      <span className={cn('grid size-5 place-items-center rounded-md bg-gradient-to-br text-white', ACTIVITY_TONE[l.color].tile)} aria-hidden>
                        <Icon className="size-3" />
                      </span>
                      {a?.name ?? t('Other')}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <Field id="lib-tpl-subject" label={t('Subject')}>
              <Input ref={subjectRef} required maxLength={200} value={v.subject} onFocus={() => (last.current = 'subject')} onChange={(e) => setV({ ...v, subject: e.target.value })} />
            </Field>
            {designed ? (
              <p className="rounded-xl border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
                {t('This template is designed with blocks. Change its content in Email Sequences, under Templates.')}{' '}
                <Link href="/app/sequences?tab=templates" className="text-primary underline underline-offset-2">
                  {t('Open Email Sequences')}
                </Link>
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">{t('Insert field')}:</span>
                  {FIELD_BUTTONS.map((f) => (
                    <button key={f} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(f)} className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs hover:border-primary hover:text-primary">
                      + {t.maybe(MERGE_FIELDS[f])}
                    </button>
                  ))}
                </div>
                <Field id="lib-tpl-body" label={t('Message')}>
                  <Textarea ref={bodyRef} required className="min-h-56 font-[inherit] leading-relaxed" maxLength={20_000} value={v.body} onFocus={() => (last.current = 'body')} onChange={(e) => setV({ ...v, body: e.target.value })} />
                </Field>
              </div>
            )}
            {canShare ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={v.shared} onChange={(e) => setV({ ...v, shared: e.target.checked })} />
                <span>
                  <span className="font-medium">{t('Share with the workspace')}</span>
                  <span className="block text-xs text-muted-foreground">{t('Everyone in the workspace can use it. Only you and marketing managers can change it.')}</span>
                </span>
              </label>
            ) : (
              <p className="text-xs text-muted-foreground">{t('Your templates are only visible to you.')}</p>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">{t('Live preview')}</p>
            <div className="overflow-hidden rounded-2xl border border-border shadow-sm" data-testid="editor-preview">
              <div className={cn('flex items-center gap-2 bg-gradient-to-r px-4 py-2 text-sm text-white', ACTIVITY_TONE[look.color].tile)}>
                {(() => {
                  const Icon = ACTIVITY_ICON[look.icon];
                  return <Icon className="size-4" aria-hidden />;
                })()}
                {activity?.name ?? t('Other')}
              </div>
              <div className="space-y-2 bg-background p-4 text-sm">
                <p className="text-xs text-muted-foreground">
                  {t('To')}: {SAMPLE.full_name} &lt;{SAMPLE.email}&gt;
                </p>
                <p className="font-semibold">{renderMerge(v.subject, values).text || t('Subject')}</p>
                <hr className="border-border" />
                <p className="whitespace-pre-wrap break-words leading-relaxed">{renderMerge(designed ? (template?.body ?? '') : v.body, values).text}</p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 lg:col-span-2">
            {save.error && (
              <p role="alert" className="me-auto text-sm text-critical">
                {save.error.message}
              </p>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" />} {template ? t('Save changes') : t('Create template')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ActivityDialog({ activity, onClose, onDeleted }: { activity: EmailActivityRow | null; onClose: () => void; onDeleted: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const mayDelete = useCanDelete('email_templates');
  const [v, setV] = useState({ name: activity?.name ?? '', description: activity?.description ?? '', color: activity?.color ?? ('emerald' as EmailActivityColor), icon: activity?.icon ?? ('mail' as EmailActivityIcon) });
  const save = useMutation({
    mutationFn: () => api(activity ? `/email-templates/activities/${activity.id}` : '/email-templates/activities', { method: activity ? 'PUT' : 'POST', json: v }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['email-templates'] });
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/email-templates/activities/${activity!.id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['email-templates'] });
      onDeleted();
    },
  });
  const tone = ACTIVITY_TONE[v.color];
  const Icon = ACTIVITY_ICON[v.icon];
  const colorNames = useMemo(
    () => ({ amber: t('Amber'), blue: t('Blue'), violet: t('Violet'), emerald: t('Green'), rose: t('Rose'), cyan: t('Cyan'), orange: t('Orange'), slate: t('Slate') }) satisfies Record<EmailActivityColor, string>,
    [t],
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg p-6" data-testid="activity-dialog">
        <DialogTitle className="text-lg font-semibold">{activity ? t('Edit {name}', { name: activity.name }) : t('New activity')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('An activity groups templates for one kind of work, such as Bids or Project management.')}</DialogDescription>
        <form
          className="mt-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="flex items-center gap-3 rounded-2xl border border-border p-3" aria-hidden>
            <span className={cn('grid size-12 place-items-center rounded-xl bg-gradient-to-br text-white shadow', tone.tile)}>
              <Icon className="size-6" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">{v.name || t('Activity name')}</span>
              <span className="block truncate text-xs text-muted-foreground">{v.description || t('A short description')}</span>
            </span>
          </div>
          <Field id="activity-name" label={t('Activity name')}>
            <Input required maxLength={40} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder={t('For example: Invoicing')} />
          </Field>
          <Field id="activity-description" label={t('Description (optional)')}>
            <Input maxLength={160} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </Field>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('Colour')}</legend>
            <div className="flex flex-wrap gap-2">
              {EMAIL_ACTIVITY_COLORS.map((c) => (
                <label key={c} className={cn('relative cursor-pointer rounded-full p-0.5 ring-offset-2 ring-offset-background has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', v.color === c && 'ring-2 ring-foreground')}>
                  <input type="radio" name="activity-color" className="sr-only" checked={v.color === c} onChange={() => setV({ ...v, color: c })} aria-label={colorNames[c]} />
                  <span className={cn('block size-8 rounded-full bg-gradient-to-br', ACTIVITY_TONE[c].tile)} />
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('Icon')}</legend>
            <div className="grid grid-cols-6 gap-2">
              {EMAIL_ACTIVITY_ICONS.map((i) => {
                const I = ACTIVITY_ICON[i];
                return (
                  <label key={i} className={cn('relative grid h-11 cursor-pointer place-items-center rounded-xl border transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', v.icon === i ? cn('border-transparent ring-2', tone.ring, tone.soft) : 'border-border hover:bg-muted')}>
                    <input type="radio" name="activity-icon" className="sr-only" checked={v.icon === i} onChange={() => setV({ ...v, icon: i })} aria-label={i} />
                    <I className="size-5" aria-hidden />
                  </label>
                );
              })}
            </div>
          </fieldset>
          {(save.error || remove.error) && (
            <p role="alert" className="text-sm text-critical">
              {(save.error ?? remove.error)!.message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {activity && mayDelete && (
              <Button type="button" variant="ghost" className="me-auto text-critical" onClick={() => remove.mutate()} disabled={remove.isPending}>
                <Trash2 /> {t('Delete activity')}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" />} {activity ? t('Save changes') : t('Add activity')}
            </Button>
          </div>
          {activity && <p className="text-xs text-muted-foreground">{t('Deleting an activity keeps its templates. They move to Other.')}</p>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
