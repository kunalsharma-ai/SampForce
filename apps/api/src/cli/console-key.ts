/**
 * Prints a one-time Console server key (ADR 0154). On the Console sign-in page the key creates the first Super Admin
 * (while there is none) or, under "Forgot password", sets a new password without email. It works once, for 30 minutes;
 * making a new key cancels the previous unused one.
 *
 *   node dist/cli/console-key.js            (on a server: deploy/scripts/console-key.sh)
 *
 * From a source checkout: pnpm --filter @dealflow/api console:key
 */
import { PrismaClient } from '@dealflow/database';
import { consoleSetupOpen, issueServerKey, SERVER_KEY_MINUTES } from '../operator/console-server-keys';

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const { key, expiresAt } = await issueServerKey(prisma, 'cli');
    const open = await consoleSetupOpen(prisma);
    const until = expiresAt.toISOString().slice(11, 16);
    // Written to stdout so the key can be copied (and read by scripts); every line is guidance around it.
    const say = (line = '') => process.stdout.write(`${line}\n`);
    say();
    say(`  Console server key:  ${key}`);
    say();
    say(`  It works once, for ${SERVER_KEY_MINUTES} minutes (until ${until} UTC). Do not share it.`);
    say(
      open
        ? '  The Console has no Super Admin yet: open /operator/login, choose "Set up the Console" and enter this key.'
        : '  To reset a password: open /operator/login, choose "Forgot your password?", then "Use a server key".',
    );
    say();
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
