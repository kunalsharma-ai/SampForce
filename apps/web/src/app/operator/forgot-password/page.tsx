'use client';

import { Button, Card, CardContent, CardHeader, Input } from '@dealflow/ui';
import { type ConsolePasswordDone, type ConsoleSetupState, OPERATOR_PASSWORD_MIN } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ServerKeyHelp } from '@/components/console/server-key-help';
import { PasswordInput } from '@/components/forms/password-input';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';

type Mode = 'code' | 'email' | 'key';

/**
 * "Forgot your password?" for the Console (ADR 0074, ADR 0153), all in the browser: a password recovery code (given at
 * setup and on the account page), or an emailed link that works once for an hour. As a last resort, with neither, a
 * one-time server key from deploy/scripts/console-key.sh. The email answer is the same whether or not the account exists.
 */
export default function OperatorForgotPassword() {
  const state = useQuery({ queryKey: ['operator-setup-state'], queryFn: () => api<ConsoleSetupState>('/operator/setup'), retry: false });
  const [chosen, setChosen] = useState<Mode | null>(null);
  const emailReady = state.data?.emailReady ?? true;
  const mode: Mode = chosen ?? 'code';
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <h1 className="text-lg font-semibold">Reset your Console password</h1>
          <div role="group" aria-label="How to reset" className="mt-3 grid grid-cols-2 gap-1 rounded-md bg-muted p-1 text-sm">
            {(['code', 'email'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m || (m === 'code' && mode === 'key')}
                className={mode === m ? 'rounded bg-background px-3 py-1.5 font-medium shadow-sm' : 'rounded px-3 py-1.5 text-muted-foreground hover:text-foreground'}
                onClick={() => setChosen(m)}
              >
                {m === 'email' ? 'Email me a link' : 'Recovery code'}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {mode === 'email' ? <EmailReset emailReady={emailReady} onUseCode={() => setChosen('code')} /> : mode === 'code' ? <RecoveryCodeReset /> : <ServerKeyReset />}
          {mode !== 'key' && (
            <p className="mt-4 text-xs text-muted-foreground">
              No recovery code and no email? Another Super Admin can send you a reset link from the Operators page. Last resort, for whoever runs the server:{' '}
              <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setChosen('key')}>
                use a server key
              </button>
              .
            </p>
          )}
          <Link href="/operator/login" className="mt-4 inline-block text-sm text-primary underline-offset-2 hover:underline">
            Back to sign-in
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}

function EmailReset({ emailReady, onUseCode }: { emailReady: boolean; onUseCode: () => void }) {
  const [email, setEmail] = useState('');
  const send = useMutation({ mutationFn: () => api('/operator/password/forgot', { method: 'POST', json: { email } }) });
  if (send.isSuccess) {
    return (
      <div className="space-y-3 text-sm" role="status">
        <p>If {email} has a Console account, a reset link is on its way. It works once, for one hour.</p>
        <p className="text-muted-foreground">
          No email after a few minutes? A Super Admin can send you a new link from the Operators page, or{' '}
          <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={onUseCode}>
            use a recovery code
          </button>
          .
        </p>
      </div>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      {!emailReady && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm" role="note">
          Email is not set up on this server yet, so no link can be sent.{' '}
          <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={onUseCode}>
            Use a recovery code instead
          </button>
          .
        </p>
      )}
      <Field id="fp-email" label="Email">
        <Input id="fp-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </Field>
      <ErrorText error={send.error} />
      <Button type="submit" className="w-full" disabled={send.isPending}>
        Send reset link
      </Button>
    </form>
  );
}

function RecoveryCodeReset() {
  const router = useRouter();
  const qc = useQueryClient();
  const [login, setLogin] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const reset = useMutation({
    mutationFn: () => api<ConsolePasswordDone>('/operator/password/recovery-code', { method: 'POST', json: { login, code, password } }),
    onSuccess: async (r) => {
      if (!r.signedIn) return;
      await qc.invalidateQueries({ queryKey: ['operator'] });
      router.replace(r.mfaSetupRequired ? '/operator/account?setup=1' : '/operator');
    },
  });
  if (reset.data && !reset.data.signedIn) {
    return (
      <div className="space-y-3 text-sm" role="status">
        <p>Your new password is saved. Two-step verification is on for this account, so sign in with the new password and your authentication code.</p>
        <Link href="/operator/login" className="font-medium text-primary underline-offset-2 hover:underline">
          Sign in
        </Link>
      </div>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (password !== again) return setMismatch(true);
        setMismatch(false);
        reset.mutate();
      }}
    >
      <p className="text-sm text-muted-foreground">Use one of the recovery codes you saved when you set up your account (or made on your account page). Each code works once.</p>
      <Field id="rc-login" label="Username or email">
        <Input id="rc-login" autoComplete="username" spellCheck={false} autoCapitalize="none" value={login} onChange={(e) => setLogin(e.target.value)} required />
      </Field>
      <Field id="rc-code" label="Recovery code">
        <Input id="rc-code" autoComplete="one-time-code" spellCheck={false} autoCapitalize="none" placeholder="xxxxx-xxxxx" className="font-mono tracking-wider" value={code} onChange={(e) => setCode(e.target.value)} required />
      </Field>
      <Field id="rc-password" label="New password" hint={`At least ${OPERATOR_PASSWORD_MIN} characters, with letters and a number or symbol.`}>
        <PasswordInput id="rc-password" autoComplete="new-password" minLength={OPERATOR_PASSWORD_MIN} value={password} onChange={(e) => setPassword(e.target.value)} required />
      </Field>
      <Field id="rc-again" label="Type it again">
        <PasswordInput id="rc-again" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
      </Field>
      {mismatch && (
        <p role="alert" className="text-sm text-critical">
          The two passwords are different.
        </p>
      )}
      <ErrorText error={reset.error} />
      <Button type="submit" className="w-full" disabled={reset.isPending}>
        Save password and sign in
      </Button>
    </form>
  );
}

