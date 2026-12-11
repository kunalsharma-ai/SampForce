'use client';

import { Button, Input } from '@dealflow/ui';
import { type ConsolePasswordDone, OPERATOR_PASSWORD_MIN } from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { RecoveryCodesList } from '@/components/console/recovery-codes';
import { ServerKeyHelp } from '@/components/console/server-key-help';
import { PasswordInput } from '@/components/forms/password-input';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';

/**
 * First-time setup on the Console sign-in page (ADR 0153): shown while the Console has no Super Admin. In the first
 * hours after install it needs nothing more than name, email and password, like a WordPress install; after that a
 * server key from deploy/scripts/console-key.sh. The new Super Admin is then signed in.
 */
export function ConsoleSetupForm({ keyRequired, openUntil, onDone, onSignIn }: { keyRequired: boolean; openUntil: string | null; onDone: (r: ConsolePasswordDone) => void; onSignIn: () => void }) {
  const [key, setKey] = useState('');
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const setup = useMutation({
    mutationFn: () => api<ConsolePasswordDone>('/operator/setup', { method: 'POST', json: { ...(keyRequired || key ? { key } : {}), username, name, email, password } }),
    // The recovery codes are shown first; the Console opens once they are saved.
    onSuccess: (r) => (r.recoveryCodes?.length ? undefined : onDone(r)),
  });
  if (setup.data?.recoveryCodes?.length) {
    const done = setup.data;
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Save your recovery codes</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your Super Admin <b>{username.trim().toLowerCase()}</b> is ready. If you ever forget your password, one of these codes resets it on the
          sign-in page, with no email or server needed. Each works once. They are shown only now, so copy or download them.
        </p>
        <div className="mt-6 space-y-5">
          <RecoveryCodesList codes={done.recoveryCodes!} who={`${username.trim().toLowerCase()} (${email.trim().toLowerCase()})`} />
          <Button type="button" className="h-11 w-full" onClick={() => onDone(done)}>
            I have saved them, open the Console
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Set up the Console</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {keyRequired
          ? 'The Console has no Super Admin yet. Create yours here: it takes a key from your server, so only the people who run SampForce can do this.'
          : 'Welcome! The Console has no Super Admin yet. Create yours now: choose a username and password. The first account made here gets full control.'}
      </p>
      {!keyRequired && openUntil && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="open-setup-until">
          Open until {new Date(openUntil).toLocaleString()}. After that, setting up needs a key from your server.
        </p>
      )}
      <form
        className="mt-6 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (password !== again) return setMismatch(true);
          setMismatch(false);
          setup.mutate();
        }}
      >
        {keyRequired && (
          <>
            <ServerKeyHelp />
            <Field id="setup-key" label="Server key">
              <Input id="setup-key" autoComplete="off" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX" className="h-11 font-mono tracking-wider" value={key} onChange={(e) => setKey(e.target.value)} required />
            </Field>
          </>
        )}
        <Field id="setup-username" label="Username" hint="You sign in with this or your email. Letters, digits, dots, dashes.">
          <Input id="setup-username" autoComplete="username" spellCheck={false} autoCapitalize="none" className="h-11" value={username} onChange={(e) => setUsername(e.target.value)} required minLength={3} maxLength={32} />
        </Field>
        <Field id="setup-name" label="Your name">
          <Input id="setup-name" autoComplete="name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field id="setup-email" label="Your email" hint="For reset emails, once email is set up.">
          <Input id="setup-email" type="email" autoComplete="email" className="h-11" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        <Field id="setup-password" label="Choose a password" hint={`At least ${OPERATOR_PASSWORD_MIN} characters, with letters and a number or symbol.`}>
          <PasswordInput id="setup-password" autoComplete="new-password" minLength={OPERATOR_PASSWORD_MIN} className="h-11" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <Field id="setup-again" label="Type it again">
          <PasswordInput id="setup-again" autoComplete="new-password" className="h-11" value={again} onChange={(e) => setAgain(e.target.value)} required />
        </Field>
        {mismatch && (
          <p role="alert" className="text-sm text-critical">
            The two passwords are different.
          </p>
        )}
        <ErrorText error={setup.error} />
        <Button type="submit" className="h-11 w-full" disabled={setup.isPending}>
          Create Super Admin and sign in
        </Button>
        <button type="button" className="w-full text-center text-sm text-primary underline-offset-2 hover:underline" onClick={onSignIn}>
          I already have a Console account
        </button>
      </form>
    </>
  );
}
