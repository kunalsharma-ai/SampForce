'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@dealflow/ui';
import type { OperatorRecoveryCodesState } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { PasswordInput } from '@/components/forms/password-input';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';

/**
 * Password recovery codes (ADR 0153), shown once: each resets a forgotten Console password from "Forgot your
 * password?" in the browser. Copy and Download keep them somewhere safe.
 */
export function RecoveryCodesList({ codes, who }: { codes: string[]; who: string }) {
  const [copied, setCopied] = useState(false);
  const text = `SampForce Console password recovery codes for ${who}\nEach code works once, on "Forgot your password?" > "Recovery code".\n\n${codes.join('\n')}\n`;
  return (
    <div className="space-y-3" data-testid="recovery-codes">
      <ol className="grid grid-cols-2 gap-2 rounded-md border bg-muted/40 p-3 font-mono text-sm">
        {codes.map((c) => (
          <li key={c} className="rounded bg-background px-2 py-1 text-center tracking-wider">
            {c}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false))}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? 'Copied' : 'Copy codes'}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
            a.download = 'sampforce-console-recovery-codes.txt';
            a.click();
            URL.revokeObjectURL(a.href);
          }}
        >
          <Download aria-hidden /> Download
        </Button>
      </div>
    </div>
  );
}

/** Account page card: how many password recovery codes are left, and new ones after the current password. */
export function RecoveryCodesCard({ who }: { who: string }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const state = useQuery({ queryKey: ['operator', 'me', 'password-recovery-codes'], queryFn: () => api<OperatorRecoveryCodesState>('/operator/me/password-recovery-codes') });
  const make = useMutation({
    mutationFn: () => api<OperatorRecoveryCodesState>('/operator/me/password-recovery-codes', { method: 'POST', json: { password } }),
    onSuccess: () => {
      setPassword('');
      void qc.invalidateQueries({ queryKey: ['operator', 'me', 'password-recovery-codes'] });
    },
  });
  const remaining = state.data?.remaining;
  return (
    <Card data-testid="recovery-codes-card">
      <CardHeader>
        <CardTitle>Password recovery codes</CardTitle>
        <CardDescription>
          Forgot your password? A recovery code resets it on the sign-in page, with no email or server needed. Each code works once.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {make.data?.recoveryCodes ? (
          <>
            <p className="text-sm font-medium" role="status">
              Your new codes. Save them now: they are not shown again, and your old codes no longer work.
            </p>
            <RecoveryCodesList codes={make.data.recoveryCodes} who={who} />
          </>
        ) : (
          <p className="text-sm" data-codes-left={remaining ?? ''}>
            {remaining === undefined ? '…' : remaining === 0 ? 'You have no recovery codes. Make some now.' : `You have ${remaining} unused recovery code${remaining === 1 ? '' : 's'}.`}
          </p>
        )}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            make.mutate();
          }}
        >
          <Field id="rc-password" label="Your current password" className="min-w-56 flex-1">
            <PasswordInput id="rc-password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button type="submit" disabled={make.isPending}>
            Make new codes
          </Button>
        </form>
        <ErrorText error={state.error ?? make.error} />
      </CardContent>
    </Card>
  );
}
