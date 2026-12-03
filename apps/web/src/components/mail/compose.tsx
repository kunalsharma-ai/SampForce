'use client';

import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { MAIL_ATTACHMENTS_MAX_BYTES, type MailMessageDetail, type MailSendResult } from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LayoutTemplate, Loader2, Paperclip, Send, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useCanUseTemplates } from '@/components/email-templates/activity-style';
import { TemplateFilledNote, TemplatePanel, useTemplateFill } from '@/components/email-templates/template-picker';
import { Textarea } from '@/components/crm/select';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Select } from '@/components/crm/select';
import { fileToBase64, formatBytes, showAddress, splitAddresses, withAccount } from '@/lib/mail';

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';

const prefix = (p: string, subject: string) => (new RegExp(`^${p}:`, 'i').test(subject.trim()) ? subject : `${p}: ${subject}`);

function quoted(m: MailMessageDetail, header: string): string {
  const text = (m.bodyText ?? '').trimEnd();
  return `\n\n${header}\n${text.split('\n').map((l) => `> ${l}`).join('\n')}`;
}

/**
 * New email, reply, reply all and forward from your own mailbox (ADR 0111), with attachments. Replies keep the
 * conversation together in Outlook, Gmail and the recipient's mail app.
 */
export function MailCompose({
  mode,
  original,
  me,
  onClose,
  templateId,
  accountId = null,
  senders = [],
}: {
  mode: ComposeMode;
  original?: MailMessageDetail | null;
  me: string;
  onClose: () => void;
  /** The shared email account being read (ADR 0116), or null for the person's own mailbox. */
  accountId?: string | null;
  /** Other accounts this person may send from; the email can go out from one of them instead. */
  senders?: { id: string; address: string; name: string }[];
  /** A library template (ADR 0113) to put in straight away, from "Write email" on the templates page. */
  templateId?: string | null;
}) {
  const t = useT();
  const qc = useQueryClient();
  const o = original ?? null;
  const others = (list: { address: string }[]) => list.map((a) => a.address).filter((a) => a !== me.toLowerCase());
  const initialTo =
    mode === 'reply' || mode === 'replyAll'
      ? o?.from.address === me.toLowerCase()
        ? o.to.map((a) => a.address).join(', ')
        : (o?.replyTo ?? o?.from.address ?? '')
      : '';
  const initialCc = mode === 'replyAll' && o ? [...new Set([...others(o.to), ...others(o.cc)])].filter((a) => a !== initialTo).join(', ') : '';
  const [to, setTo] = useState(initialTo);
  const [cc, setCc] = useState(initialCc);
  const [bcc, setBcc] = useState('');
  const [showCc, setShowCc] = useState(!!initialCc);
  const [subject, setSubject] = useState(o ? prefix(mode === 'forward' ? 'Fwd' : 'Re', o.subject) : '');
  const [body, setBody] = useState(() => {
    if (!o) return '';
    const when = new Date(o.date).toLocaleString(t.formatLocale, { dateStyle: 'medium', timeStyle: 'short' });
    if (mode === 'forward') {
      const head = [
        '---------- Forwarded message ---------',
        `${t('From')}: ${showAddress(o.from)}`,
        `${t('Date')}: ${when}`,
        `${t('Subject')}: ${o.subject}`,
        `${t('To')}: ${o.to.map(showAddress).join(', ')}`,
      ].join('\n');
      return `\n\n${head}\n\n${o.bodyText ?? ''}`;
    }
    return quoted(o, t('On {date}, {name} wrote:', { date: when, name: showAddress(o.from) }));
  });
  const [files, setFiles] = useState<File[]>([]);
  const [keep, setKeep] = useState<number[]>(() => (mode === 'forward' && o ? o.attachments.map((a) => a.index) : []));
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const fromAddress = senders.find((s) => s.id === from)?.address ?? me;
  const input = useRef<HTMLInputElement>(null);
  const canTemplates = useCanUseTemplates();
  const [showTemplates, setShowTemplates] = useState(false);
  // The template is filled for the first To address; a reply knows the sender's display name too.
  const templates = useTemplateFill({
    recipient: () => {
      const first = splitAddresses(to)[0];
      const known = o && first ? [o.from, ...o.to, ...o.cc].find((a) => a.address.toLowerCase() === first.toLowerCase()) : undefined;
      return { ...(first ? { to: first } : {}), ...(known?.name ? { toName: known.name } : {}) };
    },
    setBody,
    setSubject,
    fillSubject: mode === 'new',
  });
  const started = useRef(false);
  useEffect(() => {
    if (templateId && !started.current) {
      started.current = true;
      templates.pick({ id: templateId, name: '' });
    }
  }, [templateId, templates]);
  const total = files.reduce((n, f) => n + f.size, 0) + (o ? o.attachments.filter((a) => keep.includes(a.index)).reduce((n, a) => n + a.size, 0) : 0);

  const send = useMutation({
    mutationFn: async () => {
      const attachments = await Promise.all(files.map(async (f) => ({ filename: f.name, contentType: f.type || 'application/octet-stream', content: await fileToBase64(f) })));
      return api<MailSendResult>(withAccount('/mail/send', accountId), {
        method: 'POST',
        json: {
          to: splitAddresses(to),
          cc: splitAddresses(cc),
          bcc: splitAddresses(bcc),
          subject,
          body,
          attachments,
          ...(from ? { sendingAccountId: from } : {}),
          ...(o && (mode === 'reply' || mode === 'replyAll') ? { inReplyToId: o.id } : {}),
          ...(o && mode === 'forward' ? { forwardOfId: o.id, forwardAttachments: keep } : {}),
        },
      });
    },
    onSuccess: async () => {
      onClose();
      await qc.invalidateQueries({ queryKey: ['mail'] });
    },
  });

  const submit = () => {
    if (!splitAddresses(to).length) return setError(t('Add at least one recipient'));
    const all = [...splitAddresses(to), ...splitAddresses(cc), ...splitAddresses(bcc)];
    const wrong = all.find((a) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
    if (wrong) return setError(t('Check the address {address}', { address: wrong }));
    if (total > MAIL_ATTACHMENTS_MAX_BYTES) return setError(t('Attachments can be up to {size} in total.', { size: formatBytes(MAIL_ATTACHMENTS_MAX_BYTES) }));
    setError(null);
    send.mutate();
  };

  const title = mode === 'new' ? t('New email') : mode === 'forward' ? t('Forward') : mode === 'replyAll' ? t('Reply all') : t('Reply');
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto p-6" data-testid="mail-compose">
        <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('From {address}', { address: fromAddress })}</DialogDescription>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {senders.length > 0 && (
            <Field id="compose-from" label={t('From')}>
              <Select value={from} onChange={(e) => setFrom(e.target.value)} data-testid="compose-from">
                <option value="">{me}</option>
                {senders
                  .filter((s) => s.address !== me)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.address}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Field id="compose-to" label={t('To')}>
                <Input value={to} onChange={(e) => setTo(e.target.value)} onBlur={() => templates.recipientChanged(body)} placeholder="name@company.com, …" autoComplete="off" autoFocus={mode === 'new' || mode === 'forward'} />
              </Field>
            </div>
            {!showCc && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowCc(true)}>
                {t('Cc / Bcc')}
              </Button>
            )}
          </div>
          {showCc && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="compose-cc" label={t('Cc')}>
                <Input value={cc} onChange={(e) => setCc(e.target.value)} autoComplete="off" />
              </Field>
              <Field id="compose-bcc" label={t('Bcc')}>
                <Input value={bcc} onChange={(e) => setBcc(e.target.value)} autoComplete="off" />
              </Field>
            </div>
          )}
          <Field id="compose-subject" label={t('Subject')}>
            <Input value={subject} maxLength={500} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          {showTemplates && (
            <TemplatePanel
              pending={templates.pending}
              onClose={() => setShowTemplates(false)}
              onPick={(tpl) => {
                templates.pick(tpl);
                setShowTemplates(false);
              }}
            />
          )}
          <Field id="compose-body" label={t('Message')}>
            <Textarea className="min-h-64 font-[inherit]" value={body} maxLength={200_000} onChange={(e) => setBody(e.target.value)} autoFocus={mode === 'reply' || mode === 'replyAll'} />
          </Field>

          <TemplateFilledNote filled={templates.filled} error={templates.error} />
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {o?.attachments
                .filter((a) => keep.includes(a.index))
                .map((a) => (
                  <Chip key={`o${a.index}`} label={`${a.filename} (${formatBytes(a.size)})`} onRemove={() => setKeep((k) => k.filter((i) => i !== a.index))} removeLabel={t('Remove {name}', { name: a.filename })} />
                ))}
              {files.map((f, i) => (
                <Chip key={`${f.name}-${i}`} label={`${f.name} (${formatBytes(f.size)})`} onRemove={() => setFiles((fs) => fs.filter((_, j) => j !== i))} removeLabel={t('Remove {name}', { name: f.name })} />
              ))}
            </div>
            <input
              ref={input}
              type="file"
              multiple
              className="sr-only"
              data-testid="compose-files"
              aria-label={t('Attach files')}
              onChange={(e) => {
                setFiles((fs) => [...fs, ...Array.from(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </div>

          {(error || send.error) && (
            <p role="alert" className="text-sm text-critical">
              {error ?? send.error!.message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => input.current?.click()}>
                <Paperclip /> {t('Attach files')}
              </Button>
              {canTemplates && (
              <Button type="button" variant="outline" aria-expanded={showTemplates} onClick={() => setShowTemplates((v) => !v)} data-testid="compose-templates">
                {templates.pending ? <Loader2 className="animate-spin" /> : <LayoutTemplate />} {t('Templates')}
              </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('Discard')}
              </Button>
              <Button type="submit" disabled={send.isPending}>
                {send.isPending ? <Loader2 className="animate-spin" /> : <Send />} {t('Send')}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Chip({ label, onRemove, removeLabel }: { label: string; onRemove: () => void; removeLabel: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-muted px-3 py-1 text-xs">
      <Paperclip className="size-3" /> {label}
      <button type="button" onClick={onRemove} aria-label={removeLabel} className="ml-1 rounded-full p-0.5 hover:bg-background">
        <X className="size-3" />
      </button>
    </span>
  );
}
