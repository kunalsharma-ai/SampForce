'use client';

import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '@dealflow/ui';
import {
  type ActionGrants,
  type CreateWorkspaceInput,
  DEFAULT_WORKSPACE_DESIGNATION,
  defaultChildActions,
  type FeatureGroup,
  WORKSPACE_KIND_DESIGNATION,
  type WorkspaceAccessLevel,
  type WorkspaceEmailCheck,
  type WorkspacePerson,
  type WorkspaceRow,
  type WorkspaceTree,
} from '@dealflow/types';
import { Check, Copy, HeartHandshake, UserRound, UsersRound } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api, ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useApprovalOverview } from '@/lib/team-approvals';
import { useWorkspaceMutations } from '@/lib/workspaces';
import { GrantEverything, PermissionEditor, usePermissionDraft } from './permission-editor';

/*
 * Workspace creation (ADR 0112): one section, one page, no steps. The Super Workspace picks Manager, HR or Executive,
 * fills in the person and the workspace, ticks everything the workspace may use and do (all that the Console gave the
 * Super Workspace can be handed down), and gets the person's invitation link. The Super Workspace itself is one
 * person's, so it is never offered here and nobody is ever invited into it. The API checks every rule again.
 */

export type CreateType = 'MANAGER' | 'HR' | 'EXECUTIVE';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9 ()-]{6,24}$/;

const TYPES: { type: CreateType; icon: typeof UserRound; title: string; text: string }[] = [
  { type: 'MANAGER', icon: UsersRound, title: 'Manager Workspace', text: 'Runs a team: sees its executives’ work, sets their targets and tasks, and can be allowed to create Executive Workspaces.' },
  { type: 'HR', icon: HeartHandshake, title: 'HR Workspace', text: 'For your HR person: people, learning, recognition and reviews. It counts as a Manager Workspace and gets only what you tick.' },
  { type: 'EXECUTIVE', icon: UserRound, title: 'Executive Workspace', text: 'One salesperson: works their own companies, contacts and tasks, and reports to a manager or to the Super Workspace.' },
];

