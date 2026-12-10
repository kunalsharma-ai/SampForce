'use client';

import { isOpenMeeting } from '@dealflow/types';
import { Button, Card } from '@dealflow/ui';
import { CalendarDays, Plus } from 'lucide-react';
import * as React from 'react';
import { useMeetingList } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';
import { MeetingCard } from './calendar';
import { MeetingFormDialog } from './meeting-form';
import { useMeetingZone } from './parts';

/**
 * A company's meetings (ADR 0146): every meeting with the company, coming and past, from Meetings, the Client Workspace
 * and SampConnect alike, with "Add meeting" already filled with the company.
 */
export function CompanyMeetings({ company }: { company: { id: string; name: string; domain?: string | null; industry?: string | null; country?: string | null } }) {
  const t = useT();
  const tz = useMeetingZone();
  const canWrite = useCan('activities:write');
  const list = useMeetingList('all', { companyId: company.id, limit: 100 });
  const [adding, setAdding] = React.useState(false);
  const [showPast, setShowPast] = React.useState(false);
  const rows = list.data ?? [];
  const now = Date.now();
  const coming = rows.filter((m) => isOpenMeeting(m.status) && new Date(m.endAt).getTime() >= now).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const past = rows.filter((m) => !coming.includes(m));
  return (
    <Card className="p-5 sm:p-6" data-testid="company-meetings">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <CalendarDays className="size-5 text-primary" aria-hidden /> {t('Meetings')}
        </h2>
        <span className="text-sm text-muted-foreground">{t('{coming} coming · {past} past', { coming: coming.length, past: past.length })}</span>
        {canWrite && (
          <Button className="ms-auto" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden /> {t('Add meeting')}
          </Button>
        )}
      </div>
      {list.isPending ? null : !rows.length ? (
        <p className="text-sm text-muted-foreground">{t('No meetings with {company} yet.', { company: company.name })}</p>
      ) : (
        <div className="space-y-2">
          {coming.map((m) => (
            <MeetingCard key={m.id} m={m} tz={tz} />
          ))}
          {past.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setShowPast((v) => !v)}>
              {showPast ? t('Hide past meetings') : t('Show {count} past meetings', { count: past.length })}
            </Button>
          )}
          {showPast && past.map((m) => <MeetingCard key={m.id} m={m} tz={tz} compact />)}
        </div>
      )}
      {adding && <MeetingFormDialog company={{ id: company.id, name: company.name, domain: company.domain ?? null, industry: company.industry ?? null, country: company.country ?? null }} onClose={() => setAdding(false)} />}
    </Card>
  );
}
