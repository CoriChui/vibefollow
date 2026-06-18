import { z } from 'zod';

const hexKey64 = /^[a-f0-9]{64}$/i;

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(54676),

  // Database
  DATABASE_URL: z.string().url(),

  // Auth
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRY: z.string().default('7d'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CALLBACK_URL: z.string().url().default('http://localhost:54676/api/auth/google/callback'),

  // Meta Conversions API — server-side funnel events (registration +
  // onboarding). All optional so the api boots without them; the
  // MetaConversionsService is a no-op until pixel id + token are set.
  META_PIXEL_ID: z.string().optional(),
  META_ACCESS_TOKEN: z.string().optional(),
  META_TEST_EVENT_CODE: z.string().optional(),

  // Stripe — Checkout + webhooks (Phase 2). Optional so dev environments
  // without a Stripe key still boot; BillingService throws a clear error
  // if a checkout/webhook is invoked without the key present.
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  // Plan → price-id lookup. All 6 SKUs (3 plans × {monthly, annual}) are
  // optional so the api boots without billing, but the checkout endpoint
  // rejects a {plan, interval} combination whose env var is unset.
  STRIPE_PRICE_STARTUP_MONTHLY: z.string().optional(),
  STRIPE_PRICE_STARTUP_ANNUAL: z.string().optional(),
  STRIPE_PRICE_GROWING_MONTHLY: z.string().optional(),
  STRIPE_PRICE_GROWING_ANNUAL: z.string().optional(),
  STRIPE_PRICE_SCALE_MONTHLY: z.string().optional(),
  STRIPE_PRICE_SCALE_ANNUAL: z.string().optional(),

  // AI providers
  ANTHROPIC_API_KEY: z.string().min(1),
  OPENAI_API_KEY: z.string().min(1),

  // Encryption: 32-byte hex = 64 hex chars
  ENCRYPTION_KEY: z
    .string()
    .regex(hexKey64, 'ENCRYPTION_KEY must be a 64-character hex string (32 bytes)'),

  // Email — at least one must be set in production (enforced via superRefine)
  POSTMARK_SERVER_TOKEN: z.string().optional(),
  POSTMARK_INBOUND_TOKEN: z.string().optional(),

  // Name of the Postmark Message Stream used for lifecycle / marketing
  // sends (welcome, onboarding nudges, re-engagement, churn winback).
  // Transactional triggers (payment_failed dunning, account
  // verification) keep using `outbound`. Provisioned once per Postmark
  // server via dashboard; default `broadcast` matches Postmark's UI.
  // See docs/deliverability-tier-1-2026-05-27.md.
  POSTMARK_BROADCAST_STREAM: z.string().min(1).default('broadcast'),

  // Postmark account-level token (Domains + Sender Signatures APIs). Different from POSTMARK_SERVER_TOKEN.
  POSTMARK_ACCOUNT_TOKEN: z
    .string()
    .min(1, 'POSTMARK_ACCOUNT_TOKEN required')
    .describe(
      'Account-level Postmark token (Domains + Signatures APIs). Different from POSTMARK_SERVER_TOKEN.',
    )
    .optional(),

  // Pre-verified parent domain on operator Postmark account; trial-period sends go from
  // hello+<slug>@<this domain> using plus-addressing for tenant isolation.
  // The default below is the local-development parent (Cloudflare-tunneled,
  // DKIM-verified at Postmark on the dev account). Production deployments
  // override with `send.vibefollow.com` (Postmark DKIM must be provisioned
  // for that parent before flipping the prod env).
  EMAIL_TRIAL_PARENT_DOMAIN: z
    .string()
    .min(1)
    .default('send.aifollowups.kaonstudio.uk')
    .describe(
      'Pre-verified parent domain on operator Postmark account. Trial-period From = hello+<projectSlug>@<this>. Dev default: send.aifollowups.kaonstudio.uk; prod: send.vibefollow.com.',
    ),

  // DMARC `rua` (aggregate-report) recipient surfaced in the recommended
  // TXT record the onboarding wizard tells founders to paste into their
  // DNS. Defaults to dmarc@vibefollow.com so production hands out the
  // right address out of the box; dev overrides to dmarc@aifollowups.kaonstudio.uk
  // via the per-env .env file. Constant moved to env on 2026-05-28 — was
  // previously hardcoded to the dev address (RECOMMENDED_DMARC_TXT in
  // email-domain.service.ts) and shipped that to production customers.
  DMARC_RUA_EMAIL: z
    .string()
    .email()
    .default('dmarc@vibefollow.com')
    .describe(
      'Email address surfaced as `rua=mailto:<this>` in the recommended DMARC TXT record during onboarding. Must be a real, deliverable mailbox (or a forwarder) so DMARC aggregate XML reports land somewhere. Dev: dmarc@aifollowups.kaonstudio.uk; prod default: dmarc@vibefollow.com.',
    ),
  RESEND_API_KEY: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  AWS_SES_REGION: z.string().optional(),
  SENDGRID_INBOUND_VERIFY: z.string().optional(),

  // Postmark deliverability webhook basic-auth (required in production)
  POSTMARK_WEBHOOK_USER: z.string().min(1).optional(),
  POSTMARK_WEBHOOK_PASS: z.string().min(8).optional(),

  // Postmark inbound webhook basic-auth (required in production)
  POSTMARK_INBOUND_USER: z.string().min(1).optional(),
  POSTMARK_INBOUND_PASS: z.string().min(8).optional(),

  // Postmark inbound stream address (e.g. <hash>@inbound.postmarkapp.com).
  // When set, outbound emails carry this as Reply-To so replies route through
  // Postmark inbound — the webhook fires, the AI observes the reply, and the
  // ReplyForwarderService forwards a copy to the project's settings.replyTo.
  // When unset (or replyTo unset), no forwarding happens.
  POSTMARK_INBOUND_ADDRESS: z.string().email().optional(),

  // Operator-noreply address (e.g. noreply@vibefollow.com). Used for system emails
  // (e.g., trial-mode founder verification reminders) where no project-Domain context exists.
  // NOT used for autopilot drafts — those derive From from Domain.name.
  EMAIL_FROM_FALLBACK: z
    .string()
    .email()
    .optional()
    .describe(
      'Operator-noreply address (e.g. noreply@vibefollow.com). Used for system emails (e.g., trial-mode founder verification reminders) where no project-Domain context exists. NOT used for autopilot drafts — those derive From from Domain.name.',
    ),

  // Comma-separated list of admin emails (founder addresses) allowed into the
  // /admin/* surfaces (COGS dashboard, etc.). Empty means no admins — the
  // routes 403 every request. Not used in tests.
  ADMIN_EMAILS: z
    .string()
    .optional()
    .describe(
      'Comma-separated admin founder emails. Empty in dev means no admins — /admin/* routes 403 every request.',
    ),

  // Unsubscribe (RFC 8058 one-click) — required in production, must be https://
  UNSUBSCRIBE_HMAC_SECRET: z
    .string()
    .min(32, 'UNSUBSCRIBE_HMAC_SECRET must be at least 32 chars')
    .optional(),
  UNSUBSCRIBE_PUBLIC_URL_BASE: z.string().url().optional(),

  // Public demo / lead-magnet
  DEMO_PUBLIC_URL_BASE: z.string().url().optional(),
  DEMO_SESSION_HMAC_SECRET: z.string().min(32).optional(),
  DEMO_DAILY_LLM_CAP_USD: z.coerce.number().positive().default(25),
  DEMO_TELEGRAM_BOT_TOKEN: z.string().optional(),
  DEMO_TELEGRAM_CHAT_ID: z.string().optional(),

  // Server
  FRONTEND_URL: z.string().url().default('http://localhost:50220'),
  LOG_LEVEL: z.string().default('log'),

  // Frontend
  VITE_API_URL: z.string().url().default('http://localhost:54676/api'),
  VITE_GOOGLE_CLIENT_ID: z.string().optional(),

  // Redis
  REDIS_URL: z.string().url().default('redis://localhost:51663'),

  // Docker Compose postgres password (optional at runtime)
  POSTGRES_PASSWORD: z.string().optional(),

  // Brand profile capture
  BRAND_PROFILE_BACKFILL_ON_BOOT: z.coerce.boolean().default(false),

  // Lifecycle
  LIFECYCLE_ACTIVATION_THRESHOLD: z.coerce.number().int().min(1).default(1),

  // Markitdown extraction sidecar
  MARKITDOWN_URL: z.string().url().default('http://localhost:51080'),
  MARKITDOWN_TIMEOUT_MS: z.coerce.number().int().min(1).default(30000),

  // Knowledge base — embedding & chunking
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  KB_CHUNK_MIN_TOKENS: z.coerce.number().int().min(1).default(350),
  KB_CHUNK_MAX_TOKENS: z.coerce.number().int().min(1).default(700),
  KB_CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).default(75),
  KB_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1).default(10000),
  KB_FETCH_MAX_BYTES: z.coerce.number().int().min(1).default(5000000),
  KB_RAG_TOP_K: z.coerce.number().int().min(1).default(5),
  ANTHROPIC_EXTRACTION_MODEL: z.string().default('claude-haiku-4-5-20251001'),

  // AI engine — draft generation
  ANTHROPIC_DRAFT_MODEL: z.string().default('claude-sonnet-4-5-20250929'),
  ANTHROPIC_DRAFT_MAX_TOKENS: z.coerce.number().int().min(1).default(1024),
  AI_ENGINE_HOURLY_CRON: z.string().default('0 * * * *'),
  DRAFT_CONFIDENCE_ESCALATION_THRESHOLD: z.coerce.number().min(0).max(1).default(0.7),
  AI_ENGINE_MIN_RECENT_INACTIVE_HOURS: z.coerce.number().int().min(0).default(4),

  // Deliverability — auto-pause thresholds (per project, rolling 24 h window).
  // Postmark itself flags accounts at ~10 % bounces; 5 % gives us safety margin.
  // Mailbox providers (Gmail, Outlook) start de-ranking senders at 0.1 % spam.
  // The MIN_VOLUME guard prevents a 1-of-1 bounce from auto-pausing a fresh
  // project on day one.
  DELIVERABILITY_WINDOW_HOURS: z.coerce.number().int().positive().default(24),
  DELIVERABILITY_MIN_VOLUME_FOR_PAUSE: z.coerce.number().int().min(1).default(20),
  BOUNCE_RATE_PAUSE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.05),
  SPAM_RATE_PAUSE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.001),

  // Metering — nightly recompute cron
  METERING_NIGHTLY_CRON: z.string().default('0 3 * * *'),

  // Chat — in-app AI assistant
  ANTHROPIC_CHAT_MODEL: z.string().default('claude-haiku-4-5-20251001'),
  ANTHROPIC_CHAT_MODEL_SONNET: z.string().default('claude-sonnet-4-6'),
  CHAT_TOOL_HOP_LIMIT: z.coerce.number().int().positive().default(8),

  // Confirmation store — HMAC secret for single-use write-tool confirmation tokens
  CONFIRMATION_HMAC_SECRET: z.string().min(32, 'must be at least 32 chars'),

  // MCP loopback rate limiting
  MCP_RATE_LIMIT_TOOL_PER_MIN: z.coerce.number().int().positive().default(60),
  MCP_RATE_LIMIT_KEY_PER_HOUR: z.coerce.number().int().positive().default(600),

  // Email renderer cutover — flip to true after backfill seeds default Templates per project
  EMAIL_RENDERER_USE_TEMPLATES: z.coerce.boolean().default(false),
});

