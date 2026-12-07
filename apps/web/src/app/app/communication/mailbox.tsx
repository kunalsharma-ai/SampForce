'use client';

import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { type EmailRow, sendEmailSchema } from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LayoutTemplate, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmailAssist } from '@/components/ai/email-assist';
import { Textarea } from '@/components/crm/select';
import { useCanUseTemplates } from '@/components/email-templates/activity-style';
import { TemplateFilledNote, TemplatePanel, useTemplateFill } from '@/components/email-templates/template-picker';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';

/** The compose box used by the inbox and record pages. Sends from the person's own connected mailbox. */
export function ComposeDialog({
  open,
  onOpenChange,
  to: initialTo = '',
  contactId,
  leadId,
  subject: initialSubject = '',
  body: initialBody = '',
  replyTo,
  conversationId,
  template,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  to?: string;
  contactId?: string;
  leadId?: string;
  subject?: string;
  body?: string;
  /** The received email this answers, so the assistant can read it. */
  replyTo?: string;
  /** Keep the reply in this inbox conversation (your own mailbox only). */
  conversationId?: string;
  /** A library template to fill in when the box opens ("Write email" on Email Templates). */
  template?: { id: string; name: string } | null;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [to, setTo] = useState(initialTo);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: () =>
      api<EmailRow>('/emails/send', {
        method: 'POST',
        json: { to, subject, body, contactId, leadId, conversationId },
      }),
    onSuccess: async () => {
      setSubject('');
      setBody('');
      onOpenChange(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['emails'] }),
        qc.invalidateQueries({ queryKey: ['activities'] }),
        qc.invalidateQueries({ queryKey: ['inbox'] }),
      ]);
    },
  });
  // Library templates (ADR 0113), filled for this record, or for the typed address when there is none.
  const canTemplates = useCanUseTemplates();
  const [showTemplates, setShowTemplates] = useState(false);
  const templates = useTemplateFill({
    recipient: () => (contactId ? { contactId } : leadId ? { leadId } : to.trim() ? { to: to.trim() } : {}),
    setBody,
    setSubject,
    fillSubject: !replyTo,
  });
  const placed = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !template || placed.current === template.id) return;
    placed.current = template.id;
    templates.pick(template);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, template?.id]);
  const submit = () => {
    const r = sendEmailSchema.safeParse({ to, subject, body });
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), t.maybe(i.message)])));
      return;
    }
    setErrors({});
    send.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-6">
        <DialogTitle className="text-lg font-semibold">{t('New email')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('Sent from your connected mailbox and logged on the matching contact.')}
        </DialogDescription>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field id="mail-to" label={t('To')} error={errors.to}>
            <Input
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              onBlur={() => templates.recipientChanged(body)}
              autoComplete="off"
            />
          </Field>
          <Field id="mail-subject" label={t('Subject')} error={errors.subject}>
            <Input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          {canTemplates && (
            <div className="space-y-2">
              {showTemplates ? (
                <TemplatePanel
                  pending={templates.pending}
                  onClose={() => setShowTemplates(false)}
                  onPick={(tpl) => {
                    templates.pick(tpl);
                    setShowTemplates(false);
                  }}
                />
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={() => setShowTemplates(true)} data-testid="compose-templates">
                  {templates.pending ? <Loader2 className="animate-spin" /> : <LayoutTemplate />} {t('Insert a template')}
                </Button>
              )}
              <TemplateFilledNote filled={templates.filled} error={templates.error} />
            </div>
          )}
          <Field id="mail-body" label={t('Message')} error={errors.body}>
            <Textarea
              className="min-h-40"
              value={body}
              maxLength={20_000}
              onChange={(e) => setBody(e.target.value)}
            />
          </Field>
          <EmailAssist
            subject={subject}
            body={body}
            target={{ contactId, leadId, emailId: replyTo }}
            onApply={(v) => {
              if (v.subject !== undefined) setSubject(v.subject);
              if (v.body !== undefined) setBody(v.body);
            }}
          />
          {send.error && (
            <p role="alert" className="text-sm text-critical">
              {send.error.message}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={send.isPending}>
              {t('Send')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
