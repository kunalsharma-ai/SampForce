'use client';

import { CLIENT_MEETING_TYPE_LABELS, CLIENT_NOTIFY_EVENTS, CLIENT_NOTIFY_LABELS, type ClientNotifyPrefs, type ClientWorkspaceAccess } from '@dealflow/types';
import { Button } from '@dealflow/ui';
import { Bell, CalendarClock, MessageSquareText, Settings2 } from 'lucide-react';
import * as React from 'react';
import { Textarea } from '@/components/crm/select';
import { HubCard } from '@/components/my-organization/parts';
import { useClientSettings, useClientWorkspaceMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { HoursDialog } from './calendar';

/** Notifications per client action (in the app and by email), the welcome text, and the booking hours. */
export function SettingsPanel({ access }: { access: ClientWorkspaceAccess }) {
  const t = useT();
  const settings = useClientSettings();
  const m = useClientWorkspaceMutations();
  const [notify, setNotify] = React.useState<ClientNotifyPrefs | null>(null);
  const [welcome, setWelcome] = React.useState<string | null>(null);
  const [hours, setHours] = React.useState(false);
  const [saved, setSaved] = React.useState<string | null>(null);
  if (settings.isPending) return <p className="text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (!settings.data) return <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load. Refresh to try again.')}</p>;
  const s = settings.data;
  const n = notify ?? s.notify;
  const w = welcome ?? s.welcome ?? '';
  const a = s.availability;
  const canSave = access.manageAll;
  const save = async () => {
    setSaved(null);
    await m.saveSettings.mutateAsync({ notify: n, welcome: w.trim() || null }).then(
      () => setSaved(t('Saved.')),
      (e: Error) => setSaved(e.message),
    );
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <HubCard title={t('Notifications')} icon={Bell} tone="amber" className="lg:row-span-2">
        <p className="mb-3 text-sm text-muted-foreground">{t('Who is told: the people who look after the client, or the Super Workspace when nobody is assigned.')}</p>
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-start font-medium">{t('When')}</th>
              <th className="w-20 py-1 font-medium">{t('In the app')}</th>
              <th className="w-20 py-1 font-medium">{t('By email')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {CLIENT_NOTIFY_EVENTS.map((e) => (
              <tr key={e}>
                <td className="py-2">{t.maybe(CLIENT_NOTIFY_LABELS[e])}</td>
                {(['inApp', 'email'] as const).map((ch) => (
                  <td key={ch} className="py-2 text-center">
                    <input
                      type="checkbox"
                      checked={n[e][ch]}
                      disabled={!canSave}
                      aria-label={`${t.maybe(CLIENT_NOTIFY_LABELS[e])}: ${ch === 'inApp' ? t('In the app') : t('By email')}`}
                      onChange={(ev) => setNotify({ ...n, [e]: { ...n[e], [ch]: ev.target.checked } })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </HubCard>
      <HubCard title={t('Welcome text')} icon={MessageSquareText} tone="violet">
        <p className="mb-2 text-sm text-muted-foreground">{t('Shown at the top of every client’s page.')}</p>
        <Textarea rows={4} value={w} disabled={!canSave} onChange={(e) => setWelcome(e.target.value)} placeholder={t('Welcome! Here you can find everything about us. Ask us anything in the chat.')} aria-label={t('Welcome text')} />
      </HubCard>
      <HubCard
        title={t('Booking hours')}
        icon={CalendarClock}
        tone="primary"
        action={
          canSave ? (
            <Button variant="outline" size="sm" onClick={() => setHours(true)}>
              <Settings2 className="size-4" aria-hidden /> {t('Change')}
            </Button>
          ) : undefined
        }
      >
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <dt className="text-muted-foreground">{t('Time zone')}</dt>
          <dd>{a.timeZone}</dd>
          <dt className="text-muted-foreground">{t('Hours')}</dt>
          <dd>
            {a.start} – {a.end}
          </dd>
          <dt className="text-muted-foreground">{t('Meeting length')}</dt>
          <dd>{t('{count} minutes', { count: a.slotMinutes })}</dd>
          <dt className="text-muted-foreground">{t('Gap between meetings')}</dt>
          <dd>{t('{count} minutes', { count: a.bufferMinutes })}</dd>
          <dt className="text-muted-foreground">{t('Meeting types')}</dt>
          <dd>{a.types.map((k) => t.maybe(CLIENT_MEETING_TYPE_LABELS[k])).join(', ')}</dd>
        </dl>
      </HubCard>
      {canSave && (
        <div className="flex items-center gap-3 lg:col-span-2">
          <Button onClick={save} disabled={m.saveSettings.isPending}>
            {t('Save settings')}
          </Button>
          {saved && (
            <p role="status" className="text-sm text-muted-foreground">
              {saved}
            </p>
          )}
        </div>
      )}
      {hours && <HoursDialog availability={a} onClose={() => setHours(false)} />}
    </div>
  );
}
