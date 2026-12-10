'use client';

import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, cn, Input } from '@dealflow/ui';
import {
  ALWAYS_KEPT_SECTIONS,
  FEATURE_BY_KEY,
  type FeatureKey,
  hiddenSectionsFor,
  MENU_LABEL_MAX,
  SECTION_STATE_HINT,
  SECTION_STATE_LABEL,
  SECTION_STATE_RANK,
  SECTION_STATES,
  type SectionState,
  sectionFeature,
  sectionLockable,
  sectionStateOf,
  WORKSPACE_LEVEL_LABEL,
  type WorkspaceRow,
  type WorkspaceTree,
} from '@dealflow/types';
import { Ban, Check, Eye, EyeOff, LayoutList, Loader2, Lock, type LucideIcon, RotateCcw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ErrorText } from '@/components/revenue/tabs';
import { useSwitchedOff } from '@/lib/features';
import { type MessageKey, useT } from '@/lib/i18n';
import { type ModuleDef, moduleHref, moduleKey, MODULES } from '@/lib/navigation';
import { sectionKey, useSetMenuLabels, useSetSections } from '@/lib/sections';

/*
 * Menu sections (ADR 0135): one screen where the Super Workspace (or a manager, for its own executives) chooses with one
 * click, for every section of the menu and every workspace below it, Show, Lock, Hide or Remove, and renames sections
 * for the organisation. Each click is saved at once and reaches the people of that workspace while they work. Only what
 * SampForce gave the organisation, and the workspace above has, can be handed down; the API checks everything again.
 */

const GROUPS: ModuleDef['group'][] = ['Workspace', 'Engage', 'Intelligence', 'Revenue', 'Organization'];

const STATE_ICON: Record<SectionState, LucideIcon> = { show: Eye, lock: Lock, hide: EyeOff, remove: Ban };
const STATE_TONE: Record<SectionState, string> = {
  show: 'bg-success text-white border-success',
  lock: 'bg-warning text-white border-warning',
  hide: 'bg-slate-500 text-white border-slate-500',
  remove: 'bg-critical text-white border-critical',
};

type Cell =
  | { kind: 'kept' }
  | { kind: 'unavailable'; why: 'console' | 'parent'; parent: string }
  | { kind: 'open'; state: SectionState; floor: SectionState; lockable: boolean };

/** The sections in the menu, in menu order: everything the caller's own workspace has and SampForce has not switched off. */
function useMenuSections(): ModuleDef[] {
  const switchedOff = useSwitchedOff();
  return MODULES.filter((m) => m.inMenu !== false && m.status === 'available' && !switchedOff(moduleHref(m)));
}

