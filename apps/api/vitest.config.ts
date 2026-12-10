import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'evals/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    // Integration tests share one database; run files sequentially.
    fileParallelism: false,
    testTimeout: 20_000,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'mongodb://localhost:27017/sampforce_test?replicaSet=rs0&directConnection=true',
      JWT_ACCESS_SECRET: 'test-secret-that-is-at-least-32-characters-long',
      WEB_ORIGINS: 'http://localhost:3000',
      AUTH_RATE_LIMIT_PER_MINUTE: '1000',
      // Webhook and adapter tests talk to local fixture servers.
      ALLOW_PRIVATE_NETWORK_TARGETS: 'true',
      WEBHOOK_DISABLE_AFTER_FAILURES: '3',
      // Team chat: relay between API servers and re-check open sockets quickly.
      CHAT_RELAY_MS: '200',
      CHAT_SOCKET_RECHECK_MS: '500',
      // Email Verifier (ADR 0110): no automatic checks of every test's addresses (they would ask real DNS); the
      // verifier's own tests turn them on against a local mail server.
      EMAIL_VERIFIER_AUTO: 'false',
      // Tests decide when queued checks run (ADR 0125).
      EMAIL_VERIFIER_INSTANT: 'false',
      // Company Discovery (ADR 0119): no background searches of real sources; its own tests call the refill directly.
      DISCOVERY_AUTO_REFILL: 'false',
      // The Console's cross-client sweeps (notifications, client health, Overview snapshot) read every workspace the
      // suite has made so far; their tests call them directly, so a test file's worker never runs them on its own.
      CONSOLE_NOTIFY_INTERVAL_MS: '3600000',
    },
    hookTimeout: 30_000,
  },
});
