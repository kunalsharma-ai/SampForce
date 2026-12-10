'use client';

import { CLIENT_PASSWORD_MIN, CLIENT_SESSION_HEADER_NOTE } from '@dealflow/types';
import { Button, cn, Field, Input } from '@dealflow/ui';
import { CalendarDays, CheckCircle2, Eye, EyeOff, FileText, KeyRound, LifeBuoy, Loader2, Lock, LogIn, MessagesSquare, Presentation, ShieldCheck, Sparkles, User } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { LogoMark } from '@/components/logo';
import { CopyButton } from '@/components/my-organization/parts';
import { AnimatedMark } from '@/components/sign-in/sign-in-scene';
import { openPasswordLink, usePortalMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import './portal-login.css';

/** Deterministic "random" numbers, so the server and the browser draw the same sparks. */
function rnd(n: number) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return Math.round((x - Math.floor(x)) * 1000) / 1000;
}

const SPARKS = Array.from({ length: 26 }, (_, i) => ({
  left: `${(rnd(i + 1) * 100).toFixed(1)}%`,
  top: `${(rnd(i + 40) * 70).toFixed(1)}%`,
  size: 2 + Math.round(rnd(i + 80) * 3),
  d: `${(2.4 + rnd(i + 120) * 3).toFixed(1)}s`,
  delay: `${(rnd(i + 160) * 4).toFixed(1)}s`,
}));

/** The ember night sky behind every client page before sign-in: drifting glows, sparks and a glowing grid floor. */
function SceneBackdrop() {
  return (
    <div aria-hidden data-testid="cwl-backdrop">
      <div className="cwl-blob cwl-blob-a" />
      <div className="cwl-blob cwl-blob-b" />
      <div className="cwl-blob cwl-blob-c" />
      <div className="cwl-grid" />
      {SPARKS.map((s, i) => (
        <span key={i} className="cwl-star" style={{ left: s.left, top: s.top, width: s.size, height: s.size, ['--cwl-d' as string]: s.d, ['--cwl-delay' as string]: s.delay }} />
      ))}
    </div>
  );
}

/** The SampForce wordmark in white and the logo's red-to-amber, for the dark sign-in sky. */
function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark className="size-10 drop-shadow-[0_0_14px_rgba(224,36,36,0.55)]" />
      <span className="leading-none">
        <span className="block text-xl font-extrabold tracking-tight" translate="no">
          <span className="text-white">Samp</span>
          <span className="cwl-gradient-text cwl-shine">Force</span>
        </span>
        <span className="mt-1 block text-[10px] font-semibold uppercase tracking-[0.24em] text-white/75">by Sampledge</span>
      </span>
    </span>
  );
}

const FEATURES = [
  { icon: FileText, label: 'Documents & case studies' },
  { icon: CalendarDays, label: 'Book meetings' },
  { icon: MessagesSquare, label: 'Chat with the team' },
  { icon: Sparkles, label: 'Live updates' },
] as const;

