'use client';

import { useT } from '@/lib/i18n';
import { useMembers } from '@/lib/crm';
import { useDepartments, useDesignations, useSetMemberOrg } from '@/lib/company-crm';

const selectClass = 'h-8 w-full rounded-md border border-input bg-surface px-2 text-sm';

/**
 * A person's job title, department and reporting manager (ADR 0060): what Command Center they get and who sees their
 * records. Moved here from the old Team Management page (ADR 0112).
 */
export function MemberPosition({ userId }: { userId: string }) {
  const t = useT();
  const members = useMembers();
  const designations = useDesignations();
  const departments = useDepartments();
  const save = useSetMemberOrg();
  const m = members.data?.find((x) => x.userId === userId);
  if (!m) return null;
  const set = (input: { designationId?: string | null; departmentId?: string | null; reportingManagerId?: string | null }) => save.mutate({ membershipId: m.membershipId, input });
  return (
    <div className="grid gap-1.5 rounded-md border border-border p-2 sm:grid-cols-3" data-member-position={m.email}>
      <p className="text-sm font-medium sm:col-span-3">{m.name}</p>
      <select aria-label={t('Designation for {name}', { name: m.name })} value={m.designation?.id ?? ''} disabled={save.isPending} onChange={(e) => set({ designationId: e.target.value || null })} className={selectClass}>
        <option value="">{t('No designation')}</option>
        {designations.data
          ?.filter((d) => !d.archived || d.id === m.designation?.id)
          .map((d) => (
            <option key={d.id} value={d.id}>
              {t.maybe(d.name)}
            </option>
          ))}
      </select>
      <select aria-label={t('Department for {name}', { name: m.name })} value={m.department?.id ?? ''} disabled={save.isPending} onChange={(e) => set({ departmentId: e.target.value || null })} className={selectClass}>
        <option value="">{t('No department')}</option>
        {departments.data
          ?.filter((d) => !d.archived || d.id === m.department?.id)
          .map((d) => (
            <option key={d.id} value={d.id}>
              {t.maybe(d.name)}
            </option>
          ))}
      </select>
      <select aria-label={t('Reporting manager for {name}', { name: m.name })} value={m.reportingManager?.id ?? ''} disabled={save.isPending} onChange={(e) => set({ reportingManagerId: e.target.value || null })} className={selectClass}>
        <option value="">{t('Reports to nobody')}</option>
        {members.data
          ?.filter((o) => o.userId !== m.userId && o.status === 'ACTIVE')
          .map((o) => (
            <option key={o.userId} value={o.userId}>
              {t('Reports to {name}', { name: o.name })}
            </option>
          ))}
      </select>
      {save.error && (
        <span role="alert" className="text-xs text-critical sm:col-span-3">
          {save.error.message}
        </span>
      )}
    </div>
  );
}
