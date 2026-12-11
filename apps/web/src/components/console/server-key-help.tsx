'use client';

import { Check, Copy, Terminal } from 'lucide-react';
import { useState } from 'react';

export const SERVER_KEY_COMMAND = 'deploy/scripts/console-key.sh';

/**
 * How to get a Console server key (ADR 0154): one command on the server, from the SampForce folder. The key proves
 * the person runs the server, which is why no email is needed.
 */
export function ServerKeyHelp() {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-md border bg-muted/40 p-3 text-sm" data-testid="server-key-help">
      <p className="flex items-center gap-2 font-medium">
        <Terminal className="size-4" aria-hidden />
        Get a server key
      </p>
      <p className="mt-1 text-muted-foreground">On your SampForce server, in the SampForce folder, run:</p>
      <div className="mt-2 flex items-center gap-2">
        <code className="flex-1 overflow-x-auto rounded bg-background px-2 py-1.5 font-mono text-xs">{SERVER_KEY_COMMAND}</code>
        <button
          type="button"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded border bg-background hover:bg-muted"
          aria-label={copied ? 'Copied' : 'Copy the command'}
          onClick={() => void navigator.clipboard?.writeText(SERVER_KEY_COMMAND).then(() => setCopied(true), () => setCopied(false))}
        >
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">It prints a 16-character key that works once, for 30 minutes.</p>
    </div>
  );
}
