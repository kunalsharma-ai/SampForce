'use client';

import { MOM_EMAIL_STATUS_LABELS, type MomEmailRow, type MomEmailStatus } from '@dealflow/types';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Skeleton } from '@dealflow/ui';
import { AlertTriangle, CheckCircle2, Clock, Mail, Paperclip, Pencil, RotateCcw, Save, Send, Trash2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { useT } from '@/lib/i18n';
import { useMomEmailDefaults, useMomEmailMutations, useMomEmails } from '@/lib/meeting-center';

const field = 'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70';

const STATUS_TONE: Record<MomEmailStatus, 'neutral' | 'primary' | 'success' | 'critical'> = { DRAFT: 'neutral', SENDING: 'primary', SENT: 'success', FAILED: 'critical' };

const splitAddresses = (s: string) =>
  s
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * "Send MOM to client" (ADR 0146): from an account the person holds the "send" permission on in Communication
 * Settings, over that account's SMTP server. Shown as sent only when the mail server accepted it.
 */
export function SendMomDialog({ meetingId, email, onClose, onResult }: { meetingId: string; email: MomEmailRow | null; onClose: () => void; onResult: (row: MomEmailRow) => void }) {
  const t = useT();
  const defaults = useMomEmailDefaults(meetingId, true);
  const mut = useMomEmailMutations(meetingId);
  const [form, setForm] = React.useState<{ accountId: string; to: string; cc: string; bcc: string; subject: string; message: string; attachPdf: boolean } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const d = defaults.data;

  React.useEffect(() => {
    if (!d || form) return;
    const account = email?.account?.id ?? d.accounts.find((a) => a.isDefault)?.id ?? d.accounts[0]?.id ?? '';
    setForm(
      email
        ? { accountId: account, to: email.to.join(', '), cc: email.cc.join(', '), bcc: email.bcc.join(', '), subject: email.subject, message: email.message, attachPdf: email.attachPdf }
        : { accountId: account, to: d.to.join(', '), cc: d.cc.join(', '), bcc: '', subject: d.subject, message: d.message, attachPdf: true },
    );
  }, [d, email, form]);

  const busy = mut.save.isPending;
  const submit = async (send: boolean) => {
    if (!form) return;
    setError(null);
    try {
      const row = await mut.save.mutateAsync({
        id: email?.id,
        accountId: form.accountId,
        to: splitAddresses(form.to),
        cc: splitAddresses(form.cc),
        bcc: splitAddresses(form.bcc),
        subject: form.subject,
        message: form.message,
        attachPdf: form.attachPdf,
        send,
      });
      if (row.status === 'FAILED') {
        setError(row.error ?? t('The mail server did not accept the email.'));
        return;
      }
      onResult(row);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not save the email.'));
    }
  };

  const ids = { from: React.useId(), to: React.useId(), cc: React.useId(), bcc: React.useId(), subject: React.useId(), message: React.useId() };
  const sendBlocked = d?.blocked ?? null;

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-[3%] max-h-[94dvh] max-w-2xl overflow-y-auto">
        <DialogTitle className="flex items-center gap-2 text-lg font-semibold">
          <Mail className="size-5 text-primary" aria-hidden /> {t('Send MOM to client')}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('The client version of the minutes goes below your message. Internal notes are never sent.')}
        </DialogDescription>

        {defaults.isLoading || !form ? (
          <Skeleton className="h-80 w-full" />
        ) : (
          <div className="space-y-3">
            {sendBlocked && (
              <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {t.maybe(sendBlocked)}
                  {!d?.accounts.length && (
                    <>
                      {' '}
                      <Link href="/app/communication-settings" className="font-medium underline">
                        {t('Open Communication Settings')}
                      </Link>
                    </>
                  )}
                </span>
              </p>
            )}
            <div className="space-y-1">
              <label htmlFor={ids.from} className="text-sm font-medium">
                {t('Send from')}
              </label>
              <select id={ids.from} className={field} value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} disabled={!d?.accounts.length}>
                {!d?.accounts.length && <option value="">{t('No account with the send permission')}</option>}
                {d?.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.address}){a.health === 'error' ? ` · ${t('last send failed')}` : ''}
                  </option>
                ))}
              </select>
            </div>
            {(
              [
                ['to', t('To')],
                ['cc', t('CC')],
                ['bcc', t('BCC')],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="space-y-1">
                <label htmlFor={ids[k]} className="text-sm font-medium">
                  {label}
                </label>
                <input id={ids[k]} className={field} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} placeholder={k === 'to' ? 'name@client.com' : ''} />
              </div>
            ))}
            <p className="-mt-1 text-xs text-muted-foreground">{t('Separate addresses with commas.')}</p>
            <div className="space-y-1">
              <label htmlFor={ids.subject} className="text-sm font-medium">
                {t('Subject')}
              </label>
              <input id={ids.subject} className={field} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label htmlFor={ids.message} className="text-sm font-medium">
                {t('Message')}
              </label>
              <textarea id={ids.message} rows={9} className={field} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.attachPdf} onChange={(e) => setForm({ ...form, attachPdf: e.target.checked })} />
              <Paperclip className="size-4 text-muted-foreground" aria-hidden /> {t('Attach the MOM as a PDF')}
            </label>
            {error && (
              <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100">
                {t('Not sent.')} {t.maybe(error)}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                {t('Cancel')}
              </Button>
              <Button variant="outline" onClick={() => void submit(false)} disabled={busy || !form.accountId}>
                <Save className="size-4" aria-hidden /> {t('Save as draft')}
              </Button>
              <Button onClick={() => void submit(true)} disabled={busy || !!sendBlocked || !form.accountId}>
                <Send className="size-4" aria-hidden /> {busy ? t('Sending…') : t('Send now')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Every MOM email of the meeting: drafts, sent and failed, with what the mail server said. */
export function MomEmailHistory({ meetingId, canEdit, onEdit }: { meetingId: string; canEdit: boolean; onEdit: (row: MomEmailRow) => void }) {
  const t = useT();
  const emails = useMomEmails(meetingId);
  const mut = useMomEmailMutations(meetingId);
  const [error, setError] = React.useState<string | null>(null);
  const rows = emails.data ?? [];
  const when = (iso: string) => new Date(iso).toLocaleString(t.formatLocale, { dateStyle: 'medium', timeStyle: 'short' });

  const retry = async (row: MomEmailRow) => {
    setError(null);
    try {
      const r = await mut.send.mutateAsync(row.id);
      if (r.status === 'FAILED') setError(r.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not send the email.'));
    }
  };
  const remove = async (row: MomEmailRow) => {
    if (!window.confirm(t('Delete this email?'))) return;
    try {
      await mut.remove.mutateAsync(row.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not delete the email.'));
    }
  };

  return (
    <section aria-labelledby="mom-emails" className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <h2 id="mom-emails" className="mb-3 flex items-center gap-2 font-semibold">
        <Mail className="size-4 text-primary" aria-hidden /> {t('Emails to the client')}
      </h2>
      {error && (
        <p role="alert" className="mb-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100">
          {t.maybe(error)}
        </p>
      )}
      {emails.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : !rows.length ? (
        <p className="text-sm text-muted-foreground">{t('The MOM has not been emailed yet.')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={STATUS_TONE[r.status]}>
                    {r.status === 'SENT' ? <CheckCircle2 className="size-3" aria-hidden /> : r.status === 'FAILED' ? <AlertTriangle className="size-3" aria-hidden /> : <Clock className="size-3" aria-hidden />}
                    {t.maybe(MOM_EMAIL_STATUS_LABELS[r.status])}
                  </Badge>
                  <span className="truncate text-sm font-medium">{r.subject}</span>
                  {r.attachPdf && <Paperclip className="size-3.5 text-muted-foreground" aria-label={t('PDF attached')} />}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t('To {to}', { to: r.to.join(', ') })}
                  {r.cc.length ? ` · ${t('CC {cc}', { cc: r.cc.join(', ') })}` : ''}
                  {r.bcc.length ? ` · ${t('BCC {count}', { count: r.bcc.length })}` : ''}
                </p>
                <p className="text-xs text-muted-foreground">
                  {r.status === 'SENT' && r.sentAt
                    ? t('Sent {when} from {from} by {name}. The mail server accepted it.', { when: when(r.sentAt), from: r.from ?? '—', name: r.createdBy?.name ?? '—' })
                    : t('Last changed {when} by {name}', { when: when(r.updatedAt), name: r.createdBy?.name ?? '—' })}
                </p>
                {r.rejected.length > 0 && <p className="text-xs text-warning">{t('Refused by the mail server: {list}', { list: r.rejected.join(', ') })}</p>}
                {r.status === 'FAILED' && r.error && <p className="text-xs text-critical">{t.maybe(r.error)}</p>}
              </div>
              {canEdit && r.canSend && (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="outline" onClick={() => onEdit(r)}>
                    <Pencil className="size-3.5" aria-hidden /> {r.status === 'DRAFT' ? t('Edit draft') : t('Edit')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={mut.send.isPending} onClick={() => void retry(r)}>
                    {r.status === 'FAILED' ? <RotateCcw className="size-3.5" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
                    {r.status === 'FAILED' ? t('Try again') : t('Send now')}
                  </Button>
                  <Button size="sm" variant="ghost" className={cn('text-critical')} aria-label={t('Delete this email')} onClick={() => void remove(r)}>
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
