import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end suite. Runs the production builds of the API and web app (run `pnpm build`
 * first). E2E_DATABASE_URL must point at a MongoDB database that `pnpm db:setup` has prepared.
 */
const databaseUrl =
  process.env.E2E_DATABASE_URL ?? 'mongodb://localhost:27017/sampforce?replicaSet=rs0&directConnection=true';

export default defineConfig({
  testDir: './e2e',
  // CI runners are slower than a desk machine (the suite grew to ~1.6 h and random specs ran out of 30 s / 5 s there),
  // so CI gets twice the per-test budget and 10 s per expectation. Specs that set their own budget keep it.
  timeout: process.env.CI ? 60_000 : 30_000,
  expect: { timeout: process.env.CI ? 10_000 : 5_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    {
      // Local stand-in for the Claude Messages API, so AI screens run end to end without a real key.
      command: 'npx tsx test/fixtures/ai-fixture-server.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4100/health',
      reuseExistingServer: !process.env.CI,
      env: { AI_FIXTURE_PORT: '4100' },
    },
    {
      // Local stand-in for OpenAI-compatible chat completions (Groq, Gemini, OpenAI, Mistral, OpenRouter, Ollama).
      command: 'npx tsx test/fixtures/openai-fixture-server.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4110/health',
      reuseExistingServer: !process.env.CI,
      env: { OPENAI_FIXTURE_PORT: '4110' },
    },
    {
      // Local stand-in for company websites and mail-server lookups, for the email finder.
      command: 'npx tsx test/fixtures/finder-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4300/health',
      reuseExistingServer: !process.env.CI,
      env: { FINDER_FIXTURE_PORT: '4300' },
    },
    {
      // Local stand-in for company websites with made-up logos, for company logo look-ups (ADR 0070).
      command: 'npx tsx test/fixtures/logo-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4310/health',
      reuseExistingServer: !process.env.CI,
      env: { LOGO_FIXTURE_PORT: '4310' },
    },
    {
      // Local stand-in for the SampConnect calendar API (docs/integrations/sampconnect-calendar-api.md).
      command: 'npx tsx test/fixtures/sampconnect-calendar-server.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4995/health',
      reuseExistingServer: !process.env.CI,
      env: { SAMPCONNECT_FIXTURE_PORT: '4995' },
    },
    {
      // Local stand-in for DocuSign OAuth and the eSignature REST API.
      command: 'npx tsx test/fixtures/docusign-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4800/health',
      reuseExistingServer: !process.env.CI,
      env: { DOCUSIGN_FIXTURE_PORT: '4800' },
    },
    {
      // Local stand-in for a workspace's own Stripe or Razorpay account, with hosted pay pages.
      command: 'npx tsx test/fixtures/card-payments-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4900/health',
      reuseExistingServer: !process.env.CI,
      env: { CARD_PAYMENTS_FIXTURE_PORT: '4900' },
    },
    {
      // Local stand-in for Meta's WhatsApp Cloud API (Graph API).
      command: 'npx tsx test/fixtures/whatsapp-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4950/health',
      reuseExistingServer: !process.env.CI,
      env: { WHATSAPP_FIXTURE_PORT: '4950' },
    },
    {
      // Local stand-in for Twilio's REST API (SMS).
      command: 'npx tsx test/fixtures/twilio-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4960/health',
      reuseExistingServer: !process.env.CI,
      env: { TWILIO_FIXTURE_PORT: '4960' },
    },
    {
      // Local stand-in for SampBidx's inbound API (docs/integrations/sampbidx-api.md), under /api.
      command: 'npx tsx test/fixtures/sampbidx-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4970/health',
      reuseExistingServer: !process.env.CI,
      env: { SAMPBIDX_FIXTURE_PORT: '4970' },
    },
    {
      // Local stand-in for an email service: catches password-reset emails so tests can read the link.
      command: 'npx tsx test/fixtures/smtp-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4401/health',
      reuseExistingServer: !process.env.CI,
      env: { SMTP_FIXTURE_PORT: '4400' },
    },
    {
      // Local stand-in mail server for the Email Verifier's mailbox checks (ADR 0110).
      command: 'npx tsx test/fixtures/mx-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4411/health',
      reuseExistingServer: !process.env.CI,
      env: { MX_FIXTURE_PORT: '4410', MX_FIXTURE_MAILBOXES: 'jane.doe@acme.test,ravi.kumar@acme.test,tomas@acme.test' },
    },
    {
      // Local stand-in for the company website's Sampforce API, with a few weeks of made-up enquiries (ADR 0095).
      command: 'npx tsx test/fixtures/website-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4980/health',
      reuseExistingServer: !process.env.CI,
      env: { WEBSITE_FIXTURE_PORT: '4980' },
    },
    {
      // Local stand-in for Company Discovery's free sources: Wikidata, GLEIF, OpenStreetMap, SearXNG, Google (ADR 0119).
      command: 'npx tsx test/fixtures/discovery-fixture.ts',
      cwd: '../api',
      url: 'http://127.0.0.1:4990/health',
      reuseExistingServer: !process.env.CI,
      env: { DISCOVERY_FIXTURE_PORT: '4990' },
    },
    {
      command: 'node dist/main.js',
      cwd: '../api',
      url: 'http://localhost:4000/api/v1/health/ready',
      reuseExistingServer: !process.env.CI,
      env: {
        NODE_ENV: 'test',
        DATABASE_URL: databaseUrl,
        JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET ?? 'e2e-secret-that-is-at-least-32-characters',
        // The second origin is the mobile app's web export (apps/mobile), served below for mobile-app.spec.ts.
        WEB_ORIGINS: 'http://localhost:3000,http://localhost:8090',
        LOG_LEVEL: 'warn',
        AUTH_RATE_LIMIT_PER_MINUTE: '1000',
        // Every SampBidx spec saves keys from the same address; the real limit is 5 a minute.
        SAMPBIDX_KEYS_PER_MINUTE: '1000',
        // The worker runs inside the API for e2e so workflows, webhooks and notifications progress.
        RUN_WORKER_IN_PROCESS: 'true',
        WORKER_POLL_MS: '500',
        WORKER_IDLE_POLL_MS: '500',
        CONSOLE_NOTIFY_INTERVAL_MS: '2000',
        CONSOLE_OVERVIEW_CACHE_MS: '1000',
        ALLOW_PRIVATE_NETWORK_TARGETS: 'true',
        // Not a real key: requests go to the fixture above, never to Anthropic.
        ANTHROPIC_API_KEY: 'test-key-not-real',
        AI_API_BASE_URL: 'http://127.0.0.1:4100',
        // Other AI providers' endpoints go to the OpenAI-compatible stand-in; their keys are entered in the console.
        OPENAI_API_BASE_URL: 'http://127.0.0.1:4110',
        GEMINI_API_BASE_URL: 'http://127.0.0.1:4110',
        GROQ_API_BASE_URL: 'http://127.0.0.1:4110',
        OPENROUTER_API_BASE_URL: 'http://127.0.0.1:4110',
        MISTRAL_API_BASE_URL: 'http://127.0.0.1:4110',
        // The email finder reads made-up company sites from the stand-in above, never the internet.
        FINDER_FIXTURE_URL: 'http://127.0.0.1:4300',
        // Company logos are looked up on made-up company sites from the stand-in above, never the internet.
        LOGO_FIXTURE_URL: 'http://127.0.0.1:4310',
        // Enables the operator console; e2e creates its own operator account.
        OPERATOR_JWT_SECRET: 'e2e-operator-secret-at-least-32-characters',
        // Email goes to the stand-in above, never to a real mail server.
        SMTP_URL: 'smtp://127.0.0.1:4400',
        MAIL_FROM: 'SampForce <no-reply@dealflow.test>',
        PUBLIC_WEB_URL: 'http://localhost:3000',
        // Not real DocuSign credentials: DocuSign calls go to the stand-in above.
        DOCUSIGN_INTEGRATION_KEY: 'ds-integration-key',
        DOCUSIGN_SECRET_KEY: 'ds-secret-key',
        DOCUSIGN_CONNECT_HMAC_KEY: 'ds-connect-hmac-key',
        DOCUSIGN_AUTH_BASE_URL: 'http://127.0.0.1:4800',
        // Card payments use each workspace's own keys; these send its Stripe and Razorpay calls to the stand-in above.
        STRIPE_API_BASE_URL: 'http://127.0.0.1:4900',
        RAZORPAY_API_BASE_URL: 'http://127.0.0.1:4900',
        // WhatsApp uses each workspace's own Meta credentials; this sends its Graph API calls to the stand-in above.
        WHATSAPP_API_BASE_URL: 'http://127.0.0.1:4950',
        // SMS uses each workspace's own Twilio credentials; this sends its REST calls to the stand-in above.
        TWILIO_API_BASE_URL: 'http://127.0.0.1:4960',
        // Email Verifier (ADR 0110): made-up domains answered locally; their mail server is the stand-in above.
        EMAIL_VERIFIER_DNS_FIXTURE: JSON.stringify({ 'acme.test': ['127.0.0.1'], 'catchall.test': ['127.0.0.1'], 'nomail.test': [] }),
        EMAIL_VERIFIER_SMTP_PORT: '4410',
        // No automatic checks here: other specs' addresses would be marked invalid by the DNS fixture. The API tests
        // cover automatic checks.
        EMAIL_VERIFIER_AUTO: 'false',
        // Company Discovery (ADR 0119): every source answers from the stand-in above; web search is a made-up SearXNG.
        DISCOVERY_FIXTURE_URL: 'http://127.0.0.1:4990',
        SEARXNG_URL: 'https://search.discovery.test',
      },
    },
    {
      // The mobile app's web export (pnpm build in apps/mobile), for mobile-app.spec.ts.
      command: 'node scripts/serve-web.mjs',
      cwd: '../mobile',
      url: 'http://127.0.0.1:8090/health',
      reuseExistingServer: !process.env.CI,
      env: { MOBILE_WEB_PORT: '8090' },
    },
    {
      command: 'pnpm start',
      url: 'http://localhost:3000/login',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
