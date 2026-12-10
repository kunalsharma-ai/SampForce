'use client';

import { isOpenMeeting, type MeetingCenterRow, type MeetingDetail } from '@dealflow/types';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field } from '@dealflow/ui';
import { CalendarCheck, CalendarClock, CalendarX, CheckCircle2, ClipboardList, Loader2, MoreHorizontal, Pencil } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Textarea } from '@/components/crm/select';
import { useMeeting, useMeetingMutations } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';
import { MeetingFormDialog } from './meeting-form';

type Closing = 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';

/** Quick actions of a meeting: edit, move, confirm, mark as held, cancel. */
export function MeetingActions({ m, size = 'sm' }: { m: MeetingCenterRow; size?: 'sm' | 'default' }) {
  const t = useT();
  const [editing, setEditing] = React.useState(false);
  const [closing, setClosing] = React.useState<Closing | null>(null);
  const open = isOpenMeeting(m.status);
  if (!m.canEdit) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size={size === 'sm' ? 'icon' : 'default'} aria-label={t('Meeting actions')}>
            <MoreHorizontal className="size-4" aria-hidden />
            {size !== 'sm' && t('Actions')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil className="size-4" aria-hidden /> {open ? t('Edit or reschedule') : t('Edit details')}
          </DropdownMenuItem>
          {open && m.status !== 'CONFIRMED' && (
            <DropdownMenuItem onSelect={() => setClosing('CONFIRMED')}>
              <CalendarCheck className="size-4" aria-hidden /> {t('Mark as confirmed')}
            </DropdownMenuItem>
          )}
          {open && (
            <DropdownMenuItem onSelect={() => setClosing('COMPLETED')}>
              <CheckCircle2 className="size-4" aria-hidden /> {t('Mark as held')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link href={`/app/meetings/${m.id}/mom`}>
              <ClipboardList className="size-4" aria-hidden /> {t('Prepare MOM')}
            </Link>
          </DropdownMenuItem>
          {open && (
            <DropdownMenuItem onSelect={() => setClosing('CANCELLED')} className="text-critical">
              <CalendarX className="size-4" aria-hidden /> {t('Cancel meeting')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {editing && <EditLoader id={m.id} onClose={() => setEditing(false)} />}
      {closing && <CloseDialog m={m} status={closing} onClose={() => setClosing(null)} />}
    </>
  );
}

function EditLoader({ id, onClose }: { id: string; onClose: () => void }) {
  const d = useMeeting(id);
  if (!d.data) return null;
  return <MeetingFormDialog existing={d.data} onClose={onClose} />;
}

export function CloseDialog({ m, status, onClose, onDone }: { m: Pick<MeetingCenterRow, 'id' | 'title' | 'client'>; status: Closing; onClose: () => void; onDone?: (row: MeetingDetail) => void }) {
  const t = useT();
  const mut = useMeetingMutations().status;
  const [reason, setReason] = React.useState('');
  const title = status === 'CANCELLED' ? t('Cancel this meeting?') : status === 'COMPLETED' ? t('Mark this meeting as held?') : t('Mark this meeting as confirmed?');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <div className="space-y-4 p-6">
          <DialogTitle className="flex items-center gap-2 text-lg font-semibold">
            <CalendarClock className="size-5 text-primary" aria-hidden /> {title}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {m.title}
            {status !== 'COMPLETED' && m.client ? ` · ${t('The client is told by email.')}` : ''}
          </DialogDescription>
          {status !== 'COMPLETED' && (
            <Field id="close-reason" label={status === 'CANCELLED' ? t('Reason (optional)') : t('Note (optional)')}>
              <Textarea rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
          {mut.isError && <p role="alert" className="text-sm text-critical">{mut.error.message}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('Back')}
            </Button>
            <Button
              variant={status === 'CANCELLED' ? 'destructive' : 'default'}
              disabled={mut.isPending}
              onClick={() =>
                mut.mutateAsync({ id: m.id, status, reason: reason.trim() || null }).then((row) => {
                  onDone?.(row);
                  onClose();
                }, () => undefined)
              }
            >
              {mut.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {status === 'CANCELLED' ? t('Cancel meeting') : status === 'COMPLETED' ? t('Mark as held') : t('Mark as confirmed')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
