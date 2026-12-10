'use client';

import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Skeleton } from '@dealflow/ui';
import {
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_LABEL,
  AUDIT_VERB_LABEL,
  AUDIT_VERBS,
  type AuditCategory,
  type AuditLogFilters,
  type AuditLogPage,
  type AuditLogRow,
  type AuditOutcome,
  type AuditVerb,
  auditRecordTypeLabel,
} from '@dealflow/types';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { Select } from '@/components/crm/select';
import { InfoTip } from '@/components/info-tip';
import { api, ApiError, downloadFile } from '@/lib/api';
import { exactTimeParts, relativeTime, viewerTimeZone } from '@/lib/format';
import { useT } from '@/lib/i18n';

/**
 * The time log (audit log) by workspace level (ADR 0071, part 7; ADR 0133): the Super Workspace reads its organisation,
 * a manager its own team once the Super Workspace allows it. Each entry says who, what, which record and exactly when,
 * to the second, in the viewer's time zone. The server decides what the caller may read; the filters only narrow it.
 */

/** What each recorded action means, in words. Anything not listed is shown by its code. */
const ACTION_LABEL: Record<string, string> = {
  'workspace.created': 'Created a workspace',
  'workspace.updated': 'Changed a workspace',
  'workspace.moved': 'Moved a workspace to another team',
  'workspace.archived': 'Archived a workspace',
  'workspace.deactivated': 'Deactivated a workspace',
  'workspace.reactivated': 'Reactivated a workspace',
  'workspace.deleted': 'Deleted a workspace and handed over its records',
  'workspace.member_assigned': 'Placed a person in a workspace',
  'workspace.permissions_changed': 'Changed a workspace’s permissions',
  'workspace.features_changed': 'Switched features on or off',
  'workspace.limits_changed': 'Changed the workspace limits',
  'billing.subscription_changed': 'Changed the subscription',
  'billing.features_overridden': 'Changed the plan’s features',
  'billing.plan_overridden': 'Changed the plan',
  'tenant.updated': 'Changed the organisation’s settings',
  'tenant.suspended': 'Suspended the organisation',
  'tenant.reactivated': 'Reactivated the organisation',
  'target.set': 'Set a sales target',
  'target.updated': 'Changed a sales target',
  'target.distributed': 'Split a sales target',
  'target.removed': 'Removed a sales target',
  'task.created': 'Created a task',
  'task.assigned': 'Assigned a task',
  'task.updated': 'Changed a task',
  'task.completed': 'Completed a task',
  'task.commented': 'Commented on a task',
  'task.deleted': 'Deleted a task',
  'task_plan.created': 'Set a recurring task',
  'task_plan.updated': 'Changed a recurring task',
  'task_plan.paused': 'Paused a recurring task',
  'task_plan.resumed': 'Resumed a recurring task',
  'task_plan.cancelled': 'Cancelled a recurring task',
  'task_plan.deleted': 'Deleted a recurring task',
  'performance.settings_updated': 'Changed how performance is ranked',
  'recognition.target_set': 'Set an Employee of the Month target',
  'recognition.target_updated': 'Changed an Employee of the Month target',
  'recognition.target_cancelled': 'Cancelled an Employee of the Month target',
  'recognition.awarded': 'Named an Employee of the Month',
  'recognition.award_revoked': 'Withdrew an Employee of the Month award',
  'recognition.policy_changed': 'Changed the Employee of the Month rules',
  'workpulse.report_submitted': 'Submitted a daily work status',
  'workpulse.report_amended': 'Amended a daily work status',
  'workpulse.report_replied': 'Answered a review of a daily work status',
  'workpulse.report_comment': 'Commented on a daily work status',
  'workpulse.report_clarification_request': 'Asked for a clarification on a daily work status',
  'workpulse.report_correction_request': 'Asked for a correction of a daily work status',
  'workpulse.report_reviewed': 'Reviewed a daily work status',
  'workpulse.settings_changed': 'Changed the WorkPulse settings',
  'workpulse.team_schedule_changed': 'Changed a team’s WorkPulse hours',
  'workpulse.exception_added': 'Marked leave or an exception in WorkPulse',
  'workpulse.exception_removed': 'Removed leave or an exception in WorkPulse',
  'workpulse.category_added': 'Added a work activity category',
  'workpulse.category_changed': 'Changed a work activity category',
  'pip.assigned': 'Assigned an improvement plan',
  'pip.activated': 'Started an improvement plan',
  'pip.updated': 'Changed an improvement plan',
  'pip.acknowledged': 'Acknowledged an improvement plan',
  'pip.commented': 'Commented on an improvement plan',
  'pip.evaluated': 'Evaluated an improvement plan goal',
  'pip.reviewed': 'Reviewed an improvement plan',
  'pip.completed': 'Completed an improvement plan',
  'pip.extended': 'Extended an improvement plan',
  'pip.unsuccessful': 'Closed an improvement plan as unsuccessful',
  'pip.cancelled': 'Cancelled an improvement plan',
  'company.created': 'Added a company',
  'company.updated': 'Edited a company',
  'company.deleted': 'Deleted a company',
  'contact.created': 'Added a contact',
  'contact.updated': 'Edited a contact',
  'contact.deleted': 'Deleted a contact',
  'lead.created': 'Added an inbound contact',
  'lead.deleted': 'Deleted an inbound contact',
  'deal.created': 'Added a deal',
  'deal.updated': 'Edited a deal',
  'deal.deleted': 'Deleted a deal',
  'role.created': 'Created a role',
  'role.updated': 'Changed a role',
  'role.deleted': 'Deleted a role',
  'member.role_changed': 'Changed a person’s role',
  'member.invited': 'Invited a person',
  'member.joined': 'Joined the organisation',
  'support_ticket.raised': 'Raised a support query',
  'support_ticket.escalated': 'Passed a support query up',
  'security.delete_refused': 'Tried to delete without confirming the password',
  'security.password_check_failed': 'Typed a wrong password to confirm a delete',
  'security.workspace_rules_changed': 'SampForce changed the rules for this organisation’s workspaces',
  'security.usage_limits_changed': 'SampForce changed this organisation’s usage limits',
  'auth.password_reset_requested': 'Asked for a password reset link',
  'auth.password_reset': 'Reset their password',
  'auth.mfa_enabled': 'Turned on two-step sign-in',
  'auth.mfa_disabled': 'Turned off two-step sign-in',
  'auth.sessions_revoked': 'Signed out their other devices',
};