export function SectionsGrid({ tree }: { tree: WorkspaceTree }) {
  const t = useT();
  const sections = useMenuSections();
  const setSections = useSetSections();
  const setLabels = useSetMenuLabels();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<string>('');

  const byId = useMemo(() => new Map(tree.workspaces.map((w) => [w.id, w])), [tree.workspaces]);
  const columns = useMemo(
    () => tree.workspaces.filter((w) => w.editable && w.level !== 'SUPER' && !w.deactivatedAt).sort((a, b) => (a.level === b.level ? a.name.localeCompare(b.name) : a.level === 'MANAGER' ? -1 : 1)),
    [tree.workspaces],
  );
  const parentOf = (w: WorkspaceRow): WorkspaceRow => (w.parentId ? byId.get(w.parentId) : undefined) ?? tree.mine;
  const defaultLabel = (m: ModuleDef) => t(moduleKey(m) as MessageKey);
  const labelOf = (m: ModuleDef) => tree.menuLabels[sectionKey(m)] ?? defaultLabel(m);

  /** Whether the Console withholds a feature from a level (W3 modules, R8 sections), the same way the editor does. */
  const consoleWithholds = (level: WorkspaceRow['level'], f: FeatureKey): boolean => {
    if (level === 'SUPER') return false;
    const modules = level === 'MANAGER' ? tree.rules.managerModules : tree.rules.executiveModules;
    if (!modules.includes(FEATURE_BY_KEY[f].group)) return true;
    const hidden = new Set<string>(hiddenSectionsFor(level, tree.rules));
    for (let k: FeatureKey | undefined = f; k; k = FEATURE_BY_KEY[k]?.parent) if (hidden.has(k)) return true;
    return false;
  };

  const cellOf = (w: WorkspaceRow, m: ModuleDef): Cell => {
    const slug = sectionKey(m);
    if (ALWAYS_KEPT_SECTIONS.includes(slug)) return { kind: 'kept' };
    const parent = parentOf(w);
    const f = sectionFeature(slug);
    if (f && consoleWithholds(w.level, f)) return { kind: 'unavailable', why: 'console', parent: parent.name };
    if (f && !parent.features.includes(f)) return { kind: 'unavailable', why: 'parent', parent: parent.name };
    const floor = parent.level === 'SUPER' ? 'show' : sectionStateOf(slug, parent.features, parent.effectiveSections);
    if (floor === 'remove') return { kind: 'unavailable', why: 'parent', parent: parent.name };
    return { kind: 'open', state: sectionStateOf(slug, w.features, w.effectiveSections), floor, lockable: sectionLockable(slug) };
  };

  const apply = (ids: string[], slugs: string[], state: SectionState, key: string, what: string) => {
    if (!ids.length || !slugs.length) return;
    setBusy(key);
    setSaved('');
    setSections.mutate(
      { workspaceIds: ids, sections: Object.fromEntries(slugs.map((s) => [s, state])) },
      {
        onSuccess: () => setSaved(t('Saved: {what}. It shows in their workspace now.', { what })),
        onSettled: () => setBusy(null),
      },
    );
  };

  /** Workspaces of a row that can take `state` for this section. */
  const rowTargets = (m: ModuleDef, state: SectionState) =>
    columns.filter((w) => {
      const c = cellOf(w, m);
      return c.kind === 'open' && c.state !== state && SECTION_STATE_RANK[state] >= SECTION_STATE_RANK[c.floor] && (state !== 'lock' || c.lockable);
    });
  /** Sections of a column that can take `state`. */
  const columnTargets = (w: WorkspaceRow, state: SectionState) =>
    sections.filter((m) => {
      const c = cellOf(w, m);
      return c.kind === 'open' && c.state !== state && SECTION_STATE_RANK[state] >= SECTION_STATE_RANK[c.floor] && (state !== 'lock' || c.lockable);
    });

  const q = query.trim().toLowerCase();
  const shown = sections.filter((m) => !q || labelOf(m).toLowerCase().includes(q) || defaultLabel(m).toLowerCase().includes(q));
  const stateName = (s: SectionState) => t.maybe(SECTION_STATE_LABEL[s]);

  return (
    <Card id="sections" className="scroll-mt-20" data-sections-grid>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LayoutList className="size-5 text-primary" aria-hidden />
          {t('Menu sections for every workspace')}
        </CardTitle>
        <CardDescription>
          {t('One click decides what each workspace below yours sees in its menu. It is saved at once and shows in their SampForce straight away, without signing in again. You can only hand down what SampForce gave {company}.', { company: tree.organization.name })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4" aria-label={t('What each choice does')} data-sections-legend>
          {SECTION_STATES.map((s) => {
            const Icon = STATE_ICON[s];
            return (
              <li key={s} className="flex items-start gap-2 rounded-md border border-border p-2">
                <span className={cn('grid size-6 shrink-0 place-items-center rounded border', STATE_TONE[s])}>
                  <Icon className="size-3.5" aria-hidden />
                </span>
                <span>
                  <span className="font-semibold">{stateName(s)}</span>
                  <span className="block text-muted-foreground">{t.maybe(SECTION_STATE_HINT[s])}</span>
                </span>
              </li>
            );
          })}
        </ul>

        <div className="flex flex-wrap items-center gap-3">
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">{t('Find a section')}</span>
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="ps-8" placeholder={t('Find a section')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <p role="status" aria-live="polite" className="text-sm text-success" data-sections-saved>
            {saved && (
              <span className="inline-flex items-center gap-1">
                <Check className="size-4" aria-hidden />
                {saved}
              </span>
            )}
          </p>
        </div>
        <ErrorText error={setSections.error ?? setLabels.error} />

        {columns.length === 0 && (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground" data-sections-empty>
            {tree.canRenameSections
              ? t('There is no Manager or Executive Workspace below yours yet. Create one below, then choose its sections here. You can already rename sections.')
              : t('There is no Executive Workspace in your team yet.')}
          </p>
        )}

        <div className="max-h-[70vh] overflow-auto rounded-lg border border-border">
          <table className="w-full border-separate border-spacing-0 text-sm" data-sections-table>
            <thead className="sticky top-0 z-20 bg-card">
              <tr>
                <th scope="col" className="sticky start-0 z-30 min-w-52 border-b border-border bg-card px-3 py-2 text-start font-medium">
                  {t('Section')}
                </th>
                {tree.canRenameSections && (
                  <th scope="col" className="min-w-52 border-b border-border px-3 py-2 text-start font-medium">
                    {t('Name in the menu')}
                  </th>
                )}
                {columns.map((w) => (
                  <th key={w.id} scope="col" className="min-w-40 border-b border-s border-border px-2 py-2 text-center align-top font-medium" data-sections-column={w.name}>
                    <span className="block truncate">{w.name}</span>
                    <Badge tone={w.level === 'MANAGER' ? 'primary' : 'neutral'} className="mt-0.5">
                      {t.maybe(WORKSPACE_LEVEL_LABEL[w.level])}
                    </Badge>
                    <SetAll
                      label={t('All sections for {name}', { name: w.name })}
                      disabled={busy !== null}
                      onPick={(s) => apply([w.id], columnTargets(w, s).map(sectionKey), s, `col:${w.id}`, t('{state} every section for {name}', { state: stateName(s), name: w.name }))}
                    />
                  </th>
                ))}
                {columns.length > 1 && (
                  <th scope="col" className="min-w-36 border-b border-s border-border px-2 py-2 text-center font-medium">
                    {t('Every workspace')}
                  </th>
                )}
              </tr>
            </thead>
            {GROUPS.map((group) => {
              const rows = shown.filter((m) => m.group === group);
              if (!rows.length) return null;
              return (
                <tbody key={group}>
                  <tr>
                    <th colSpan={1 + (tree.canRenameSections ? 1 : 0) + columns.length + (columns.length > 1 ? 1 : 0)} scope="colgroup" className="sticky start-0 bg-muted/60 px-3 py-1 text-start text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      {t(`nav.group.${group}`)}
                    </th>
                  </tr>
                  {rows.map((m) => {
                    const slug = sectionKey(m);
                    const Icon = m.icon;
                    return (
                      <tr key={slug} data-section-row={slug} className="hover:bg-muted/30">
                        <th scope="row" className="sticky start-0 z-10 border-b border-border bg-card px-3 py-1.5 text-start font-normal">
                          <span className="flex items-center gap-2">
                            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                            <span className="truncate">{labelOf(m)}</span>
                          </span>
                        </th>
                        {tree.canRenameSections && (
                          <td className="border-b border-border px-3 py-1.5">
                            <RenameField
                              slug={slug}
                              current={tree.menuLabels[slug] ?? ''}
                              fallback={defaultLabel(m)}
                              disabled={setLabels.isPending}
                              onSave={(label) =>
                                setLabels.mutate(
                                  { labels: { [slug]: label || null } },
                                  { onSuccess: () => setSaved(label ? t('Renamed {from} to {to} for everyone.', { from: defaultLabel(m), to: label }) : t('{name} has its own name again.', { name: defaultLabel(m) })) },
                                )
                              }
                            />
                          </td>
                        )}
                        {columns.map((w) => (
                          <td key={w.id} className="border-b border-s border-border px-2 py-1.5 text-center">
                            <StateCell
                              cell={cellOf(w, m)}
                              section={labelOf(m)}
                              workspace={w.name}
                              busy={busy === `${w.id}:${slug}`}
                              disabled={busy !== null}
                              onPick={(s) => apply([w.id], [slug], s, `${w.id}:${slug}`, t('{section} is {state} for {name}', { section: labelOf(m), state: stateName(s).toLowerCase(), name: w.name }))}
                            />
                          </td>
                        ))}
                        {columns.length > 1 && (
                          <td className="border-b border-s border-border px-2 py-1.5 text-center">
                            {ALWAYS_KEPT_SECTIONS.includes(slug) ? (
                              <span className="text-xs text-muted-foreground">{t('Always shown')}</span>
                            ) : (
                              <SetAll
                                label={t('{section} for every workspace', { section: labelOf(m) })}
                                disabled={busy !== null}
                                lockable={sectionLockable(slug)}
                                onPick={(s) => apply(rowTargets(m, s).map((w) => w.id), [slug], s, `row:${slug}`, t('{section} is {state} for every workspace', { section: labelOf(m), state: stateName(s).toLowerCase() }))}
                              />
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('A workspace never gets more than the workspace above it: what a manager has locked or hidden stays at least locked or hidden for its executives. Sections marked Not available were not given by SampForce or by the workspace above.')}
        </p>
      </CardContent>
    </Card>
  );
}

/** Four buttons, one per state: one click saves. */
function StateCell({ cell, section, workspace, busy, disabled, onPick }: { cell: Cell; section: string; workspace: string; busy: boolean; disabled: boolean; onPick: (s: SectionState) => void }) {
  const t = useT();
  if (cell.kind === 'kept') return <span className="text-xs text-muted-foreground">{t('Always shown')}</span>;
  if (cell.kind === 'unavailable')
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-cell-state="unavailable" title={cell.why === 'console' ? t('Kept back by SampForce') : t('Not given to {parent}', { parent: cell.parent })}>
        <Lock className="size-3" aria-hidden />
        {t('Not available')}
      </span>
    );
  return (
    <div role="radiogroup" aria-label={t('{section} for {workspace}', { section, workspace })} className="inline-flex items-center gap-0.5" data-cell-state={cell.state}>
      {SECTION_STATES.map((s) => {
        const Icon = STATE_ICON[s];
        const on = cell.state === s;
        const blocked = SECTION_STATE_RANK[s] < SECTION_STATE_RANK[cell.floor] || (s === 'lock' && !cell.lockable);
        return (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={t.maybe(SECTION_STATE_LABEL[s])}
            title={blocked ? (s === 'lock' && !cell.lockable ? t('Nothing to change in this section, so it cannot be locked.') : t('The workspace above has less, so this cannot be given.')) : t.maybe(SECTION_STATE_HINT[s])}
            disabled={disabled || blocked || on}
            onClick={() => onPick(s)}
            className={cn(
              'grid size-7 place-items-center rounded border transition-colors disabled:cursor-not-allowed',
              on ? STATE_TONE[s] : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
              blocked && !on && 'opacity-30',
              on && 'disabled:opacity-100',
            )}
          >
            {busy && on ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Icon className="size-3.5" aria-hidden />}
          </button>
        );
      })}
      {busy && <Loader2 className="ms-1 size-3.5 animate-spin text-muted-foreground" aria-label={t('Saving…')} />}
    </div>
  );
}

/** A small "set all" chooser for a row or column. Picking an entry saves at once. */
function SetAll({ label, disabled, lockable = true, onPick }: { label: string; disabled: boolean; lockable?: boolean; onPick: (s: SectionState) => void }) {
  const t = useT();
  return (
    <select
      aria-label={label}
      className="mt-1 h-7 w-full max-w-36 rounded border border-border bg-background px-1 text-xs"
      value=""
      disabled={disabled}
      onChange={(e) => {
        const v = e.target.value as SectionState;
        if (v) onPick(v);
      }}
    >
      <option value="">{t('Set all…')}</option>
      {SECTION_STATES.filter((s) => s !== 'lock' || lockable).map((s) => (
        <option key={s} value={s}>
          {t.maybe(SECTION_STATE_LABEL[s])}
        </option>
      ))}
    </select>
  );
}

/** The organisation's own name for a section: saved on Enter or when leaving the field; empty goes back to SampForce's. */
function RenameField({ slug, current, fallback, disabled, onSave }: { slug: string; current: string; fallback: string; disabled: boolean; onSave: (label: string) => void }) {
  const t = useT();
  const [value, setValue] = useState(current);
  const [prev, setPrev] = useState(current);
  if (prev !== current) {
    setPrev(current);
    setValue(current);
  }
  const commit = () => {
    const clean = value.trim().replace(/\s+/g, ' ');
    if (clean === current || (clean === fallback && !current)) return;
    onSave(clean === fallback ? '' : clean);
  };
  return (
    <span className="flex items-center gap-1">
      <Input
        className="h-8"
        aria-label={t('Name in the menu for {section}', { section: fallback })}
        placeholder={fallback}
        maxLength={MENU_LABEL_MAX}
        value={value}
        disabled={disabled}
        data-rename={slug}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
          if (e.key === 'Escape') setValue(current);
        }}
      />
      {current && (
        <button
          type="button"
          className="grid size-8 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={t('Use the SampForce name for {section}', { section: fallback })}
          title={t('Use the SampForce name')}
          disabled={disabled}
          onClick={() => {
            setValue('');
            onSave('');
          }}
        >
          <RotateCcw className="size-4" aria-hidden />
        </button>
      )}
    </span>
  );
}
