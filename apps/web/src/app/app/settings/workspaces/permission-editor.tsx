'use client';

import { Button } from '@dealflow/ui';
import {
  type ActionGrants,
  FEATURE_BY_KEY,
  FEATURE_GROUPS,
  type FeatureGroup,
  type FeatureKey,
  FEATURES,
  FIELD_ACCESS_CATALOGUE,
  FIELD_ENTITIES,
  FIELD_ENTITY_LABEL,
  hiddenFieldsFor,
  hiddenSectionsFor,
  WORKSPACE_ACTION_LABEL,
  WORKSPACE_ACTIONS,
  type WorkspaceAction,
  type WorkspaceLevel,
  type WorkspaceRow,
  type WorkspaceRules,
} from '@dealflow/types';
import { Crown, Lock, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';

/*
 * What a workspace may use and do (ADR 0071, 0096), edited the same way while a workspace is created (ADR 0112) and in
 * the Permission Center afterwards: sections and their parts, actions per module, fields (Show, Lock, Hide), and the
 * yes/no settings. Only what the workspace above has, and the Console allows the level, can be handed down; the API
 * checks all of it again.
 */

/** Features of the catalogue the parent has, by module: each top-level feature followed by its subfeatures. */
function grantable(parent: readonly FeatureKey[]): { group: FeatureGroup; items: { key: FeatureKey; sub: boolean }[] }[] {
  // Sections that pass down by themselves (ADR 0140) are not ticked one by one: the menu sections grid hides or locks them.
  const has = new Set(parent.filter((k) => !FEATURE_BY_KEY[k].everyPlan));
  return FEATURE_GROUPS.map((group) => {
    const items: { key: FeatureKey; sub: boolean }[] = [];
    for (const f of FEATURES) {
      if (f.group !== group || f.parent || !has.has(f.key)) continue;
      items.push({ key: f.key, sub: false });
      for (const s of FEATURES) if (s.parent === f.key && has.has(s.key)) items.push({ key: s.key, sub: true });
    }
    // A subfeature whose feature sits in another module still belongs here.
    for (const f of FEATURES) if (f.group === group && f.parent && has.has(f.key) && FEATURE_BY_KEY[f.parent].group !== group) items.push({ key: f.key, sub: true });
    return { group, items };
  }).filter((g) => g.items.length > 0);
}

type FieldChoice = 'show' | 'lock' | 'hide';
const FIELD_CHOICE_LABEL: Record<FieldChoice, string> = { show: 'Show', lock: 'Lock', hide: 'Hide' };
const FIELD_CHOICE_ALL: Record<FieldChoice, string> = { show: 'Show all', lock: 'Lock all', hide: 'Hide all' };

/** What is being given: an existing workspace's current grants, or a new workspace's starting ones. */
export interface PermissionStart {
  features: readonly FeatureKey[];
  actions: ActionGrants;
  hiddenFields: readonly string[];
  lockedFields: readonly string[];
  canCreateExecutives: boolean;
  canViewOtherManagers: boolean;
  canViewAuditLog: boolean;
  canChatWithPeers: boolean;
}

/** Everything the editor sends: the shape of PUT /workspaces/:id/permissions and of the same fields on POST /workspaces. */
export interface PermissionChoice {
  features: FeatureKey[];
  actions: ActionGrants;
  canCreateExecutives?: boolean;
  canViewOtherManagers?: boolean;
  canViewAuditLog?: boolean;
  canChatWithPeers?: boolean;
  hiddenFields?: string[];
  lockedFields?: string[];
}

export interface DraftOptions {
  level: WorkspaceLevel;
  parent: WorkspaceRow;
  callerLevel: WorkspaceLevel;
  rules?: WorkspaceRules | undefined;
  start: PermissionStart;
  /** When it changes (another level or parent while creating), the draft starts again from `start`. */
  resetKey?: string;
}

/** The editor's state and rules. One hook so the creation form and the Permission Center behave alike. */
export function usePermissionDraft({ level, parent, callerLevel, rules, start, resetKey }: DraftOptions) {
  const groups = useMemo(() => grantable(parent.features), [parent.features]);
  const [features, setFeatures] = useState(() => new Set(start.features));
  const [actions, setActions] = useState<ActionGrants>(() => ({ ...start.actions }));
  const [canCreateExecutives, setCanCreateExecutives] = useState(start.canCreateExecutives);
  const [canViewOtherManagers, setCanViewOtherManagers] = useState(start.canViewOtherManagers);
  const [canChatWithPeers, setCanChatWithPeers] = useState(start.canChatWithPeers);
  const [canViewAuditLog, setCanViewAuditLog] = useState(start.canViewAuditLog);
  const [fieldState, setFieldState] = useState<Record<string, FieldChoice>>(() => fieldsOf(start));
  const [dirty, setDirty] = useState(0);

  useEffect(() => {
    if (resetKey === undefined) return;
    setFeatures(new Set(start.features));
    setActions({ ...start.actions });
    setCanCreateExecutives(start.canCreateExecutives);
    setCanViewOtherManagers(start.canViewOtherManagers);
    setCanChatWithPeers(start.canChatWithPeers);
    setCanViewAuditLog(start.canViewAuditLog);
    setFieldState(fieldsOf(start));
    // `start` is rebuilt on every render by callers; the key says when it really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const touch = () => setDirty((n) => n + 1);
  const modules = FEATURE_GROUPS.filter((g) => (parent.actions[g] ?? []).length > 0);
  const managerSettings = level === 'MANAGER' && callerLevel === 'SUPER';
  // The Console's rules for this level (W3): what can never be given here, whatever is ticked.
  const ruleBlocksDelete = !!rules && level !== 'SUPER' && !(level === 'MANAGER' ? rules.managerDelete : rules.executiveDelete);
  const ruleModules = rules && level !== 'SUPER' ? (level === 'MANAGER' ? rules.managerModules : rules.executiveModules) : FEATURE_GROUPS;
  const ruleBlockedModules = FEATURE_GROUPS.filter((g) => !ruleModules.includes(g));
  // Sections the Console withholds from this level (R8): shown, but they cannot be handed down (ADR 0096).
  const consoleSections = useMemo(() => new Set<string>(rules && level !== 'SUPER' ? hiddenSectionsFor(level, rules) : []), [rules, level]);
  const withheld = (key: FeatureKey): boolean => {
    if (ruleBlockedModules.includes(FEATURE_BY_KEY[key].group)) return true;
    for (let k: FeatureKey | undefined = key; k; k = FEATURE_BY_KEY[k]?.parent) if (consoleSections.has(k)) return true;
    return false;
  };
  const actionAllowedHere = (g: FeatureGroup, a: WorkspaceAction) => (parent.actions[g] ?? []).includes(a) && !(a === 'delete' && ruleBlocksDelete) && !ruleBlockedModules.includes(g);

  // Field access (ADR 0096): Show, Lock (seen, not changed) or Hide, on top of what is already fixed above.
  const consoleFields = useMemo(() => new Set(rules && level !== 'SUPER' ? hiddenFieldsFor(level, rules) : []), [rules, level]);
  const fixedField = (id: string): 'console' | 'parent-hidden' | null => (consoleFields.has(id) ? 'console' : parent.effectiveHiddenFields.includes(id) ? 'parent-hidden' : null);
  const parentLocked = (id: string) => parent.effectiveLockedFields.includes(id);
  const choiceOf = (id: string): FieldChoice => (fixedField(id) ? 'hide' : fieldState[id] === 'show' && parentLocked(id) ? 'lock' : (fieldState[id] ?? 'show'));
  const setField = (id: string, c: FieldChoice) => {
    touch();
    setFieldState((prev) => ({ ...prev, [id]: c }));
  };
  const setEntityFields = (entity: string, c: FieldChoice) => {
    touch();
    setFieldState((prev) => ({ ...prev, ...Object.fromEntries(FIELD_ACCESS_CATALOGUE.filter((f) => f.entity === entity && !fixedField(f.id)).map((f) => [f.id, c === 'show' && parentLocked(f.id) ? 'lock' : c])) }));
  };
  const fieldCounts = FIELD_ACCESS_CATALOGUE.reduce((n, f) => ({ ...n, [choiceOf(f.id)]: n[choiceOf(f.id)] + 1 }), { show: 0, lock: 0, hide: 0 } as Record<FieldChoice, number>);

  /** Everything SampForce allows this level and the workspace above has: every section, action, field and setting. */
  const grantEverything = () => {
    touch();
    setFeatures(new Set(parent.features.filter((f) => !withheld(f))));
    setActions(Object.fromEntries(modules.map((g) => [g, WORKSPACE_ACTIONS.filter((a) => actionAllowedHere(g, a))])));
    setFieldState(Object.fromEntries(FIELD_ACCESS_CATALOGUE.map((f) => [f.id, parentLocked(f.id) ? 'lock' : 'show'])));
    if (managerSettings) {
      setCanCreateExecutives(true);
      setCanViewOtherManagers(true);
      setCanViewAuditLog(true);
    }
    if (level !== 'SUPER') setCanChatWithPeers(true);
  };

  const toggleFeature = (key: FeatureKey, on: boolean) => {
    touch();
    setFeatures((prev) => {
      const next = new Set(prev);
      if (on) {
        next.add(key);
        const up = FEATURE_BY_KEY[key].parent;
        if (up && parent.features.includes(up)) next.add(up);
      } else {
        next.delete(key);
        for (const f of FEATURES) if (f.parent === key) next.delete(f.key);
      }
      return next;
    });
  };
  const toggleAction = (group: FeatureGroup, action: WorkspaceAction, on: boolean) => {
    touch();
    setActions((prev) => {
      const list = new Set(prev[group] ?? []);
      if (on) list.add(action);
      else list.delete(action);
      return { ...prev, [group]: WORKSPACE_ACTIONS.filter((a) => list.has(a)) };
    });
  };
  const setGroup = (group: FeatureGroup, on: boolean) => {
    touch();
    setFeatures((prev) => {
      const next = new Set(prev);
      for (const i of groups.find((g) => g.group === group)?.items ?? []) {
        if (on && !withheld(i.key)) next.add(i.key);
        else next.delete(i.key);
      }
      return next;
    });
  };

  /** What to send: only what the parent can hand down and the Console allows, so nothing is refused for being beyond. */
  const choice = (): PermissionChoice => ({
    features: FEATURES.map((f) => f.key).filter((k) => features.has(k) && parent.features.includes(k) && !withheld(k)),
    actions: Object.fromEntries(
      Object.entries(actions).map(([k, list]) => [k, (list ?? []).filter((a) => (parent.actions[k] ?? parent.actions[FEATURE_BY_KEY[k as FeatureKey]?.group ?? ''] ?? []).includes(a) && !(a === 'delete' && ruleBlocksDelete))]),
    ),
    ...(managerSettings ? { canCreateExecutives, canViewOtherManagers, canViewAuditLog } : {}),
    ...(level !== 'SUPER'
      ? {
          canChatWithPeers,
          // Only this workspace's own choices; what is fixed above applies anyway and stays when that changes.
          hiddenFields: FIELD_ACCESS_CATALOGUE.filter((f) => !fixedField(f.id) && fieldState[f.id] === 'hide').map((f) => f.id),
          lockedFields: FIELD_ACCESS_CATALOGUE.filter((f) => !fixedField(f.id) && fieldState[f.id] === 'lock').map((f) => f.id),
        }
      : {}),
  });

  return {
    level, parent, callerLevel, groups, modules, features, actions, managerSettings, ruleBlocksDelete, ruleBlockedModules, withheld, actionAllowedHere,
    fixedField, parentLocked, choiceOf, setField, setEntityFields, fieldCounts, grantEverything, toggleFeature, toggleAction, setGroup,
    canCreateExecutives, canViewOtherManagers, canViewAuditLog, canChatWithPeers,
    setCanCreateExecutives: (v: boolean) => (touch(), setCanCreateExecutives(v)),
    setCanViewOtherManagers: (v: boolean) => (touch(), setCanViewOtherManagers(v)),
    setCanViewAuditLog: (v: boolean) => (touch(), setCanViewAuditLog(v)),
    setCanChatWithPeers: (v: boolean) => (touch(), setCanChatWithPeers(v)),
    choice, dirty,
  };
}

export type PermissionDraft = ReturnType<typeof usePermissionDraft>;

function fieldsOf(start: PermissionStart): Record<string, FieldChoice> {
  return Object.fromEntries(FIELD_ACCESS_CATALOGUE.map((f) => [f.id, start.hiddenFields.includes(f.id) ? 'hide' : start.lockedFields.includes(f.id) ? 'lock' : 'show']));
}

/** The Super Workspace's note with "Give everything allowed", or the button alone for a manager. */
export function GrantEverything({ draft, name }: { draft: PermissionDraft; name: string }) {
  const t = useT();
  if (draft.callerLevel === 'SUPER' && draft.level !== 'SUPER')
    return (
      <div className="flex flex-wrap items-start gap-3 rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm" role="note" data-super-rights>
        <Crown className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
        <p className="min-w-0 flex-1">
          {t('Your Super Workspace always keeps every right: it can see, change, hide, lock and delete anything. Pass on to {name} any section, action and field SampForce allows its level.', { name })}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={draft.grantEverything} data-grant-everything>
          <Sparkles className="size-4" aria-hidden />
          {t('Give everything allowed')}
        </Button>
      </div>
    );
  return (
    <div className="flex justify-end">
      <Button type="button" size="sm" variant="outline" onClick={draft.grantEverything} data-grant-everything>
        <Sparkles className="size-4" aria-hidden />
        {t('Give everything allowed')}
      </Button>
    </div>
  );
}

/** Sections, actions, fields and settings. `name` is the workspace's name (or "this workspace" while creating). */
export function PermissionEditor({ draft, name, idPrefix = 'pc' }: { draft: PermissionDraft; name: string; idPrefix?: string }) {
  const t = useT();
  const d = draft;
  const parent = d.parent;
  return (
    <div className="space-y-6">
      <section aria-labelledby={`${idPrefix}-features`} className="space-y-3">
        <h3 id={`${idPrefix}-features`} className="text-sm font-semibold">
          {t('Features')} <span className="font-normal text-muted-foreground">{t('{on} of {all} on', { on: [...d.features].filter((f) => parent.features.includes(f) && !d.withheld(f)).length, all: parent.features.length })}</span>
        </h3>
        {d.groups.map(({ group, items }) => {
          const on = items.filter((i) => d.features.has(i.key) && !d.withheld(i.key)).length;
          return (
            <fieldset key={group} className="rounded-md border border-border p-3" data-module={group}>
              <legend className="flex w-full flex-wrap items-center gap-2 px-1 text-sm font-medium">
                {t.maybe(group)}
                <span className="text-xs font-normal text-muted-foreground">{t('{on} of {all} on', { on, all: items.length })}</span>
              </legend>
              <div className="mb-2 flex gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => d.setGroup(group, true)} disabled={on === items.length}>
                  {t('Turn all on')}
                  <span className="sr-only"> {t.maybe(group)}</span>
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => d.setGroup(group, false)} disabled={on === 0}>
                  {t('Turn all off')}
                  <span className="sr-only"> {t.maybe(group)}</span>
                </Button>
              </div>
              <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {items.map(({ key, sub }) => {
                  const def = FEATURE_BY_KEY[key];
                  const kept = d.withheld(key);
                  const blocked = kept || (sub && !!def.parent && !d.features.has(def.parent));
                  return (
                    <label key={key} className={`flex items-start gap-2 text-sm ${sub ? 'ps-6' : ''} ${blocked ? 'text-muted-foreground' : ''}`} title={t.maybe(def.description)} {...(kept ? { 'data-withheld': key } : {})}>
                      <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={!kept && d.features.has(key)} disabled={blocked} onChange={(e) => d.toggleFeature(key, e.target.checked)} />
                      <span>
                        {t.maybe(def.label)}
                        {kept && (
                          <span className="ms-2 inline-flex items-center gap-1 text-xs text-warning">
                            <Lock className="size-3" aria-hidden />
                            {t('Kept back by SampForce')}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </section>

      <section aria-labelledby={`${idPrefix}-actions`} className="space-y-2">
        <h3 id={`${idPrefix}-actions`} className="text-sm font-semibold">
          {t('Actions')}
        </h3>
        <p className="text-xs text-muted-foreground">{t('What it may do in each module. A dash means {parent} cannot do it either.', { parent: parent.name })}</p>
        {d.ruleBlocksDelete && (
          <p className="text-xs text-warning" data-rule-note="delete">
            {t('Your SampForce plan does not let this level delete data, so Delete cannot be given here.')}
          </p>
        )}
        {d.ruleBlockedModules.length > 0 && (
          <p className="text-xs text-warning" data-rule-note="modules">
            {t('Your SampForce plan keeps these modules from this level: {modules}.', { modules: d.ruleBlockedModules.map((g) => t.maybe(g)).join(', ') })}
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-action-matrix>
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="py-1 pe-2 text-start font-medium">
                  {t('Module')}
                </th>
                {WORKSPACE_ACTIONS.map((a) => (
                  <th key={a} scope="col" className="px-1 py-1 text-center font-medium">
                    {t.maybe(WORKSPACE_ACTION_LABEL[a])}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.modules.map((g) => (
                <tr key={g} className="border-t border-border">
                  <th scope="row" className="py-1.5 pe-2 text-start font-medium">
                    {t.maybe(g)}
                  </th>
                  {WORKSPACE_ACTIONS.map((a) => {
                    const allowed = d.actionAllowedHere(g, a);
                    return (
                      <td key={a} className="px-1 text-center">
                        {allowed ? (
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            aria-label={t('{action} in {module}', { action: t.maybe(WORKSPACE_ACTION_LABEL[a]), module: t.maybe(g) })}
                            checked={(d.actions[g] ?? []).includes(a)}
                            onChange={(e) => d.toggleAction(g, a, e.target.checked)}
                          />
                        ) : (
                          <span className="text-muted-foreground" aria-label={t('Not available')}>
                            –
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {d.level !== 'SUPER' && (
        <section aria-labelledby={`${idPrefix}-fields`} className="space-y-3" data-field-access>
          <h3 id={`${idPrefix}-fields`} className="text-sm font-semibold">
            {t('Fields')}{' '}
            <span className="font-normal text-muted-foreground" data-field-summary>
              {t('{show} shown, {lock} locked, {hide} hidden', { show: d.fieldCounts.show, lock: d.fieldCounts.lock, hide: d.fieldCounts.hide })}
            </span>
          </h3>
          <p className="text-xs text-muted-foreground">
            {t('Show: it sees and changes the field. Lock: it sees the field and can fill it in on a new record, but cannot change it. Hide: it never sees it. The workspaces below {name} get the same or less.', { name })}
          </p>
          {FIELD_ENTITIES.map((entity) => (
            <fieldset key={entity} className="rounded-md border border-border p-3" data-field-entity={entity}>
              <legend className="flex w-full flex-wrap items-center gap-2 px-1 text-sm font-medium">{t.maybe(FIELD_ENTITY_LABEL[entity])}</legend>
              <div className="mb-2 flex flex-wrap gap-2">
                {(['show', 'lock', 'hide'] as const).map((c) => (
                  <Button key={c} type="button" size="sm" variant="ghost" onClick={() => d.setEntityFields(entity, c)}>
                    {t.maybe(FIELD_CHOICE_ALL[c])}
                    <span className="sr-only"> {t.maybe(FIELD_ENTITY_LABEL[entity])}</span>
                  </Button>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      <th scope="col" className="py-1 pe-2 text-start font-medium">
                        {t('Field')}
                      </th>
                      {(['show', 'lock', 'hide'] as const).map((c) => (
                        <th key={c} scope="col" className="w-16 px-1 py-1 text-center font-medium">
                          {t.maybe(FIELD_CHOICE_LABEL[c])}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {FIELD_ACCESS_CATALOGUE.filter((f) => f.entity === entity).map((f) => {
                      const fixed = d.fixedField(f.id);
                      const current = d.choiceOf(f.id);
                      const label = `${t.maybe(FIELD_ENTITY_LABEL[entity])} ${t.maybe(f.label)}`;
                      return (
                        <tr key={f.id} className="border-t border-border" data-field={f.id} data-choice={current}>
                          <th scope="row" className="py-1.5 pe-2 text-start font-normal">
                            {t.maybe(f.label)}
                            {fixed && (
                              <span className="ms-2 inline-flex items-center gap-1 text-xs text-warning">
                                <Lock className="size-3" aria-hidden />
                                {fixed === 'console' ? t('Kept back by SampForce') : t('Hidden from {parent}', { parent: parent.name })}
                              </span>
                            )}
                            {!fixed && d.parentLocked(f.id) && <span className="ms-2 text-xs text-muted-foreground">{t('Locked for {parent}', { parent: parent.name })}</span>}
                          </th>
                          {(['show', 'lock', 'hide'] as const).map((c) => (
                            <td key={c} className="px-1 text-center">
                              <input
                                type="radio"
                                className="size-4 accent-primary"
                                name={`${idPrefix}-field-${f.id}`}
                                aria-label={t('{field}: {choice}', { field: label, choice: t.maybe(FIELD_CHOICE_LABEL[c]) })}
                                checked={current === c}
                                disabled={!!fixed || (c === 'show' && d.parentLocked(f.id))}
                                onChange={() => d.setField(f.id, c)}
                              />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </fieldset>
          ))}
        </section>
      )}

      {d.managerSettings && (
        <section aria-labelledby={`${idPrefix}-manager`} className="space-y-2">
          <h3 id={`${idPrefix}-manager`} className="text-sm font-semibold">
            {t('Manager Workspace settings')}
          </h3>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={d.canCreateExecutives} onChange={(e) => d.setCanCreateExecutives(e.target.checked)} />
            <span>{t('May create Executive Workspaces in its team')}</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={d.canViewOtherManagers} onChange={(e) => d.setCanViewOtherManagers(e.target.checked)} />
            <span>{t('May see other Manager Workspaces’ records')}</span>
          </label>
          <label className="flex items-start gap-2 text-sm" data-audit-setting>
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={d.canViewAuditLog} onChange={(e) => d.setCanViewAuditLog(e.target.checked)} />
            <span>{t('May read its own team’s audit log')}</span>
          </label>
        </section>
      )}

      {d.level !== 'SUPER' && (
        <section aria-labelledby={`${idPrefix}-chat`} className="space-y-2" data-chat-setting>
          <h3 id={`${idPrefix}-chat`} className="text-sm font-semibold">
            {t('Chat')}
          </h3>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={d.canChatWithPeers} onChange={(e) => d.setCanChatWithPeers(e.target.checked)} />
            <span>{d.level === 'MANAGER' ? t('May chat with other Manager Workspaces') : t('May chat with the other executives of its team')}</span>
          </label>
          <p className="text-xs text-muted-foreground">{t('Both workspaces need this before they can chat. The Super Workspace and their own manager can always reach them.')}</p>
        </section>
      )}
    </div>
  );
}