const RECORD_LABEL: Record<string, string> = {
  workspace: 'Workspace',
  task: 'Task',
  company: 'Company',
  contact: 'Contact',
  lead: 'Inbound contact',
  deal: 'Deal',
  workspace_target: 'Sales target',
  subscription: 'Subscription',
  support_ticket: 'Support query',
  tenant: 'Organisation',
  role: 'Role',
  invitation: 'Invitation',
  membership: 'Member',
  user: 'Person',
};

const LEVEL_LABEL: Record<string, string> = { SUPER: 'Super Workspace', MANAGER: 'Manager Workspace', EXECUTIVE: 'Executive Workspace' };

const ACTOR_LABEL: Record<string, string> = { SYSTEM: 'System', AI_AGENT: 'AI agent', PLATFORM_ADMIN: 'SampForce Console' };

interface Filters {
  category: AuditCategory | '';
  workspaceId: string;
  actorUserId: string;
  entityType: string;
  entityId: string;
  verb: AuditVerb | '';
  /** A day and time to the second, as a datetime-local input gives it, in the viewer's time zone. */
  from: string;
  to: string;
  outcome: AuditOutcome | '';
}
const NO_FILTERS: Filters = { category: '', workspaceId: '', actorUserId: '', entityType: '', entityId: '', verb: '', from: '', to: '', outcome: '' };

const OUTCOME_LABEL: Record<AuditOutcome, string> = { DONE: 'Done', REFUSED: 'Refused' };

function queryOf(f: Filters, tz: string, cursor: string | null, limit = 25): string {
  const p = new URLSearchParams({ limit: String(limit), tz });
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  if (cursor) p.set('cursor', cursor);
  return p.toString();
}

const recordTypeLabel = (type: string) => RECORD_LABEL[type] ?? auditRecordTypeLabel(type);

