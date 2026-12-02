'use client';

import { Button, Input, cn } from '@dealflow/ui';
import { placeTemplateText, type EmailTemplateRow, type TemplatePreview, type TemplateUseInput } from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { LayoutTemplate, Loader2, Search, Settings2, Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { ACTIVITY_ICON, ACTIVITY_TONE, OTHER_ACTIVITY, useTemplateLibrary } from './activity-style';

type Last = { id: string; text: string; subject: string; key: string };

/**
 * Fills a library template (ADR 0113) into an email being written. The recipient's name comes from the CRM record or
 * the typed address; picking another template swaps the last one, and changing the recipient refills it while its text
 * is untouched. `subject` is set when the email has no subject yet (or still has the last template's subject).
 */
export function useTemplateFill({
  recipient,
  setBody,
  setSubject,
  fillSubject,
}: {
  recipient: () => TemplateUseInput;
  setBody: (fn: (current: string) => string) => void;
  setSubject: (fn: (current: string) => string) => void;
  /** False for a reply, which keeps its "Re:" subject. */
  fillSubject: boolean;
}) {
  const last = useRef<Last | null>(null);
  const [filled, setFilled] = useState<{ name: string; recipient: TemplatePreview['recipient']; missing: string[] } | null>(null);
  const fill = useMutation({
    mutationFn: ({ tpl, refresh }: { tpl: Pick<EmailTemplateRow, 'id' | 'name'>; refresh?: boolean }) =>
      api<TemplatePreview>(`/email-templates/${tpl.id}/use`, { method: 'POST', json: { ...recipient(), ...(refresh ? { refresh: true } : {}) } }).then((p) => ({ p, tpl })),
    onSuccess: ({ p, tpl }) => {
      const previous = last.current;
      setBody((current) => placeTemplateText(current, p.body, previous?.text ?? null));
      if (fillSubject) setSubject((current) => (!current.trim() || current === previous?.subject ? p.subject : current));
      last.current = { id: tpl.id, text: p.body, subject: p.subject, key: keyOf(recipient()) };
      setFilled({ name: tpl.name, recipient: p.recipient, missing: p.missing });
    },
  });
  return {
    pick: (tpl: Pick<EmailTemplateRow, 'id' | 'name'>) => fill.mutate({ tpl }),
    /** Call when the recipient changes: refills the last template if the person has not edited its text. */
    recipientChanged: (body: string) => {
      const l = last.current;
      if (!l || fill.isPending || keyOf(recipient()) === l.key || !body.startsWith(l.text)) return;
      fill.mutate({ tpl: { id: l.id, name: filled?.name ?? '' }, refresh: true });
    },
    filled,
    pending: fill.isPending ? (fill.variables?.tpl.id ?? null) : null,
    error: fill.error,
  };
}

const keyOf = (r: TemplateUseInput) => [r.contactId ?? '', r.leadId ?? '', (r.to ?? '').toLowerCase(), r.toName ?? ''].join('|');

/** The template shelf shown inside a compose window: activities as chips, then the templates as cards. */
export function TemplatePanel({ onPick, pending, onClose }: { onPick: (tpl: EmailTemplateRow) => void; pending: string | null; onClose: () => void }) {
  const t = useT();
  const lib = useTemplateLibrary();
  const [activity, setActivity] = useState<string>('all');
  const [q, setQ] = useState('');
  const activities = useMemo(() => lib.data?.activities ?? [], [lib.data]);
  const byId = useMemo(() => new Map(activities.map((a) => [a.id, a])), [activities]);
  const hasOther = (lib.data?.templates ?? []).some((x) => !x.activityId || !byId.has(x.activityId));
  const shown = (lib.data?.templates ?? []).filter((x) => {
    if (activity === 'other' ? x.activityId && byId.has(x.activityId) : activity !== 'all' && x.activityId !== activity) return false;
    const s = q.trim().toLowerCase();
    return !s || `${x.name}\n${x.subject}\n${x.body}`.toLowerCase().includes(s);
  });
  return (
    <section aria-label={t('Email templates')} data-testid="template-panel" className="space-y-3 rounded-2xl border border-border bg-gradient-to-br from-primary/5 via-surface to-accent/5 p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-2 text-sm font-semibold">
          <LayoutTemplate className="size-4 text-primary" aria-hidden /> {t('Choose a template')}
        </span>
        <div className="relative ms-auto min-w-40 flex-1 sm:max-w-56">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search templates')} aria-label={t('Search templates')} className="h-8 ps-8 text-sm" />
        </div>
        <Link href="/app/email-templates" className="inline-flex items-center gap-1 text-xs font-medium text-primary underline underline-offset-2">
          <Settings2 className="size-3.5" aria-hidden /> {t('Manage templates')}
        </Link>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label={t('Close templates')}>
          <X />
        </Button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="radiogroup" aria-label={t('Activity')}>
        <Chip active={activity === 'all'} onClick={() => setActivity('all')} label={t('All')} count={lib.data?.templates.length} />
        {activities.map((a) => {
          const Icon = ACTIVITY_ICON[a.icon];
          return (
            <Chip key={a.id} active={activity === a.id} onClick={() => setActivity(a.id)} label={a.name} count={a.templates}>
              <span className={cn('grid size-5 place-items-center rounded-md bg-gradient-to-br text-white', ACTIVITY_TONE[a.color].tile)} aria-hidden>
                <Icon className="size-3" />
              </span>
            </Chip>
          );
        })}
        {hasOther && <Chip active={activity === 'other'} onClick={() => setActivity('other')} label={t('Other')} />}
      </div>
      {lib.isPending ? (
        <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden /> {t('Loading templates…')}
        </p>
      ) : lib.error ? (
        <p className="text-sm text-critical">{lib.error.message}</p>
      ) : shown.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground">{q ? t('No templates match your search.') : t('No templates in this activity yet.')}</p>
      ) : (
        <ul className="grid max-h-72 gap-2 overflow-y-auto sm:grid-cols-2">
          {shown.map((tpl) => {
            const a = tpl.activityId ? byId.get(tpl.activityId) : undefined;
            const look = a ?? OTHER_ACTIVITY;
            const Icon = ACTIVITY_ICON[look.icon];
            return (
              <li key={tpl.id}>
                <button
                  type="button"
                  data-testid="template-option"
                  disabled={!!pending}
                  onClick={() => onPick(tpl)}
                  className="group relative flex h-full w-full gap-3 overflow-hidden rounded-xl border border-border bg-surface p-3 text-start transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <span className={cn('absolute inset-y-0 start-0 w-1', ACTIVITY_TONE[look.color].bar)} aria-hidden />
                  <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white shadow', ACTIVITY_TONE[look.color].tile)} aria-hidden>
                    {pending === tpl.id ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <span className="truncate">{tpl.name}</span>
                      {tpl.starterKey && <Sparkles className="size-3.5 shrink-0 text-warning" aria-label={t('Ready-made')} />}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{a?.name ?? tpl.category ?? t('Other')}</span>
                    <span className="mt-1 line-clamp-2 text-xs text-muted-foreground">{tpl.body.replace(/\{\{\s*first_name[^}]*\}\}/g, `[${t('Name')}]`)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Chip({ active, onClick, label, count, children }: { active: boolean; onClick: () => void; label: string; count?: number; children?: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition',
        active ? 'border-primary bg-primary text-primary-foreground shadow' : 'border-border bg-surface hover:bg-muted',
      )}
    >
      {children}
      {label}
      {count !== undefined && <span className={cn('rounded-full px-1.5 tabular-nums', active ? 'bg-primary-foreground/20' : 'bg-muted')}>{count}</span>}
    </button>
  );
}

/** One line under the message: who the template was filled for, and the merge fields that had no value. */
export function TemplateFilledNote({ filled, error }: { filled: ReturnType<typeof useTemplateFill>['filled']; error: Error | null }) {
  const t = useT();
  if (error) return <p className="text-xs text-critical">{error.message}</p>;
  if (!filled) return null;
  return (
    <div className="space-y-0.5 text-xs" data-testid="template-filled">
      <p className="text-muted-foreground">
        {filled.recipient
          ? t('{template} filled in for {name}.', { template: filled.name, name: filled.recipient.name })
          : t('{template} added. Add the recipient to fill in their name.', { template: filled.name })}
      </p>
      {filled.missing.length > 0 && <p className="text-warning">{t('No value for {fields}. Fill these in before sending.', { fields: filled.missing.join(', ') })}</p>}
    </div>
  );
}
