'use client';

import { CLIENT_PASSWORD_MIN, CLIENT_SESSION_HEADER_NOTE } from '@dealflow/types';
import { Button, Field, Input } from '@dealflow/ui';
import { CheckCircle2, Eye, EyeOff, KeyRound, LifeBuoy, Loader2, LogIn, Presentation, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { CopyButton } from '@/components/my-organization/parts';
import { openPasswordLink, usePortalMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';

/** A calm card on a soft gradient: the frame of the client's sign-in, password link and reset pages. */
export function PortalCard({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle?: string }) {
  const t = useT();
  return (
    <div className="relative flex min-h-[80vh] items-center justify-center px-4 py-10">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -start-24 -top-24 size-96 rounded-full bg-violet-500/15 blur-3xl" />
        <div className="absolute -bottom-24 -end-24 size-96 rounded-full bg-primary/15 blur-3xl" />
      </div>
      <div className="relative w-full max-w-md space-y-5 rounded-3xl border border-border bg-surface/95 p-7 shadow-xl backdrop-blur">
        <div className="space-y-2 text-center">
          <span className="mx-auto inline-flex size-12 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-700 dark:text-violet-300">
            <Presentation className="size-6" aria-hidden />
          </span>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('Client Workspace')}</p>
          <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
          {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

/** The client's sign-in, with forgot password, help, and what is recorded about their visit. */
export function ClientLogin() {
  const t = useT();
  const m = usePortalMutations();
  const [username, setUsername] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [show, setShow] = React.useState(false);
  const [mode, setMode] = React.useState<'login' | 'forgot' | 'help'>('login');
  const [error, setError] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState(false);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    await m.login.mutateAsync({ username: username.trim().toLowerCase(), password }).catch((err: Error) => setError(err.message));
  };
  const forgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    await m.forgot.mutateAsync(username.trim().toLowerCase()).then(
      () => setSent(true),
      (err: Error) => setError(err.message),
    );
  };

  return (
    <PortalCard title={mode === 'forgot' ? t('Forgot your password?') : mode === 'help' ? t('Need help?') : t('Welcome back')} subtitle={mode === 'login' ? t('Sign in with the username and password you were given.') : undefined}>
      {mode === 'login' && (
        <form onSubmit={login} className="space-y-4" noValidate>
          <Field id="cl-username" label={t('Username')}>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus required />
          </Field>
          <div className="space-y-2">
            <label htmlFor="cl-password" className="text-sm font-medium">
              {t('Password')}
            </label>
            <div className="relative">
              <Input id="cl-password" type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="pe-10" />
              <button type="button" onClick={() => setShow((v) => !v)} className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" aria-label={show ? t('Hide password') : t('Show password')}>
                {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className="rounded-lg bg-critical/10 p-2 text-sm text-critical">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={m.login.isPending || !username || !password}>
            {m.login.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LogIn className="size-4" aria-hidden />} {t('Sign in')}
          </Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-primary hover:underline" onClick={() => { setMode('forgot'); setError(null); }}>
              {t('Forgot password?')}
            </button>
            <button type="button" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={() => setMode('help')}>
              <LifeBuoy className="size-4" aria-hidden /> {t('Contact support')}
            </button>
          </div>
        </form>
      )}
      {mode === 'forgot' &&
        (sent ? (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
            <p className="text-sm">{t('If the username is right, we have emailed a link to choose a new password. If there is no email on your account, the team that invited you has been told and will get in touch.')}</p>
            <Button variant="outline" onClick={() => { setMode('login'); setSent(false); }}>
              {t('Back to sign-in')}
            </Button>
          </div>
        ) : (
          <form onSubmit={forgot} className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('Enter your username. We email you a link to choose a new password.')}</p>
            <Field id="cl-forgot" label={t('Username')}>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required autoFocus />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-critical">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={!username.trim() || m.forgot.isPending}>
              <KeyRound className="size-4" aria-hidden /> {t('Send me a reset link')}
            </Button>
            <button type="button" className="w-full text-sm text-muted-foreground hover:text-foreground" onClick={() => setMode('login')}>
              {t('Back to sign-in')}
            </button>
          </form>
        ))}
      {mode === 'help' && (
        <div className="space-y-3 text-sm">
          <p>{t('Your sign-in was made by the company that invited you, so they can help fastest:')}</p>
          <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
            <li>{t('Forgot your password? Use “Forgot password?” with your username. Without an email on your account, your contact there is told at once.')}</li>
            <li>{t('Locked out after wrong passwords? Wait 15 minutes and try again.')}</li>
            <li>{t('Access disabled or expired? Ask your contact to turn it back on.')}</li>
          </ul>
          <p className="text-muted-foreground">{t('Once signed in, you can write to the team in the chat at any time.')}</p>
          <Button variant="outline" className="w-full" onClick={() => setMode('login')}>
            {t('Back to sign-in')}
          </Button>
        </div>
      )}
      <MonitoringNote />
    </PortalCard>
  );
}

export function MonitoringNote() {
  const t = useT();
  return (
    <p className="flex gap-2 rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">
      <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{t.maybe(CLIENT_SESSION_HEADER_NOTE)}</span>
    </p>
  );
}

/** Opens a one-time password link: the password shows once, to whoever opens it first. */
export function PasswordLinkPage({ token }: { token: string }) {
  const t = useT();
  const [state, setState] = React.useState<{ username: string; password: string; organization: string; loginUrl: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  return (
    <PortalCard title={t('Your sign-in details')} subtitle={state ? t('From {name}', { name: state.organization }) : t('This link shows your password once. Have somewhere safe ready to keep it.')}>
      {state ? (
        <div className="space-y-3">
          {[
            [t('Username'), state.username],
            [t('Password'), state.password],
          ].map(([label, value]) => (
            <div key={label} className="flex items-center gap-2 rounded-xl border border-border bg-background/60 p-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="truncate font-mono text-sm">{value}</p>
              </div>
              <CopyButton value={value!} label={t('Copy {what}', { what: label! })} />
            </div>
          ))}
          <p className="text-xs text-muted-foreground">{t('The link no longer works. You can change the password after you sign in.')}</p>
          <Button asChild className="w-full">
            <Link href="/client-workspace">
              <LogIn className="size-4" aria-hidden /> {t('Go to sign-in')}
            </Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {error && (
            <p role="alert" className="rounded-lg bg-critical/10 p-2 text-sm text-critical">
              {error}
            </p>
          )}
          <Button
            className="w-full"
            disabled={busy || !token}
            onClick={async () => {
              setBusy(true);
              setError(null);
              await openPasswordLink(token).then(setState, (e: Error) => setError(e.message));
              setBusy(false);
            }}
          >
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Eye className="size-4" aria-hidden />} {t('Show my password')}
          </Button>
          <Button variant="ghost" asChild className="w-full">
            <Link href="/client-workspace">{t('Go to sign-in')}</Link>
          </Button>
        </div>
      )}
    </PortalCard>
  );
}

/** Choose a new password from the emailed reset link. */
export function ResetPasswordPage({ token }: { token: string }) {
  const t = useT();
  const m = usePortalMutations();
  const [password, setPassword] = React.useState('');
  const [again, setAgain] = React.useState('');
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const mismatch = again.length > 0 && again !== password;
  return (
    <PortalCard title={t('Choose a new password')}>
      {done ? (
        <div className="space-y-3 text-center">
          <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
          <p className="text-sm">{t('Your password is changed. Sign in with the new one.')}</p>
          <Button asChild className="w-full">
            <Link href="/client-workspace">{t('Go to sign-in')}</Link>
          </Button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            void m.reset.mutateAsync({ token, password }).then(
              () => setDone(true),
              (err: Error) => setError(err.message),
            );
          }}
        >
          <Field id="cr-pw" label={t('New password')} hint={t('At least {count} characters.', { count: CLIENT_PASSWORD_MIN })}>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          </Field>
          <Field id="cr-again" label={t('Type it again')} error={mismatch ? t('The two passwords are not the same.') : undefined}>
            <Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={!token || password.length < CLIENT_PASSWORD_MIN || password !== again || m.reset.isPending}>
            {t('Save the new password')}
          </Button>
        </form>
      )}
    </PortalCard>
  );
}