export function AuditLogView() {
  const t = useT();
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [recordName, setRecordName] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const tz = useMemo(viewerTimeZone, []);
  const id = useId();
  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch }));
  const options = useQuery({ queryKey: ['audit-logs', 'filters'], queryFn: () => api<AuditLogFilters>('/audit-logs/filters'), retry: false });
  const log = useInfiniteQuery({
    queryKey: ['audit-logs', f, tz],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<AuditLogPage>(`/audit-logs?${queryOf(f, tz, pageParam)}`),
    getNextPageParam: (last) => last.nextCursor,
    retry: false,
  });

  const refused = log.error instanceof ApiError && log.error.status === 403 ? log.error : null;
  if (refused) {
    return (
      <Card className="p-5 text-sm text-muted-foreground" data-audit-refused>
        {refused.code === 'AUDIT_NOT_PERMITTED' ? t('Your Super Workspace has not let your workspace read the audit log.') : t('Your role does not include access to the audit log.')}
      </Card>
    );
  }
  const rows = log.data?.pages.flatMap((p) => p.items) ?? [];
  const scope = log.data?.pages[0]?.scope ?? options.data?.scope;
  const filtered = Object.values(f).some(Boolean);
  const showRecord = (r: AuditLogRow) => {
    if (!r.record?.id) return;
    setRecordName(r.record.label ?? recordTypeLabel(r.record.type));
    set({ entityType: r.record.type, entityId: r.record.id });
  };
  const download = async () => {
    setDownloading(true);
    try {
      const { limit: _l, ...rest } = Object.fromEntries(new URLSearchParams(queryOf(f, tz, null)));
      await downloadFile(`/audit-logs/export?${new URLSearchParams(rest)}`, 'sampforce-time-log.csv');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card data-audit-log data-audit-scope={scope}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <CardTitle>{t('Time log')}</CardTitle>
            <InfoTip topic="admin.auditLog" />
          </div>
          <Button variant="outline" size="sm" onClick={download} disabled={downloading} data-audit-download>
            {downloading ? t('Preparing…') : t('Download as spreadsheet')}
          </Button>
        </div>
        <CardDescription>
          {scope === 'TEAM'
            ? t('What the people of your team did, and what was done to your team’s workspaces. Entries cannot be changed or deleted.')
            : t('Everything your organisation recorded: who did it, what they did, which record it touched and when. Entries cannot be changed or deleted.')}{' '}
          {t('Times are to the second, in your time zone ({zone}).', { zone: tz })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label={t('Filter the audit log')}>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-3`} className="block font-medium">{t('Person')}</label>
            <Select id={`${id}-3`} value={f.actorUserId} onChange={(e) => set({ actorUserId: e.target.value })}>
              <option value="">{t('Everyone')}</option>
              {options.data?.people.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </div>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-7`} className="block font-medium">{t('Record')}</label>
            <Select
              id={`${id}-7`}
              value={f.entityType}
              onChange={(e) => {
                setRecordName(null);
                set({ entityType: e.target.value, entityId: '' });
              }}
            >
              <option value="">{t('All records')}</option>
              {options.data?.recordTypes?.map((r) => (
                <option key={r.type} value={r.type}>{t.maybe(recordTypeLabel(r.type))}</option>
              ))}
            </Select>
          </div>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-8`} className="block font-medium">{t('Action')}</label>
            <Select id={`${id}-8`} value={f.verb} onChange={(e) => set({ verb: e.target.value as AuditVerb | '' })}>
              <option value="">{t('All actions')}</option>
              {AUDIT_VERBS.map((v) => (
                <option key={v} value={v}>{t.maybe(AUDIT_VERB_LABEL[v])}</option>
              ))}
            </Select>
          </div>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-1`} className="block font-medium">{t('Kind of change')}</label>
            <Select id={`${id}-1`} value={f.category} onChange={(e) => set({ category: e.target.value as AuditCategory | '' })}>
              <option value="">{t('All kinds')}</option>
              {AUDIT_CATEGORIES.map((c) => (
                <option key={c} value={c}>{t(AUDIT_CATEGORY_LABEL[c])}</option>
              ))}
            </Select>
          </div>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-2`} className="block font-medium">{t('Workspace')}</label>
            <Select id={`${id}-2`} value={f.workspaceId} onChange={(e) => set({ workspaceId: e.target.value })}>
              <option value="">{t('All workspaces')}</option>
              {options.data?.workspaces.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </Select>
          </div>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-4`} className="block font-medium">{t('From')}</label>
            <Input id={`${id}-4`} type="datetime-local" step={1} value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} />
          </div>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-5`} className="block font-medium">{t('To')}</label>
            <Input id={`${id}-5`} type="datetime-local" step={1} value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} />
          </div>
          <div className="space-y-1 text-sm">
            <label htmlFor={`${id}-6`} className="block font-medium">{t('Result')}</label>
            <Select id={`${id}-6`} value={f.outcome} onChange={(e) => set({ outcome: e.target.value as AuditOutcome | '' })}>
              <option value="">{t('Done and refused')}</option>
              <option value="DONE">{t('Done')}</option>
              <option value="REFUSED">{t('Refused attempts')}</option>
            </Select>
          </div>
        </div>
        {(filtered || f.entityId) && (
          <div className="flex flex-wrap items-center gap-2">
            {f.entityId && (
              <Badge data-audit-record-filter>
                {t('Only this record: {name}', { name: recordName ?? f.entityId })}
                <button type="button" className="ms-1.5 underline" onClick={() => { setRecordName(null); set({ entityId: '' }); }}>
                  {t('Show all')}
                </button>
              </Badge>
            )}
            <Button variant="outline" size="sm" onClick={() => { setRecordName(null); setF(NO_FILTERS); }}>
              {t('Clear filters')}
            </Button>
          </div>
        )}

        <div className="overflow-x-auto">
          {log.isPending ? (
            <Skeleton className="h-40" />
          ) : rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('Nothing recorded matches these filters.')}</p>
          ) : (
            <table className="w-full min-w-[820px] text-sm">
              <caption className="sr-only">{t('Audit events, newest first')}</caption>
              <thead className="text-start text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pe-3 text-start font-medium">{t('Date and time')}</th>
                  <th scope="col" className="py-2 pe-3 text-start font-medium">{t('Who')}</th>
                  <th scope="col" className="py-2 pe-3 text-start font-medium">{t('What')}</th>
                  <th scope="col" className="py-2 pe-3 text-start font-medium">{t('Record')}</th>
                  <th scope="col" className="py-2 text-start font-medium">{t('Result')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <AuditRow key={r.id} row={r} onRecord={() => showRecord(r)} />
                ))}
              </tbody>
            </table>
          )}
        </div>
        {log.hasNextPage && (
          <Button variant="outline" size="sm" onClick={() => log.fetchNextPage()} disabled={log.isFetchingNextPage}>
            {log.isFetchingNextPage ? t('Loading…') : t('Load more')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function AuditRow({ row: r, onRecord }: { row: AuditLogRow; onRecord: () => void }) {
  const t = useT();
  const when = exactTimeParts(r.createdAt, t.formatLocale);
  const label = ACTION_LABEL[r.action];
  return (
    <tr className="border-t border-border align-top" data-audit-entry={r.action} data-audit-outcome={r.outcome}>
      <td className="whitespace-nowrap py-2.5 pe-3 tabular text-muted-foreground">
        <time dateTime={r.createdAt} title={relativeTime(r.createdAt)} data-audit-when>
          <span className="block text-foreground">{when.date}</span>
          <span className="block text-xs" data-audit-time>{when.time}</span>
        </time>
      </td>
      <td className="py-2.5 pe-3" data-audit-actor>
        <span className="block font-medium">{r.actor?.name ?? r.actorName ?? t.maybe(ACTOR_LABEL[r.actorType] ?? 'System')}</span>
        {r.actor?.workspace && (
          <span className="block text-xs text-muted-foreground">
            {r.actor.workspace.name === LEVEL_LABEL[r.actor.workspace.level]
              ? t.maybe(r.actor.workspace.name)
              : `${r.actor.workspace.name} · ${t.maybe(LEVEL_LABEL[r.actor.workspace.level] ?? r.actor.workspace.level)}`}
          </span>
        )}
      </td>
      <td className="py-2.5 pe-3">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">{t.maybe(label ?? r.summary ?? r.action)}</span>
          {r.category && <Badge>{t(AUDIT_CATEGORY_LABEL[r.category])}</Badge>}
        </span>
        <span className="block font-mono text-xs text-muted-foreground">{r.action}</span>
        {r.changes.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground" data-audit-changes>
            {r.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        )}
      </td>
      <td className="py-2.5 pe-3" data-audit-record>
        {r.record ? (
          <>
            {r.record.id ? (
              <button type="button" className="block text-start hover:underline" onClick={onRecord} title={t('Show only this record’s history')}>
                {r.record.label ? t.maybe(r.record.label) : recordTypeLabel(r.record.type)}
              </button>
            ) : (
              <span className="block">{r.record.label ? t.maybe(r.record.label) : '—'}</span>
            )}
            {r.record.label !== RECORD_LABEL[r.record.type] && <span className="block text-xs text-muted-foreground">{t.maybe(recordTypeLabel(r.record.type))}</span>}
          </>
        ) : (
          '—'
        )}
      </td>
      <td className="py-2.5">
        <Badge tone={r.outcome === 'REFUSED' ? 'critical' : 'neutral'}>{t.maybe(OUTCOME_LABEL[r.outcome])}</Badge>
      </td>
    </tr>
  );
}