function ServerKeyReset() {
  const router = useRouter();
  const qc = useQueryClient();
  const [key, setKey] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const reset = useMutation({
    mutationFn: () => api<ConsolePasswordDone>('/operator/password/server-key', { method: 'POST', json: { key, email, password } }),
    onSuccess: async (r) => {
      if (!r.signedIn) return;
      await qc.invalidateQueries({ queryKey: ['operator'] });
      router.replace(r.mfaSetupRequired ? '/operator/account?setup=1' : '/operator');
    },
  });
  if (reset.data && !reset.data.signedIn) {
    return (
      <div className="space-y-3 text-sm" role="status">
        <p>Your new password is saved. Two-step verification is on for this account, so sign in with the new password and your authentication code.</p>
        <Link href="/operator/login" className="font-medium text-primary underline-offset-2 hover:underline">
          Sign in
        </Link>
      </div>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (password !== again) return setMismatch(true);
        setMismatch(false);
        reset.mutate();
      }}
    >
      <ServerKeyHelp />
      <Field id="sk-key" label="Server key">
        <Input id="sk-key" autoComplete="off" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX" className="font-mono tracking-wider" value={key} onChange={(e) => setKey(e.target.value)} required />
      </Field>
      <p className="text-sm text-muted-foreground">Last resort, for whoever runs the SampForce server.</p>
      <Field id="sk-email" label="Your Console email">
        <Input id="sk-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </Field>
      <Field id="sk-password" label="New password" hint={`At least ${OPERATOR_PASSWORD_MIN} characters, with letters and a number or symbol.`}>
        <PasswordInput id="sk-password" autoComplete="new-password" minLength={OPERATOR_PASSWORD_MIN} value={password} onChange={(e) => setPassword(e.target.value)} required />
      </Field>
      <Field id="sk-again" label="Type it again">
        <PasswordInput id="sk-again" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />
      </Field>
      {mismatch && (
        <p role="alert" className="text-sm text-critical">
          The two passwords are different.
        </p>
      )}
      <ErrorText error={reset.error} />
      <Button type="submit" className="w-full" disabled={reset.isPending}>
        Save password and sign in
      </Button>
    </form>
  );
}