/** The bolt at the centre of rings, with what a client can do here circling it. */
function OrbitStage() {
  const t = useT();
  return (
    <div className="cwl-stage mx-auto" aria-hidden data-testid="cwl-stage">
      <div className="cwl-ring" />
      <div className="cwl-ring cwl-ring-2" />
      <div className="cwl-ring cwl-ring-3" />
      <span className="cwl-pulse absolute inset-[30%] rounded-full border border-[#FFC857]/40" />
      <div className="absolute inset-[26%] grid place-items-center">
        <AnimatedMark className="size-full" />
      </div>
      <div className="cwl-orbit">
        {FEATURES.map((f, i) => (
          <span key={f.label} className={cn('cwl-planet cwl-pop', `cwl-planet-${i}`)} style={{ ['--cwl-delay' as string]: `${1.2 + i * 0.18}s` }}>
            <span className="cwl-planet-inner">
              <span className="cwl-planet-icon">
                <f.icon className="size-3.5" />
              </span>
              {t(f.label)}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The frame of every client page before sign-in (ADR 0150): the SampForce logo, an animated ember scene with what the
 * Client Workspace offers, and the card on a ring of light. On a phone the scene folds into a row of chips above the card.
 */
export function PortalCard({ children, title, subtitle, wide = true }: { children: React.ReactNode; title: string; subtitle?: string; wide?: boolean }) {
  const t = useT();
  return (
    <div className="cwl-root" data-testid="client-sign-in">
      <SceneBackdrop />
      <div className="relative mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-6 sm:px-6 lg:py-8">
        <header className="cwl-rise flex items-center justify-between gap-3">
          <Wordmark />
          <span className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/85 backdrop-blur sm:inline-flex">
            <Lock className="size-3.5" aria-hidden /> {t('Private and encrypted')}
          </span>
        </header>
        <main className={cn('grid flex-1 items-center gap-8 py-8 lg:gap-12', wide && 'lg:grid-cols-[1.1fr_minmax(0,28rem)]')}>
          {wide && (
            <section className="space-y-6 text-center lg:text-start" aria-labelledby="cwl-hero">
              <p className="cwl-rise inline-flex items-center gap-2 rounded-full border border-[#FFC857]/35 bg-[#FFC857]/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#FFD98A]" style={{ ['--cwl-delay' as string]: '0.15s' }}>
                <Presentation className="size-3.5" aria-hidden /> {t('Client Workspace')}
              </p>
              <p id="cwl-hero" className="cwl-rise text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl lg:text-5xl" style={{ ['--cwl-delay' as string]: '0.3s' }}>
                <span className="block">{t('Your private window')}</span>
                <span className="cwl-gradient-text block pb-1">{t('into our work together')}</span>
              </p>
              <p className="cwl-rise mx-auto max-w-md text-base text-white/80 lg:mx-0" style={{ ['--cwl-delay' as string]: '0.45s' }}>
                {t('Documents, case studies, meetings and a direct line to the team, prepared just for you.')}
              </p>
              <div className="hidden pt-8 lg:block">
                <OrbitStage />
              </div>
              <ul className="flex flex-wrap justify-center gap-2 lg:hidden" aria-label={t('What you can do here')}>
                {FEATURES.map((f, i) => (
                  <li key={f.label} className="cwl-pop inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/90" style={{ ['--cwl-delay' as string]: `${0.5 + i * 0.1}s` }}>
                    <f.icon className="size-3.5 text-[#FFC857]" aria-hidden /> {t(f.label)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className={cn('cwl-rise w-full', !wide && 'mx-auto max-w-md')} style={{ ['--cwl-delay' as string]: '0.25s' }}>
            <div className="cwl-card-ring">
              <div className="cwl-card space-y-5 bg-surface/95 p-6 text-foreground shadow-xl backdrop-blur-xl sm:p-7">
                <div className="space-y-2 text-center">
                  <span className="relative mx-auto inline-flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#E02424] via-[#F05A28] to-[#FFC857] text-white shadow-lg shadow-red-500/30">
                    <ShieldCheck className="size-7" aria-hidden />
                  </span>
                  <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
                  {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
                </div>
                {children}
              </div>
            </div>
          </div>
        </main>
        <footer className="cwl-rise flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-white/70" style={{ ['--cwl-delay' as string]: '0.8s' }}>
          <span>{t('Powered by SampForce')}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3" aria-hidden /> {t('Your sign-in was made for you by the team that invited you')}
          </span>
        </footer>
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
          <div className="space-y-2">
            <label htmlFor="cl-username" className="text-sm font-medium">
              {t('Username')}
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id="cl-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus required className="h-11 rounded-xl ps-9 focus-visible:ring-orange-500" />
            </div>
          </div>
          <div className="space-y-2">
            <label htmlFor="cl-password" className="text-sm font-medium">
              {t('Password')}
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id="cl-password" type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="h-11 rounded-xl pe-10 ps-9 focus-visible:ring-orange-500" />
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
          <Button type="submit" className="h-11 w-full rounded-xl border-0 bg-gradient-to-r from-[#C81E1E] via-[#C2410C] to-[#B45309] text-base font-semibold text-white shadow-lg shadow-red-600/30 transition hover:brightness-110" disabled={m.login.isPending || !username || !password}>
            {m.login.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LogIn className="size-4" aria-hidden />} {t('Sign in')}
          </Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="font-medium text-orange-700 hover:underline dark:text-orange-300" onClick={() => { setMode('forgot'); setError(null); }}>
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