const envSchema = baseSchema.superRefine((val, ctx) => {
  if (val.NODE_ENV === 'production') {
    const hasEmailProvider =
      !!val.POSTMARK_SERVER_TOKEN || !!val.RESEND_API_KEY || !!val.AWS_ACCESS_KEY_ID;
    if (!hasEmailProvider) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['POSTMARK_SERVER_TOKEN'],
        message:
          'In production, at least one of POSTMARK_SERVER_TOKEN, RESEND_API_KEY, or AWS_ACCESS_KEY_ID must be set.',
      });
    }

    if (!val.POSTMARK_WEBHOOK_USER) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['POSTMARK_WEBHOOK_USER'],
        message:
          'In production, POSTMARK_WEBHOOK_USER must be set to secure the deliverability webhook.',
      });
    }

    if (!val.POSTMARK_WEBHOOK_PASS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['POSTMARK_WEBHOOK_PASS'],
        message:
          'In production, POSTMARK_WEBHOOK_PASS must be set to secure the deliverability webhook.',
      });
    }

    if (!val.POSTMARK_INBOUND_USER) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['POSTMARK_INBOUND_USER'],
        message: 'In production, POSTMARK_INBOUND_USER must be set to secure the inbound webhook.',
      });
    }

    if (!val.POSTMARK_INBOUND_PASS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['POSTMARK_INBOUND_PASS'],
        message: 'In production, POSTMARK_INBOUND_PASS must be set to secure the inbound webhook.',
      });
    }

    if (!val.UNSUBSCRIBE_HMAC_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['UNSUBSCRIBE_HMAC_SECRET'],
        message: 'required in production',
      });
    }

    if (!val.UNSUBSCRIBE_PUBLIC_URL_BASE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['UNSUBSCRIBE_PUBLIC_URL_BASE'],
        message: 'required in production',
      });
    }

    if (
      val.UNSUBSCRIBE_PUBLIC_URL_BASE &&
      !val.UNSUBSCRIBE_PUBLIC_URL_BASE.startsWith('https://')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['UNSUBSCRIBE_PUBLIC_URL_BASE'],
        message: 'must be https in production (RFC 8058)',
      });
    }

    if (!val.EMAIL_FROM_FALLBACK) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['EMAIL_FROM_FALLBACK'],
        message:
          'required in production — operator-noreply address for system emails (not used for autopilot drafts)',
      });
    }
  }
});

export type Env = z.infer<typeof baseSchema>;

export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const messages = result.error.errors
      .map((e) => `  ${e.path.join('.')}: ${e.message}`)
      .join('\n');
    throw new Error(`Environment validation failed:\n${messages}`);
  }
  return result.data;
}