/** Answers whether an email can be given a new workspace, a moment after the person stops typing. */
function useEmailCheck(email: string): { checking: boolean; result: WorkspaceEmailCheck | null } {
  const [state, setState] = useState<{ checking: boolean; result: WorkspaceEmailCheck | null }>({ checking: false, result: null });
  useEffect(() => {
    const value = email.trim().toLowerCase();
    if (!EMAIL.test(value)) {
      setState({ checking: false, result: null });
      return;
    }
    let live = true;
    setState({ checking: true, result: null });
    const timer = setTimeout(() => {
      api<WorkspaceEmailCheck>(`/workspaces/email-check?email=${encodeURIComponent(value)}`)
        .then((result) => live && setState({ checking: false, result }))
        .catch(() => live && setState({ checking: false, result: null }));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [email]);
  return state;
}

/** The section: type tiles, then the form for the chosen type. `chosen` lets other parts of the page open it. */
export function CreateWorkspaceSection({ tree, chosen, onChoose, existing }: { tree: WorkspaceTree; chosen: CreateType | null; onChoose: (type: CreateType | null) => void; existing?: WorkspacePerson | null }) {
  const t = useT();
  const allowed = (type: CreateType) => (type === 'EXECUTIVE' ? tree.canCreate.executives : tree.canCreate.managers);
  const offered = TYPES.filter((x) => tree.mine.level === 'SUPER' || x.type === 'EXECUTIVE');
  if (tree.mine.level === 'EXECUTIVE') return null;

  return (
    <Card id="create" className="scroll-mt-20" data-create-workspace>
      <CardHeader>
        <CardTitle>{t('Create a workspace')}</CardTitle>
        <CardDescription>
          {tree.mine.level === 'SUPER'
            ? t('The Super Workspace is yours alone. Give everyone else a Manager, HR or Executive Workspace, and choose exactly what each may use and do.')
            : t('Create Executive Workspaces in your team and choose what each may use and do.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <fieldset className={`grid gap-3 ${offered.length === 3 ? 'md:grid-cols-3' : ''}`}>
          <legend className="sr-only">{t('What type of workspace do you want to create?')}</legend>
          {offered.map(({ type, icon: Icon, title, text }) => {
            const ok = allowed(type);
            return (
              <label
                key={type}
                className={`flex cursor-pointer gap-3 rounded-lg border p-4 text-sm transition-colors ${chosen === type ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/60'} ${ok ? '' : 'cursor-not-allowed opacity-60'}`}
                data-create-type={type}
              >
                <input type="radio" name="create-type" className="sr-only" checked={chosen === type} disabled={!ok} onChange={() => onChoose(type)} />
                <Icon className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
                <span className="space-y-1">
                  <span className="block font-medium">{t.maybe(title)}</span>
                  <span className="block text-muted-foreground">{t.maybe(text)}</span>
                  {!ok && <span className="block text-xs text-warning">{t('Not available: the limit is reached or it has not been allowed.')}</span>}
                </span>
              </label>
            );
          })}
        </fieldset>
        {chosen && allowed(chosen) && <CreateForm key={`${chosen}-${existing?.userId ?? ''}`} tree={tree} type={chosen} existing={existing ?? null} onDone={() => onChoose(null)} />}
      </CardContent>
    </Card>
  );
}

function CreateForm({ tree, type, existing, onDone }: { tree: WorkspaceTree; type: CreateType; existing: WorkspacePerson | null; onDone: () => void }) {
  const t = useT();
  const id = useId();
  const { create } = useWorkspaceMutations();
  const isSuper = tree.mine.level === 'SUPER';
  const level = type === 'EXECUTIVE' ? 'EXECUTIVE' : 'MANAGER';
  const kind = type === 'HR' ? ('HR' as const) : undefined;
  const defaultDesignation = kind ? WORKSPACE_KIND_DESIGNATION[kind] : DEFAULT_WORKSPACE_DESIGNATION[level];

  // The person
  const [personName, setPersonName] = useState(existing?.name ?? '');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState(kind ? 'Human Resources' : '');
  const check = useEmailCheck(existing ? '' : email);
  // The workspace
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState(isSuper ? '' : tree.mine.id);
  const [executiveIds, setExecutiveIds] = useState<string[]>([]);
  const [accessLevel, setAccessLevel] = useState<WorkspaceAccessLevel>('TEAM');
  const [active, setActive] = useState(true);
  const [done, setDone] = useState<{ name: string; inviteUrl: string | null; email: string | null } | null>(null);
  const [copied, setCopied] = useState(false);

  // The workspace's name follows the person's until it is typed over.
  const shownName = nameTouched ? name : personName.trim() ? (level === 'EXECUTIVE' ? personName.trim() : t('{name}’s team', { name: personName.trim() })) : '';

  const managers = tree.workspaces.filter((w) => w.level === 'MANAGER' && !w.deactivatedAt);
  const executives = tree.workspaces.filter((w) => w.level === 'EXECUTIVE');
  const parent: WorkspaceRow = (level === 'EXECUTIVE' && parentId ? tree.workspaces.find((w) => w.id === parentId) : undefined) ?? tree.mine;

  // Starting grants: what the parent can hand down, Delete off unless the Super Workspace let lower levels delete
  // (Approvals > Rules, ADR 0098). "Give everything allowed" fills in the rest.
  const lowerLevelsDelete = useApprovalOverview().data?.settings.lowerLevelsDelete ?? false;
  const ruleBlocksDelete = level === 'MANAGER' ? !tree.rules.managerDelete : !tree.rules.executiveDelete;
  const startActions = useMemo(() => {
    const base = defaultChildActions(level, parent.actions);
    if (!lowerLevelsDelete || ruleBlocksDelete) return base;
    const out = { ...base } as Record<string, string[]>;
    for (const [g, list] of Object.entries(base)) if (list?.includes('edit') && (parent.actions[g as FeatureGroup] ?? []).includes('delete') && !list.includes('delete')) out[g] = [...list, 'delete'];
    return out as ActionGrants;
  }, [level, parent, lowerLevelsDelete, ruleBlocksDelete]);
  const draft = usePermissionDraft({
    level,
    parent,
    callerLevel: tree.mine.level,
    rules: tree.rules,
    start: { features: parent.features, actions: startActions, hiddenFields: [], lockedFields: [], canCreateExecutives: false, canViewOtherManagers: false, canViewAuditLog: false, canChatWithPeers: false },
    resetKey: `${level}:${parent.id}:${lowerLevelsDelete}`,
  });

  const emailTaken = check.result?.available === false;
  const emailValid = !email.trim() || EMAIL.test(email.trim());
  const phoneValid = !phone.trim() || PHONE.test(phone.trim());
  const personOk = existing ? true : emailValid && phoneValid && !emailTaken && !check.checking && (!email.trim() || personName.trim().length >= 2);
  const nameOk = shownName.trim().length >= 2;

  const submit = () => {
    const choice = draft.choice();
    const input: CreateWorkspaceInput = {
      level,
      name: shownName.trim(),
      ...(kind ? { kind } : {}),
      ...(designation.trim() ? { designation: designation.trim() } : {}),
      ...(department.trim() ? { department: department.trim() } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(level === 'EXECUTIVE' && parentId ? { parentId } : {}),
      ...(level === 'MANAGER' && executiveIds.length ? { executiveIds } : {}),
      ...(level === 'MANAGER' ? { accessLevel } : {}),
      ...(!active ? { status: 'DEACTIVATED' as const } : {}),
      ...choice,
      actions: choice.actions as NonNullable<CreateWorkspaceInput['actions']>,
      ...(existing
        ? { person: { userId: existing.userId } }
        : email.trim()
          ? { person: { inviteEmail: email.trim(), ...(personName.trim() ? { name: personName.trim() } : {}), ...(phone.trim() ? { phone: phone.trim() } : {}) } }
          : {}),
    };
    create.mutate(input, {
      onSuccess: (row) => {
        setDone({ name: row.name, inviteUrl: row.inviteUrl ?? null, email: existing ? null : email.trim() || null });
        setCopied(false);
      },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'WORKSPACE_NAME_TAKEN') setNameTouched(true);
      },
    });
  };

  if (done)
    return (
      <div className="space-y-3 rounded-lg border border-success/40 bg-success/5 p-4" role="status" data-workspace-created>
        <p className="flex items-center gap-2 font-medium">
          <Check className="size-5 text-success" aria-hidden />
          {t('{name} is ready.', { name: done.name })}
        </p>
        {done.inviteUrl ? (
          <>
            <p className="text-sm text-muted-foreground">{t('Send this link to {email}. They choose their own password. It works once and for seven days, and is shown only now; if it is lost, use New invitation link on the workspace.', { email: done.email ?? '' })}</p>
            <div className="flex gap-2">
              <Input readOnly value={done.inviteUrl} aria-label={t('Invitation link')} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    ?.writeText(done.inviteUrl!)
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false))
                }
              >
                {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                {copied ? t('Copied') : t('Copy')}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{existing ? t('{name} now works in it.', { name: existing.name }) : t('Nobody was invited. Use New invitation link on the workspace when you are ready.')}</p>
        )}
        <Button type="button" variant="outline" onClick={onDone}>
          {t('Done')}
        </Button>
      </div>
    );

  return (
    <form
      className="space-y-6"
      data-create-form={type}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (personOk && nameOk) submit();
      }}
    >
      <section aria-labelledby={`${id}-person-h`} className="space-y-3">
        <h3 id={`${id}-person-h`} className="text-sm font-semibold">
          {t('1. The person')}
        </h3>
        {existing ? (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-sm" data-existing-person>
            {t('{name} ({email}) moves out of the Super Workspace into this new workspace. Their records stay theirs.', { name: existing.name, email: existing.email })}
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`${id}-person`} label={t('Full name')} error={email.trim() && personName.trim().length < 2 ? t('Enter their name') : undefined}>
              <Input id={`${id}-person`} maxLength={120} value={personName} onChange={(e) => setPersonName(e.target.value)} autoComplete="off" />
            </Field>
            <Field
              id={`${id}-email`}
              label={t('Work email')}
              hint={check.checking ? t('Checking…') : check.result?.available ? t('This email is free to use.') : t('They get a link and choose their own password. Leave it empty to invite them later.')}
              error={!emailValid ? t('Enter a valid email address') : emailTaken ? check.result!.message : undefined}
            >
              <Input id={`${id}-email`} type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!emailValid || emailTaken} data-email-check={check.result ? (check.result.available ? 'free' : 'taken') : ''} />
            </Field>
            <Field id={`${id}-phone`} label={t('Work phone')} error={phoneValid ? undefined : t('Enter a phone number with digits only, and an optional + at the start')}>
              <Input id={`${id}-phone`} type="tel" maxLength={24} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
            </Field>
            <Field id={`${id}-designation`} label={t('Designation')}>
              <Input id={`${id}-designation`} maxLength={80} value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder={t.maybe(defaultDesignation)} />
            </Field>
            <Field id={`${id}-dept`} label={t('Department or team')}>
              <Input id={`${id}-dept`} maxLength={80} value={department} onChange={(e) => setDepartment(e.target.value)} placeholder={t('For example: Field Sales')} />
            </Field>
          </div>
        )}
      </section>

      <section aria-labelledby={`${id}-ws-h`} className="space-y-3">
        <h3 id={`${id}-ws-h`} className="text-sm font-semibold">
          {t('2. The workspace')}
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-name`} label={t('Workspace name')} error={create.error instanceof ApiError && create.error.code === 'WORKSPACE_NAME_TAKEN' ? create.error.message : undefined}>
            <Input
              id={`${id}-name`}
              required
              minLength={2}
              maxLength={80}
              value={shownName}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              placeholder={level === 'MANAGER' ? t('For example: North India') : t('For example: Priya Sharma')}
            />
          </Field>
          {level === 'EXECUTIVE' && isSuper && (
            <Field id={`${id}-parent`} label={t('Reports to')}>
              <Select id={`${id}-parent`} value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">{t('Directly to the Super Workspace')}</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {level === 'MANAGER' && (
            <fieldset className="space-y-1.5 text-sm" data-access-level>
              <legend className="mb-1 font-medium">{t('Access level')}</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name={`${id}-access`} className="size-4 accent-primary" checked={accessLevel === 'TEAM'} onChange={() => setAccessLevel('TEAM')} />
                {t('Team: its own records and those of its Executive Workspaces')}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name={`${id}-access`} className="size-4 accent-primary" checked={accessLevel === 'OWN'} onChange={() => setAccessLevel('OWN')} />
                {t('Standard: only its own records')}
              </label>
            </fieldset>
          )}
          <Field id={`${id}-description`} label={t('Description')} className="sm:col-span-2">
            <Textarea id={`${id}-description`} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('What this workspace is for')} />
          </Field>
          {level === 'MANAGER' && isSuper && executives.length > 0 && (
            <fieldset className="space-y-1.5 text-sm sm:col-span-2" data-assign-executives>
              <legend className="mb-1 font-medium">{t('Executive Workspaces in its team')}</legend>
              <p className="text-xs text-muted-foreground">{t('Ticked ones move under the new manager, with their people and records.')}</p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {executives.map((x) => (
                  <label key={x.id} className="flex items-center gap-2">
                    <input type="checkbox" className="size-4 accent-primary" checked={executiveIds.includes(x.id)} onChange={(e) => setExecutiveIds((prev) => (e.target.checked ? [...prev, x.id] : prev.filter((v) => v !== x.id)))} />
                    {x.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset className="space-y-1.5 text-sm sm:col-span-2">
            <legend className="mb-1 font-medium">{t('Status')}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name={`${id}-status`} className="size-4 accent-primary" checked={active} onChange={() => setActive(true)} />
              {t('Active: its person can start as soon as they accept')}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name={`${id}-status`} className="size-4 accent-primary" checked={!active} onChange={() => setActive(false)} />
              {t('Deactivated: prepare it now, switch it on later')}
            </label>
          </fieldset>
        </div>
      </section>

      <section aria-labelledby={`${id}-perm-h`} className="space-y-3" data-create-permissions>
        <h3 id={`${id}-perm-h`} className="text-sm font-semibold">
          {t('3. What it may use and do')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t('Every section, action and field SampForce gave {parent} is listed. Tick what this workspace gets; Give everything allowed ticks all of it.', { parent: parent.id === tree.mine.id && isSuper ? t('your Super Workspace') : parent.name })}
        </p>
        <GrantEverything draft={draft} name={shownName.trim() || t('this workspace')} />
        <PermissionEditor draft={draft} name={shownName.trim() || t('this workspace')} idPrefix={`${id}-pe`} />
      </section>

      <ErrorText error={create.error} />
      <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card/95 px-6 py-3 backdrop-blur">
        <p className="text-sm text-muted-foreground">
          <Badge tone={level === 'MANAGER' ? 'primary' : 'neutral'}>{t.maybe(TYPES.find((x) => x.type === type)!.title)}</Badge>{' '}
          {nameOk ? shownName.trim() : t('Enter the person’s name or a workspace name')}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onDone} disabled={create.isPending}>
            {t('Cancel')}
          </Button>
          <Button type="submit" disabled={!personOk || !nameOk || create.isPending} data-create-submit>
            {create.isPending ? t('Creating…') : t('Create workspace')}
          </Button>
        </div>
      </div>
    </form>
  );
}
