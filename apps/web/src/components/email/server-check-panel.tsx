'use client';

import { Button, cn } from '@dealflow/ui';
import type { EmailServerCheck } from '@dealflow/types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, RefreshCw, ServerCrash, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';

/**
 * Whether this SampForce server can ask mail servers about mailboxes (ADR 0125). Mailbox checks need outgoing
 * port 25, which many hosting providers block; this says so plainly, with what to do, instead of leaving every
 * address as a vague Unknown.
 */
export function ServerCheckPanel() {
  const t = useT();
  const qc = useQueryClient();
  const [testing, setTesting] = useState(false);
  const q = useQuery({
    queryKey: ['email-verifier', 'server-check'],
    queryFn: () => api<EmailServerCheck>('/email-verifier/server-check'),
    staleTime: 5 * 60_000,
  });
  const retest = async () => {
    setTesting(true);
    try {
      const fresh = await api<EmailServerCheck>('/email-verifier/server-check?fresh=true');
      qc.setQueryData(['email-verifier', 'server-check'], fresh);
      void qc.invalidateQueries({ queryKey: ['email-verifier'], predicate: (x) => x.queryKey[1] !== 'server-check' });
    } finally {
      setTesting(false);
    }
  };
  const r = q.data;
  if (!r) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground" role="status">
        <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> {t('Testing whether this server can check mailboxes…')}
      </div>
    );
  }
  const ok = r.state === 'open';
  const Icon = ok ? CheckCircle2 : r.state === 'refused' ? ShieldAlert : ServerCrash;
  return (
    <section
      aria-label={t('Mailbox checks on this server')}
      data-server-check={r.state}
      className={cn(
        'flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3',
        ok ? 'border-success/40 bg-success/5' : 'border-warning/50 bg-warning/10',
      )}
    >
      <span aria-hidden className={cn('mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-white dark:text-background', ok ? 'bg-success' : 'bg-warning')}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-1 text-sm">
        {ok && (
          <>
            <p className="font-semibold">{t('Mailbox checks are working on this server.')}</p>
            <p className="text-muted-foreground">
              {r.host ? t('A test reached the mail server {host} in {ms} ms.', { host: r.host, ms: r.ms }) : t('Mail servers can be reached from this server.')}{' '}
              {t('Each address gets a real Valid or Invalid answer, unless its company accepts every address.')}
            </p>
          </>
        )}
        {r.state === 'blocked' && (
          <>
            <p className="font-semibold">{t('This server cannot check mailboxes: outgoing port 25 is blocked.')}</p>
            <p>{t('SampForce still checks spelling, throwaway services and whether each company domain is real and receives email (shown as Domain OK), but it cannot ask whether a single mailbox exists.')}</p>
            <p className="text-muted-foreground">
              {t('To fix it, ask your hosting provider to open outgoing port 25 for this server (AWS, Hetzner, Google Cloud and most others do it on request), then press Test again. Addresses are checked again by themselves once it works.')}
            </p>
          </>
        )}
        {r.state === 'refused' && (
          <>
            <p className="font-semibold">{t('Mail servers can be reached, but the one tested refused to answer this server.')}</p>
            {r.reply && <p className="break-words font-mono text-xs">{r.reply.slice(0, 200)}</p>}
            <p className="text-muted-foreground">
              {t('This usually means the server’s address is on a block list or has no reverse DNS name. Give the server a reverse DNS (PTR) name that matches {helo}, and set EMAIL_VERIFIER_HELO to it.', { helo: r.helo })}
            </p>
          </>
        )}
        {r.state === 'off' && <p className="font-semibold">{t('Mailbox checks are switched off on this server (EMAIL_VERIFIER_SMTP=false). Addresses are checked as far as their domain.')}</p>}
        {r.heloLooksWrong && r.state !== 'off' && (
          <p className="text-xs text-muted-foreground">{t('This server introduces itself to mail servers as {helo}. Set EMAIL_VERIFIER_HELO to your real domain name for more answers.', { helo: r.helo })}</p>
        )}
        <p className="text-xs text-muted-foreground">{t('Tested {when}', { when: relativeTime(r.checkedAt) })}</p>
      </div>
      <Button size="sm" variant="outline" onClick={() => void retest()} disabled={testing}>
        <RefreshCw aria-hidden className={cn(testing && 'motion-safe:animate-spin')} /> {testing ? t('Testing…') : t('Test again')}
      </Button>
    </section>
  );
}
