'use client';

import { Badge, Button, Card, CardContent, Field, Input, Skeleton, cn } from '@dealflow/ui';
import { MAIL_PRESET_KEYS, MAIL_PRESETS, type MailPresetKey, type MailSecurity, type MailStatus, type MailTestResult } from '@dealflow/types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Inbox, KeyRound, Loader2, PlugZap, RefreshCw, Send, ShieldCheck, TriangleAlert, Unplug, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Select } from '@/components/crm/select';
import { api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useMailStatus } from '@/lib/mail';

const SECURITY_LABEL: Record<MailSecurity, 'SSL/TLS' | 'STARTTLS' | 'None (private server only)'> = { tls: 'SSL/TLS', starttls: 'STARTTLS', none: 'None (private server only)' };

/**
 * Connect your own mailbox (ADR 0111): one screen with the current state on top, then three steps: pick your email
 * provider, sign in, done. Server names are filled in for the well-known providers.
 */
export function MailConnect() {
  const t = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const status = useMailStatus();
  const account = status.data?.account ?? null;
  const [preset, setPreset] = useState<MailPresetKey | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (account && !preset) setPreset(account.settings.preset);
  }, [account, preset]);

  const banner = (() => {
    if (params.get('connected')) {
      return params.get('smtp') === 'blocked'
        ? { tone: 'warning' as const, text: t('Your mailbox is connected and SampForce can read your email. Sending is blocked by Microsoft until your admin switches on Authenticated SMTP (see below).') }
        : { tone: 'success' as const, text: t('Your mailbox is connected. Your email is on its way into SampForce.') };
    }
    const error = params.get('error');
    if (error) return { tone: 'critical' as const, text: params.get('message') || t('Microsoft sign-in did not finish ({code}). Try again.', { code: error }) };
    return null;
  })();

  const refresh = () => qc.invalidateQueries({ queryKey: ['mail'] });

  if (status.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!status.data?.allowed) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          {t('Your role or your plan does not include connecting a mailbox. Ask your Super Workspace admin.')}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {banner && (
        <div
          role="status"
          className={cn(
            'rounded-lg border px-4 py-3 text-sm',
            banner.tone === 'success' && 'border-success/40 bg-success/10 text-success',
            banner.tone === 'warning' && 'border-warning/40 bg-warning/10 text-warning',
            banner.tone === 'critical' && 'border-critical/40 bg-critical/10 text-critical',
          )}
        >
          {banner.text}
        </div>
      )}

      {account && !editing ? (
        <ConnectionCard status={status.data} onChange={() => setEditing(true)} onRemoved={() => { setPreset(null); void refresh(); router.replace('/app/mail/connect'); }} />
      ) : (
        <>
          <section aria-labelledby="step-1" className="space-y-3">
            <StepTitle n={1} id="step-1" text={t('Choose your email provider')} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-labelledby="step-1">
              {MAIL_PRESET_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={preset === k}
                  data-testid={`mail-preset-${k}`}
                  onClick={() => setPreset(k)}
                  className={cn(
                    'flex min-h-20 flex-col items-start gap-1 rounded-xl border bg-surface p-4 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    preset === k ? 'border-primary bg-primary/5 shadow-sm' : 'border-border',
                  )}
                >
                  <span className="text-sm font-semibold">{t.maybe(MAIL_PRESETS[k].name)}</span>
                  <span className="text-xs text-muted-foreground">
                    {MAIL_PRESETS[k].auth === 'microsoft' ? t('Sign in with Microsoft') : t('Email address and app password')}
                  </span>
                </button>
              ))}
            </div>
          </section>
          {preset && (
            <section aria-labelledby="step-2" className="space-y-3">
              <StepTitle n={2} id="step-2" text={MAIL_PRESETS[preset].auth === 'microsoft' ? t('Sign in') : t('Sign in and check')} />
              {MAIL_PRESETS[preset].auth === 'microsoft' ? (
                <MicrosoftForm preset={preset as 'microsoft365' | 'outlook'} status={status.data} />
              ) : (
                <PasswordForm key={preset} preset={preset} status={status.data} onDone={() => { setEditing(false); void refresh(); }} />
              )}
            </section>
          )}
          {account && (
            <Button variant="ghost" onClick={() => setEditing(false)}>
              {t('Cancel')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function StepTitle({ n, id, text }: { n: number; id: string; text: string }) {
  return (
    <h2 id={id} className="flex items-center gap-2 text-base font-semibold">
      <span className="grid size-6 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{n}</span>
      {text}
    </h2>
  );
}

/** What is connected, whether reading and sending work, and the buttons to test, change or remove it. */
function ConnectionCard({ status, onChange, onRemoved }: { status: MailStatus; onChange: () => void; onRemoved: () => void }) {
  const t = useT();
  const a = status.account!;
  const s = a.settings;
  const [result, setResult] = useState<MailTestResult | null>(null);
  const qc = useQueryClient();
  const test = useMutation({
    mutationFn: () => api<MailTestResult>('/mail/test', { method: 'POST' }),
    onSuccess: async (r) => {
      setResult(r);
      await qc.invalidateQueries({ queryKey: ['mail'] });
    },
  });
  const remove = useMutation({ mutationFn: () => api<MailStatus>('/mail/connection', { method: 'DELETE' }), onSuccess: onRemoved });
  const readingOk = a.state === 'CONNECTED' && !a.lastError;
  const sendingOk = !s.smtpError;
  const overall = readingOk && sendingOk ? 'ok' : readingOk ? 'partial' : 'problem';
  return (
    <Card data-testid="mail-connection">
      <CardContent className="space-y-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className={cn('grid size-12 place-items-center rounded-full', overall === 'ok' ? 'bg-success/15 text-success' : overall === 'partial' ? 'bg-warning/15 text-warning' : 'bg-critical/15 text-critical')}>
              {overall === 'ok' ? <CheckCircle2 className="size-6" /> : <TriangleAlert className="size-6" />}
            </div>
            <div>
              <p className="text-lg font-semibold">{a.email}</p>
              <p className="text-sm text-muted-foreground">
                {t.maybe(MAIL_PRESETS[s.preset].name)} · {s.auth === 'microsoft' ? t('Signed in with Microsoft') : t('App password')}
              </p>
            </div>
          </div>
          <Badge tone={overall === 'ok' ? 'success' : overall === 'partial' ? 'warning' : 'critical'} data-testid="mail-state">
            {overall === 'ok' ? t('Connected') : overall === 'partial' ? t('Connected, sending blocked') : t('Needs attention')}
          </Badge>
        </div>

        <dl className="grid gap-3 sm:grid-cols-2">
          <StatusLine
            icon={<Inbox className="size-4" />}
            title={t('Receiving (IMAP)')}
            server={`${s.imap.host}:${s.imap.port} · ${t(SECURITY_LABEL[s.imap.security])}`}
            ok={readingOk}
            detail={readingOk ? ((a.lastSyncAt ?? s.imapOkAt) ? t('Last checked {time}', { time: relativeTime((a.lastSyncAt ?? s.imapOkAt)!) }) : t('Waiting for the first check')) : (a.lastError ?? t('Not working'))}
          />
          <StatusLine
            icon={<Send className="size-4" />}
            title={t('Sending (SMTP)')}
            server={`${s.smtp.host}:${s.smtp.port} · ${t(SECURITY_LABEL[s.smtp.security])}`}
            ok={sendingOk}
            detail={sendingOk ? (s.smtpOkAt ? t('Last worked {time}', { time: relativeTime(s.smtpOkAt) }) : t('Not used yet')) : s.smtpError!}
          />
        </dl>
        <p className="text-xs text-muted-foreground">
          {t('Signed in as {user}. The password or Microsoft sign-in is stored encrypted and never shown again. Only you can read this mailbox in SampForce.', { user: s.username })}
        </p>

        {result && (
          <ul className="space-y-1 rounded-lg border p-3 text-sm" aria-label={t('Test result')}>
            {result.steps.map((st) => (
              <li key={st.step} className="flex items-start gap-2">
                {st.ok ? <CheckCircle2 className="mt-0.5 size-4 text-success" /> : <XCircle className="mt-0.5 size-4 text-critical" />}
                <span>
                  <strong>{st.step === 'imap' ? t('Receiving (IMAP)') : t('Sending (SMTP)')}:</strong> {st.message}
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/app/mail">
              <Inbox /> {t('Open Mail')}
            </Link>
          </Button>
          <Button variant="outline" onClick={() => test.mutate()} disabled={test.isPending}>
            {test.isPending ? <Loader2 className="animate-spin" /> : <PlugZap />} {t('Test connection')}
          </Button>
          <Button variant="outline" onClick={onChange}>
            <RefreshCw /> {s.auth === 'microsoft' ? t('Sign in again or change') : t('Change password or settings')}
          </Button>
          <Button variant="ghost" className="text-critical" onClick={() => remove.mutate()} disabled={remove.isPending}>
            <Unplug /> {t('Disconnect')}
          </Button>
        </div>
        {(test.error || remove.error) && <p role="alert" className="text-sm text-critical">{(test.error ?? remove.error)!.message}</p>}
      </CardContent>
    </Card>
  );
}

function StatusLine({ icon, title, server, ok, detail }: { icon: React.ReactNode; title: string; server: string; ok: boolean; detail: string }) {
  return (
    <div className={cn('rounded-lg border p-3', ok ? 'border-border' : 'border-critical/40 bg-critical/5')}>
      <dt className="flex items-center gap-2 text-sm font-medium">
        {icon} {title}
        <span className={cn('ml-auto size-2.5 rounded-full', ok ? 'bg-success' : 'bg-critical')} aria-hidden />
      </dt>
      <dd className="mt-1 space-y-0.5 text-xs text-muted-foreground">
        <p className="font-mono">{server}</p>
        <p className={ok ? '' : 'text-critical'}>{detail}</p>
      </dd>
    </div>
  );
}

function MicrosoftForm({ preset, status }: { preset: 'microsoft365' | 'outlook'; status: MailStatus }) {
  const t = useT();
  const [email, setEmail] = useState(status.account?.email ?? '');
  const [name, setName] = useState(status.account?.displayName ?? '');
  const start = useMutation({
    mutationFn: () => api<{ url: string }>('/mail/microsoft/start', { method: 'POST', json: { preset, email, displayName: name || undefined } }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" /> {t.maybe(MAIL_PRESETS[preset].help)}
        </p>
        {!status.microsoftAvailable && (
          <p role="alert" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
            {t('Microsoft sign-in is not set up for your organisation yet. Ask your Super Workspace admin to connect Microsoft 365 under API & Integrations.')}
          </p>
        )}
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate();
          }}
        >
          <Field id="ms-email" label={t('Your email address')}>
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </Field>
          <Field id="ms-name" label={t('Your name on emails (optional)')}>
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={start.isPending || !status.microsoftAvailable || !email}>
              {start.isPending ? <Loader2 className="animate-spin" /> : <KeyRound />} {t('Sign in with Microsoft')} <ArrowRight />
            </Button>
          </div>
        </form>
        {start.error && <p role="alert" className="text-sm text-critical">{start.error.message}</p>}
      </CardContent>
    </Card>
  );
}

function PasswordForm({ preset, status, onDone }: { preset: MailPresetKey; status: MailStatus; onDone: () => void }) {
  const t = useT();
  const p = MAIL_PRESETS[preset];
  const current = status.account?.settings.preset === preset && status.account.settings.auth === 'password' ? status.account : null;
  const [email, setEmail] = useState(current?.email ?? '');
  const [name, setName] = useState(current?.displayName ?? '');
  const [username, setUsername] = useState(current && current.settings.username !== current.email ? current.settings.username : '');
  const [password, setPassword] = useState('');
  const [imap, setImap] = useState(current?.settings.imap ?? p.imap);
  const [smtp, setSmtp] = useState(current?.settings.smtp ?? p.smtp);
  const [showServers, setShowServers] = useState(preset === 'other');
  const [steps, setSteps] = useState<{ path: string; message: string }[] | null>(null);
  const connect = useMutation({
    mutationFn: () =>
      api<MailStatus>('/mail/connect', {
        method: 'POST',
        json: { preset, email, displayName: name || undefined, username: username || undefined, password: password || (current ? null : ''), imap, smtp },
      }),
    onSuccess: () => {
      setSteps(null);
      onDone();
    },
    onError: (err: Error & { details?: { path: string; message: string }[] }) => setSteps(err.details ?? null),
  });
  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" /> {t.maybe(p.help)}
        </p>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            connect.mutate();
          }}
        >
          <Field id="mail-email" label={t('Your email address')}>
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </Field>
          <Field id="mail-name" label={t('Your name on emails (optional)')}>
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </Field>
          <Field id="mail-password" label={preset === 'other' ? t('Password') : t('App password')} hint={current ? t('Leave empty to keep the saved password.') : undefined}>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required={!current} />
          </Field>
          <Field id="mail-username" label={t('User name (if not your email address)')}>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
          </Field>

          <div className="sm:col-span-2">
            <button type="button" className="text-sm font-medium text-primary underline-offset-4 hover:underline" aria-expanded={showServers} onClick={() => setShowServers((v) => !v)}>
              {showServers ? t('Hide server settings') : t('Change server settings')}
            </button>
          </div>
          {showServers && (
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
              <ServerFields id="imap" title={t('Incoming mail (IMAP)')} value={imap} onChange={setImap} />
              <ServerFields id="smtp" title={t('Outgoing mail (SMTP)')} value={smtp} onChange={setSmtp} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <Button type="submit" disabled={connect.isPending}>
              {connect.isPending ? <Loader2 className="animate-spin" /> : <PlugZap />} {connect.isPending ? t('Checking your mailbox…') : t('Connect and test')}
            </Button>
            <span className="text-xs text-muted-foreground">{t('SampForce signs in to both servers before saving. Nothing is sent.')}</span>
          </div>
        </form>
        {connect.error && (
          <div role="alert" className="space-y-1 rounded-md border border-critical/40 bg-critical/5 p-3 text-sm">
            {steps?.length ? (
              steps.map((s) => (
                <p key={s.path} className="flex items-start gap-2">
                  {/refused|could not|did not|must|not offer|blocked|switched off|does not match/i.test(s.message) ? <XCircle className="mt-0.5 size-4 shrink-0 text-critical" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />}
                  <span>
                    <strong>{s.path === 'imap' ? t('Receiving (IMAP)') : t('Sending (SMTP)')}:</strong> {s.message}
                  </span>
                </p>
              ))
            ) : (
              <p className="text-critical">{connect.error.message}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ServerFields({ id, title, value, onChange }: { id: string; title: string; value: { host: string; port: number; security: MailSecurity }; onChange: (v: { host: string; port: number; security: MailSecurity }) => void }) {
  const t = useT();
  return (
    <fieldset className="space-y-3 rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">{title}</legend>
      <Field id={`${id}-host`} label={t('Server')}>
        <Input required value={value.host} placeholder="mail.example.com" onChange={(e) => onChange({ ...value, host: e.target.value.trim() })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${id}-port`} label={t('Port')}>
          <Input type="number" required min={1} max={65535} value={value.port} onChange={(e) => onChange({ ...value, port: Number(e.target.value) })} />
        </Field>
        <Field id={`${id}-security`} label={t('Encryption')}>
          <Select value={value.security} onChange={(e) => onChange({ ...value, security: e.target.value as MailSecurity })}>
            {(['tls', 'starttls', 'none'] as const).map((s) => (
              <option key={s} value={s}>
                {t(SECURITY_LABEL[s])}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </fieldset>
  );
}
