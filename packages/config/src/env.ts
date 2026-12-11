import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

export const apiEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  /** Connection used at runtime: a MongoDB user that can read and write documents in the SampForce database, nothing more (docs/DEPLOYMENT.md). */
  // A MongoDB connection string (mongodb:// or mongodb+srv://). Not z.url(): a replica-set string lists several hosts.
  DATABASE_URL: z.string().regex(/^mongodb(\+srv)?:\/\/\S+$/, 'must be a mongodb:// or mongodb+srv:// connection string'),
  REDIS_URL: z.string().url().optional(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: bool.default('false'),
  /** Comma-separated origins allowed to call the API with credentials. */
  WEB_ORIGINS: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  /** Escape hatch for running the production image over plain http on localhost only. */
  ALLOW_INSECURE_COOKIES: bool.default('false'),
  /** 32-byte key (base64 or hex) for encrypting webhook secrets and mailbox tokens. Required in production. */
  ENCRYPTION_KEY: z.string().min(32).optional(),
  /** The key being rotated out; values sealed with it still open until they are re-sealed. */
  ENCRYPTION_KEY_PREVIOUS: z.string().min(32).optional(),
  /**
   * The email service SampForce sends its own emails through (password resets), as an SMTP URL such as
   * smtps://user:password@smtp.example.com:465 or smtp://user:password@smtp.example.com:587 (STARTTLS).
   * Unset = SampForce sends no system email, and password reset says to ask an administrator.
   */
  SMTP_URL: z.string().regex(/^smtps?:\/\//, 'SMTP_URL must start with smtp:// or smtps://').optional().or(z.literal('').transform(() => undefined)),
  /**
   * The same email service as separate settings, the way Nodemailer takes them (ADR 0068 follow-up): host, port,
   * SSL/TLS from the start (465) or STARTTLS (587), user name and password. Used instead of SMTP_URL when SMTP_HOST is set.
   */
  SMTP_HOST: z.string().trim().min(1).max(255).optional().or(z.literal('').transform(() => undefined)),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional().or(z.literal('').transform(() => undefined)),
  /** true: SSL/TLS from the start (port 465). false: STARTTLS when the server offers it (587, 2525). Unset: true only on port 465. */
  SMTP_SECURE: bool.optional().or(z.literal('').transform(() => undefined)),
  SMTP_USER: z.string().trim().max(320).optional().or(z.literal('').transform(() => undefined)),
  SMTP_PASSWORD: z.string().max(1024).optional().or(z.literal('').transform(() => undefined)),
  /** Sender of system emails, for example "SampForce <no-reply@example.com>". Required with SMTP_URL. */
  MAIL_FROM: z.string().min(3).max(200).optional().or(z.literal('').transform(() => undefined)),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(240).default(30),
  /** Public URL of the web app, used for OAuth redirect URIs and links in notifications. */
  PUBLIC_WEB_URL: z.string().url().default('http://localhost:3000'),
  /** Runs the background worker inside the API process (development and e2e only). */
  RUN_WORKER_IN_PROCESS: bool.default('false'),
  WORKER_POLL_MS: z.coerce.number().int().min(100).default(2000),
  /**
   * When a pass finds nothing to do, the worker waits longer before the next one (doubling up to this), and goes back
   * to WORKER_POLL_MS as soon as a pass does work. An idle server then makes about a fifth of the database queries.
   * Set it equal to WORKER_POLL_MS to poll at one pace.
   */
  WORKER_IDLE_POLL_MS: z.coerce.number().int().min(100).default(10_000),
  /** How often the worker turns platform events into Console notifications (ADR 0074, C3b). */
  CONSOLE_NOTIFY_INTERVAL_MS: z.coerce.number().int().min(500).default(60_000),
  /**
   * Console first-time setup (ADR 0153): while there is no Super Admin, the sign-in page creates the first one in the
   * browser, like a WordPress install. 0 (default) = no time limit. A number of hours limits it: after that many hours
   * from the first start without a Super Admin, setup also asks for a server key (scripts/console-key.sh).
   */
  CONSOLE_OPEN_SETUP_HOURS: z.coerce.number().min(0).max(720).default(0),
  /** How long the Console Overview keeps its figures (ADR 0074, C5b). Browser tests shorten it. */
  CONSOLE_OVERVIEW_CACHE_MS: z.coerce.number().int().min(0).default(60_000),
  /** Port for Prometheus metrics and the worker's health check, on a listener separate from the public API. Unset = off. */
  METRICS_PORT: z.coerce.number().int().positive().optional(),
  /** Lets webhooks and adapters reach private network addresses. Test fixtures only; refused in production. */
  ALLOW_PRIVATE_NETWORK_TARGETS: bool.default('false'),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  /** Consecutive failed deliveries after which a webhook is switched off. */
  WEBHOOK_DISABLE_AFTER_FAILURES: z.coerce.number().int().min(1).default(15),
  /** Emails one user may send per day from a connected mailbox. */
  EMAIL_DAILY_SEND_LIMIT: z.coerce.number().int().min(1).max(2000).default(200),
  /**
   * Public address that serves sequence open/click tracking and unsubscribe links (the web app proxies
   * /api to the API). Defaults to PUBLIC_WEB_URL; use a dedicated subdomain in production.
   */
  TRACKING_BASE_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /** Signs tracking and unsubscribe links. Defaults to a key derived from JWT_ACCESS_SECRET. */
  TRACKING_SECRET: z.string().min(32).optional().or(z.literal('').transform(() => undefined)),
  /** Website lookups one person may run per day in the email finder. */
  FINDER_DAILY_LIMIT: z.coerce.number().int().min(1).max(5000).default(50),
  /**
   * Test fixtures only (refused in production): every page and mail-server lookup the finder makes goes to
   * this server instead of the internet, as GET /site/<host>/<path> and GET /mx/<domain>.
   */
  FINDER_FIXTURE_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /**
   * Email Verifier (ADR 0110). True (default): ask each domain's mail server whether a mailbox exists (SMTP RCPT on
   * port 25, nothing is sent). False: only spelling, domain and mail-server (DNS) checks; mailboxes stay Unknown.
   */
  EMAIL_VERIFIER_SMTP: bool.default('true'),
  /**
   * True (default): every address that enters the CRM (typed, edited, imported, found by auto-fill or Find people,
   * built from a pattern, from the API) is queued for checking by itself. False: only the Verify buttons check.
   */
  EMAIL_VERIFIER_AUTO: bool.default('true'),
  /**
   * True (default): queued addresses are checked straight away by the API that queued them, so a new or edited
   * address has its answer within seconds (ADR 0125). The worker still checks whatever is left.
   */
  EMAIL_VERIFIER_INSTANT: bool.default('true'),
  /** Name the verifier gives mail servers (EHLO). Unset: the host of PUBLIC_WEB_URL. */
  EMAIL_VERIFIER_HELO: z.string().regex(/^[a-z0-9.-]+$/i, 'Use a host name like mail.example.com').optional().or(z.literal('').transform(() => undefined)),
  /** Sender address the verifier gives mail servers (MAIL FROM). Unset: verify@ the EHLO name. */
  EMAIL_VERIFIER_MAIL_FROM: z.string().email().optional().or(z.literal('').transform(() => undefined)),
  /** Mail server port the verifier connects to. Mail servers listen on 25; tests use a local one. */
  EMAIL_VERIFIER_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(25),
  /**
   * Mail servers used to test whether this server can reach port 25 at all (comma list). Unset: the mail servers of
   * gmail.com, outlook.com and yahoo.com. When none answers, mailbox checks say so at once (ADR 0125).
   */
  EMAIL_VERIFIER_PORT_TEST_HOSTS: z.string().optional().or(z.literal('').transform(() => undefined)),
  /** Tests only (refused in production): JSON {"domain": ["mx host", ...]} answering the verifier's DNS look-ups. */
  EMAIL_VERIFIER_DNS_FIXTURE: z.string().optional().or(z.literal('').transform(() => undefined)),
  /**
   * Company Discovery (ADR 0119): the server's own SearXNG search server (free, open source), such as
   * http://searxng:8080 in the self-host package. Every organisation uses it unless it sets its own public one. It may
   * be on the private network, because only the server's operator sets it.
   */
  SEARXNG_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /** Tests only: Company Discovery (ADR 0119) reads https://<host>/<path> from <fixture>/site/<host>/<path>. */
  DISCOVERY_FIXTURE_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /** Company Discovery's background refill of profiles whose backlog runs low. False for a server that never searches on its own. */
  DISCOVERY_AUTO_REFILL: bool.default('true'),
  /** Tests only: company logo look-ups (ADR 0070) read https://<host>/<path> from <fixture>/site/<host>/<path>. */
  LOGO_FIXTURE_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /** Tests only: learning video look-ups (ADR 0097) read https://<host>/<path> from <fixture>/site/<host>/<path>. */
  LEARNING_FIXTURE_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
  /**
   * Company auto-fill (ADR 0076) also reads Wikidata (www.wikidata.org). Unset or true: on. False for a server that
   * should only reach the companies' own websites (an office network without general internet).
   */
  COMPANY_AUTOFILL_WIKIDATA: bool.optional().or(z.literal('').transform(() => undefined)),
  /**
   * Company auto-fill opens pages built by JavaScript in a hidden Chromium (ADR 0079). Unset or true: on whenever a
   * Chromium is found. False: plain page reads only.
   */
  COMPANY_AUTOFILL_BROWSER: bool.optional().or(z.literal('').transform(() => undefined)),
  /** Where that Chromium is. Unset: /usr/bin/chromium (the Docker image), then other usual places. */
  COMPANY_AUTOFILL_BROWSER_PATH: z.string().optional().or(z.literal('').transform(() => undefined)),
  /** Optional data provider for the email finder (Hunter.io). Unset = SampForce's own finder only. */
  HUNTER_API_KEY: z.string().optional().or(z.literal('').transform(() => undefined)),
  HUNTER_API_BASE_URL: z.string().url().default('https://api.hunter.io/v2'),
  /** Prospect discovery (Apollo.io People API Search and People Enrichment). Unset = Mock Mode with sample people. */
  APOLLO_API_KEY: z.string().optional().or(z.literal('').transform(() => undefined)),
  APOLLO_API_BASE_URL: z.string().url().default('https://api.apollo.io/api/v1'),
  /** Default provider calls (searches, email reveals, verifications) one person may make per 24 hours. */
  PROSPECT_DAILY_LIMIT: z.coerce.number().int().min(0).max(5000).default(100),
  /** Optional speech-to-text for meeting recordings (Deepgram). Unset = paste a transcript or notes instead. */
  DEEPGRAM_API_KEY: z.string().optional().or(z.literal('').transform(() => undefined)),
  DEEPGRAM_API_BASE_URL: z.string().url().default('https://api.deepgram.com'),
  /** Largest recording accepted for transcription, in megabytes. The audio is never stored. */
  // Website Enquiry (ADR 0095): enquiries, downloads, chat leads, sign-ups and reviews from the company website's
  // "Sampforce API". The address, key, webhook secret and receiving workspace are entered in the operator console.
  WEBSITE_API_BASE_URL: z.string().url().regex(/^https?:\/\//, 'Use an http:// or https:// address').optional().or(z.literal('').transform(() => undefined)),
  WEBSITE_API_KEY: z.string().max(400).optional().or(z.literal('').transform(() => undefined)),
  WEBSITE_WEBHOOK_SECRET: z.string().min(16, 'Use at least 16 characters (for example openssl rand -hex 32)').max(400).optional().or(z.literal('').transform(() => undefined)),
  WEBSITE_ENQUIRY_WORKSPACE: z.string().trim().max(120).optional().or(z.literal('').transform(() => undefined)),
  /** How often the website API is pulled for new and changed leads, as a safety net for the webhook. */
  WEBSITE_ENQUIRY_SYNC_MS: z.coerce.number().int().min(1000).default(600_000),
  MEETING_UPLOAD_MAX_MB: z.coerce.number().int().min(1).max(500).default(100),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_TENANT: z.string().default('common'),
  /** Invite link to the operator's SampForce app in Zapier (integrations/zapier). Unset: Zapier is Pending Configuration. */
  ZAPIER_INVITE_URL: z.string().url().optional().transform((v) => v || undefined),
  /** Meta Graph API for WhatsApp Business (Cloud API). Each workspace brings its own number and token; no operator secret. */
  WHATSAPP_API_BASE_URL: z.string().url().default('https://graph.facebook.com/v21.0'),
  /** Expo's push service, which delivers the phone app's notifications to Apple and Google (ADR 0072, M8). */
  EXPO_PUSH_URL: z.string().url().default('https://exp.host/--/api/v2/push/send'),
  /** Only needed when "Enhanced push security" is on in the Expo project. */
  EXPO_ACCESS_TOKEN: z.string().optional().transform((v) => v || undefined),
  /** Twilio's REST API; tests point it at a local stand-in. */
  TWILIO_API_BASE_URL: z.string().url().default('https://api.twilio.com'),
  // DocuSign workspace app (Authorization Code Grant). The Connect HMAC key verifies envelope status events.
  // Use https://account-d.docusign.com for the developer (demo) environment.
  DOCUSIGN_INTEGRATION_KEY: z.string().optional().transform((v) => v || undefined),
  DOCUSIGN_SECRET_KEY: z.string().optional().transform((v) => v || undefined),
  DOCUSIGN_CONNECT_HMAC_KEY: z.string().optional().transform((v) => v || undefined),
  DOCUSIGN_AUTH_BASE_URL: z.string().url().default('https://account.docusign.com'),
  /** Override provider endpoints (tests point these at a local fixture server). */
  GOOGLE_AUTH_BASE_URL: z.string().url().default('https://accounts.google.com'),
  GOOGLE_TOKEN_URL: z.string().url().default('https://oauth2.googleapis.com/token'),
  GOOGLE_API_BASE_URL: z.string().url().default('https://www.googleapis.com'),
  GMAIL_API_BASE_URL: z.string().url().default('https://gmail.googleapis.com'),
  MICROSOFT_LOGIN_BASE_URL: z.string().url().default('https://login.microsoftonline.com'),
  MICROSOFT_GRAPH_BASE_URL: z.string().url().default('https://graph.microsoft.com'),
  /** Claude API key for the AI gateway. Empty or missing means AI features say they are not configured. */
  ANTHROPIC_API_KEY: z.string().optional().transform((v) => v || undefined),
  /** Claude API endpoint (tests point this at a local fixture). Deliberately not ANTHROPIC_BASE_URL. */
  AI_API_BASE_URL: z.string().url().default('https://api.anthropic.com'),
  AI_MODEL: z.string().min(1).default('claude-opus-5-5'),
  /**
   * Other AI providers (ADR 0067). Keys and models are entered in the operator console under Providers and kept in the
   * database; the schema lists them only so the console can validate them. Every provider except Anthropic is called
   * through its OpenAI-compatible chat completions endpoint.
   */
  OPENAI_API_KEY: z.string().optional().transform((v) => v || undefined),
  OPENAI_MODEL: z.string().min(1).default('gpt-5-mini'),
  GEMINI_API_KEY: z.string().optional().transform((v) => v || undefined),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  GROQ_API_KEY: z.string().optional().transform((v) => v || undefined),
  GROQ_MODEL: z.string().min(1).default('llama-3.3-70b-versatile'),
  OPENROUTER_API_KEY: z.string().optional().transform((v) => v || undefined),
  OPENROUTER_MODEL: z.string().min(1).default('meta-llama/llama-3.3-70b-instruct:free'),
  MISTRAL_API_KEY: z.string().optional().transform((v) => v || undefined),
  MISTRAL_MODEL: z.string().min(1).default('mistral-small-latest'),
  /** Any OpenAI-compatible server: Ollama (http://ollama:11434/v1), LM Studio, vLLM, LiteLLM, Together, DeepSeek… */
  CUSTOM_AI_BASE_URL: z.string().url().optional().transform((v) => v || undefined),
  CUSTOM_AI_API_KEY: z.string().optional().transform((v) => v || undefined),
  CUSTOM_AI_MODEL: z.string().optional().transform((v) => v || undefined),
  /** Comma-separated provider keys in the order they are tried (anthropic,groq,gemini…). Unset: every configured provider in the built-in order. */
  AI_PROVIDER_ORDER: z.string().optional().transform((v) => v || undefined),
  /**
   * Private or internal hosts that workspaces may use for their own AI or email server (ADR 0068): host names,
   * addresses and ranges, comma-separated (ollama.lan, 10.0.0.0/8, 2406:b400::/32). Set in the operator console.
   */
  TRUSTED_PRIVATE_HOSTS: z.string().optional().transform((v) => v || undefined),
  /** Provider endpoints, for tests that point them at a local stand-in (like AI_API_BASE_URL). */
  OPENAI_API_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  GEMINI_API_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com/v1beta/openai'),
  GROQ_API_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  OPENROUTER_API_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  MISTRAL_API_BASE_URL: z.string().url().default('https://api.mistral.ai/v1'),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(90_000),
  /** Ask the Claude API to re-run a declined request on its recommended fallback model. */
  AI_SERVER_FALLBACKS: bool.default('true'),
  /** Model calls one user may make per minute. */
  AI_USER_CALLS_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(30),

  // ───── Billing (Phase 6). With no provider keys, checkout says it is not configured. ─────
  /**
   * Stripe and Razorpay checkout for new subscriptions. Off: workspaces pay offline against a SampForce invoice
   * that an operator marks paid. Provider subscriptions that already exist keep syncing while keys are set.
   */
  ONLINE_PAYMENTS_ENABLED: bool.default('false'),
  /** Shown on every open offline invoice: how to pay (bank details, reference to quote). Unset: the SampForce team sends them. */
  OFFLINE_PAYMENT_INSTRUCTIONS: z.string().max(2000).optional().transform((v) => v?.replace(/\\n/g, '\n').trim() || undefined),
  STRIPE_SECRET_KEY: z.string().optional().transform((v) => v || undefined),
  STRIPE_WEBHOOK_SECRET: z.string().optional().transform((v) => v || undefined),
  STRIPE_API_BASE_URL: z.string().url().default('https://api.stripe.com'),
  /** Ask Stripe Tax to calculate tax at checkout. Needs Stripe Tax set up on the account. */
  STRIPE_AUTOMATIC_TAX: bool.default('false'),
  /** Price ids per plan and interval, e.g. `launch:MONTH=price_123,launch:YEAR=price_456`. Unlisted plans cannot be bought. */
  STRIPE_PRICES: z.string().default(''),
  RAZORPAY_KEY_ID: z.string().optional().transform((v) => v || undefined),
  RAZORPAY_KEY_SECRET: z.string().optional().transform((v) => v || undefined),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().transform((v) => v || undefined),
  RAZORPAY_API_BASE_URL: z.string().url().default('https://api.razorpay.com'),
  /** Razorpay plan ids per plan and interval, same format as STRIPE_PRICES. */
  RAZORPAY_PLANS: z.string().default(''),
  /** Days a past-due workspace keeps its paid allowances before falling back to Free. */
  BILLING_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(14),
  TRIAL_DAYS: z.coerce.number().int().min(1).max(60).default(14),
  /** Set true only once the rate card is approved for publication; until then the site labels prices a preview. */
  PRICING_PUBLISHED: bool.default('false'),
  /** Shown for Enterprise Plus and custom quotes. Unset means no contact address is shown. */
  SALES_CONTACT_EMAIL: z.string().email().optional().or(z.literal('').transform(() => undefined)),
  /** How often each API and worker process reloads provider keys saved in the operator console (ADR 0051). */
  PROVIDER_KEYS_REFRESH_SECONDS: z.coerce.number().int().min(1).max(3600).default(10),
  /** Signs operator-console sessions. Unset disables the operator console entirely. */
  OPERATOR_JWT_SECRET: z.string().min(32).optional().or(z.literal('').transform(() => undefined)),
});
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  const parsed = apiEnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid API environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.COOKIE_SECURE && !parsed.data.ALLOW_INSECURE_COOKIES) {
    throw new Error('COOKIE_SECURE must be true in production');
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.ENCRYPTION_KEY) {
    throw new Error('ENCRYPTION_KEY must be set in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.ALLOW_PRIVATE_NETWORK_TARGETS) {
    throw new Error('ALLOW_PRIVATE_NETWORK_TARGETS is for tests only and cannot be used in production');
  }
  if ((parsed.data.SMTP_URL || parsed.data.SMTP_HOST) && !parsed.data.MAIL_FROM) {
    throw new Error('MAIL_FROM must be set when SMTP_HOST or SMTP_URL is set');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.FINDER_FIXTURE_URL) {
    throw new Error('FINDER_FIXTURE_URL is for tests only and cannot be used in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.EMAIL_VERIFIER_DNS_FIXTURE) {
    throw new Error('EMAIL_VERIFIER_DNS_FIXTURE is for tests only and cannot be used in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.DISCOVERY_FIXTURE_URL) {
    throw new Error('DISCOVERY_FIXTURE_URL is for tests only and cannot be used in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.LOGO_FIXTURE_URL) {
    throw new Error('LOGO_FIXTURE_URL is for tests only and cannot be used in production');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.LEARNING_FIXTURE_URL) {
    throw new Error('LEARNING_FIXTURE_URL is for tests only and cannot be used in production');
  }
  const d = parsed.data;
  if (d.STRIPE_SECRET_KEY && !d.STRIPE_WEBHOOK_SECRET) throw new Error('STRIPE_WEBHOOK_SECRET is required when STRIPE_SECRET_KEY is set');
  if (!!d.RAZORPAY_KEY_ID !== !!d.RAZORPAY_KEY_SECRET) throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set together');
  if (d.RAZORPAY_KEY_ID && !d.RAZORPAY_WEBHOOK_SECRET) throw new Error('RAZORPAY_WEBHOOK_SECRET is required when Razorpay keys are set');
  if (d.OPERATOR_JWT_SECRET && d.OPERATOR_JWT_SECRET === d.JWT_ACCESS_SECRET) throw new Error('OPERATOR_JWT_SECRET must differ from JWT_ACCESS_SECRET');
  return d;
}
