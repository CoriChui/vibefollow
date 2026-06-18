/**
 * Generates or validates .env.example from the Zod env schema.
 *
 * Usage:
 *   pnpm tsx scripts/generate-env-example.ts          # write .env.example
 *   pnpm tsx scripts/generate-env-example.ts --check  # exit 1 if out of sync
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

// We import the schema shape directly (not parseEnv) to walk keys without side effects.
// Inline the schema here so the script has no runtime dependency on built dist/.
const hexKey64 = /^[a-f0-9]{64}$/i;

const envShape = {
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(54676),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRY: z.string().default('7d'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CALLBACK_URL: z.string().url().default('http://localhost:54676/api/auth/google/callback'),
  META_PIXEL_ID: z.string().optional(),
  META_ACCESS_TOKEN: z.string().optional(),
  META_TEST_EVENT_CODE: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().min(1),
  OPENAI_API_KEY: z.string().min(1),
  ENCRYPTION_KEY: z.string().regex(hexKey64),
  POSTMARK_SERVER_TOKEN: z.string().optional(),
  POSTMARK_INBOUND_TOKEN: z.string().optional(),
  POSTMARK_BROADCAST_STREAM: z.string().min(1).default('broadcast'),
  POSTMARK_ACCOUNT_TOKEN: z.string().min(1).optional(),
  EMAIL_TRIAL_PARENT_DOMAIN: z.string().min(1).default('send.aifollowups.kaonstudio.uk'),
  DMARC_RUA_EMAIL: z.string().email().default('dmarc@vibefollow.com'),
  RESEND_API_KEY: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  AWS_SES_REGION: z.string().optional(),
  SENDGRID_INBOUND_VERIFY: z.string().optional(),
  POSTMARK_WEBHOOK_USER: z.string().min(1).optional(),
  POSTMARK_WEBHOOK_PASS: z.string().min(8).optional(),
  POSTMARK_INBOUND_USER: z.string().min(1).optional(),
  POSTMARK_INBOUND_PASS: z.string().min(8).optional(),
  POSTMARK_INBOUND_ADDRESS: z.string().email().optional(),
  EMAIL_FROM_FALLBACK: z.string().email().optional(),
  ADMIN_EMAILS: z.string().optional(),
  UNSUBSCRIBE_HMAC_SECRET: z.string().min(32).optional(),
  UNSUBSCRIBE_PUBLIC_URL_BASE: z.string().url().optional(),
  DEMO_PUBLIC_URL_BASE: z.string().url().optional(),
  DEMO_SESSION_HMAC_SECRET: z.string().min(32).optional(),
  DEMO_DAILY_LLM_CAP_USD: z.coerce.number().positive().default(25),
  DEMO_TELEGRAM_BOT_TOKEN: z.string().optional(),
  DEMO_TELEGRAM_CHAT_ID: z.string().optional(),
  FRONTEND_URL: z.string().url().default('http://localhost:50220'),
  LOG_LEVEL: z.string().default('log'),
  REDIS_URL: z.string().url().default('redis://localhost:51663'),
  VITE_API_URL: z.string().url().default('http://localhost:54676/api'),
  VITE_GOOGLE_CLIENT_ID: z.string().optional(),
  POSTGRES_PASSWORD: z.string().optional(),
  BRAND_PROFILE_BACKFILL_ON_BOOT: z.coerce.boolean().default(false),
  LIFECYCLE_ACTIVATION_THRESHOLD: z.coerce.number().int().min(1).default(1),
  MARKITDOWN_URL: z.string().url().default('http://localhost:51080'),
  MARKITDOWN_TIMEOUT_MS: z.coerce.number().int().min(1).default(30000),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  KB_CHUNK_MIN_TOKENS: z.coerce.number().int().min(1).default(350),
  KB_CHUNK_MAX_TOKENS: z.coerce.number().int().min(1).default(700),
  KB_CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).default(75),
  KB_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1).default(10000),
  KB_FETCH_MAX_BYTES: z.coerce.number().int().min(1).default(5000000),
  KB_RAG_TOP_K: z.coerce.number().int().min(1).default(5),
  ANTHROPIC_EXTRACTION_MODEL: z.string().default('claude-haiku-4-5-20251001'),
  ANTHROPIC_DRAFT_MODEL: z.string().default('claude-sonnet-4-5-20250929'),
  ANTHROPIC_DRAFT_MAX_TOKENS: z.coerce.number().int().min(1).default(1024),
  AI_ENGINE_HOURLY_CRON: z.string().default('0 * * * *'),
  DRAFT_CONFIDENCE_ESCALATION_THRESHOLD: z.coerce.number().min(0).max(1).default(0.7),
  AI_ENGINE_MIN_RECENT_INACTIVE_HOURS: z.coerce.number().int().min(0).default(4),
  DELIVERABILITY_WINDOW_HOURS: z.coerce.number().int().positive().default(24),
  DELIVERABILITY_MIN_VOLUME_FOR_PAUSE: z.coerce.number().int().min(1).default(20),
  BOUNCE_RATE_PAUSE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.05),
  SPAM_RATE_PAUSE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.001),
  METERING_NIGHTLY_CRON: z.string().default('0 3 * * *'),
  ANTHROPIC_CHAT_MODEL: z.string().default('claude-haiku-4-5-20251022'),
  ANTHROPIC_CHAT_MODEL_SONNET: z.string().default('claude-sonnet-4-7-20250929'),
  CHAT_TOOL_HOP_LIMIT: z.coerce.number().int().positive().default(8),
  CONFIRMATION_HMAC_SECRET: z.string().min(32),
  MCP_RATE_LIMIT_TOOL_PER_MIN: z.coerce.number().int().positive().default(60),
  MCP_RATE_LIMIT_KEY_PER_HOUR: z.coerce.number().int().positive().default(600),
};

type SchemaEntry = {
  key: string;
  required: boolean;
  defaultValue?: string;
  description: string;
};

const descriptions: Record<string, string> = {
  NODE_ENV: 'Environment (development|test|production)',
  PORT: 'API server port',
  DATABASE_URL: 'PostgreSQL connection URL',
  JWT_SECRET: 'JWT signing secret (min 32 chars)',
  JWT_EXPIRY: 'JWT token expiry (e.g. 7d)',
  GOOGLE_CLIENT_ID: 'Google OAuth client ID (optional)',
  GOOGLE_CLIENT_SECRET: 'Google OAuth client secret (optional)',
  GOOGLE_CALLBACK_URL: 'Google OAuth callback URL',
  META_PIXEL_ID: 'Meta Pixel/dataset id for Conversions API funnel events (optional)',
  META_ACCESS_TOKEN: 'Meta Conversions API access token (optional)',
  META_TEST_EVENT_CODE: 'Meta test event code for non-prod CAPI verification (optional)',
  STRIPE_SECRET_KEY: 'Stripe secret key (optional)',
  STRIPE_WEBHOOK_SECRET: 'Stripe webhook signing secret (optional)',
  ANTHROPIC_API_KEY: 'Anthropic Claude API key',
  OPENAI_API_KEY: 'OpenAI API key (for KB embeddings via the configured EMBEDDING_MODEL)',
  ENCRYPTION_KEY: '32-byte hex key (64 hex chars) for field encryption',
  POSTMARK_SERVER_TOKEN: 'Postmark server token (optional — one email provider required in prod)',
  POSTMARK_INBOUND_TOKEN: 'Postmark inbound webhook token (optional)',
  POSTMARK_ACCOUNT_TOKEN:
    'Account-level Postmark token (Domains + Signatures APIs). Different from POSTMARK_SERVER_TOKEN.',
  EMAIL_TRIAL_PARENT_DOMAIN:
    'Pre-verified parent domain on operator Postmark account. Trial-period From = hello+<projectSlug>@<this domain>.',
  DMARC_RUA_EMAIL:
    'Email surfaced as `rua=mailto:<this>` in the recommended DMARC TXT record during onboarding. Must be a deliverable mailbox/forwarder. Prod default: dmarc@vibefollow.com.',
  RESEND_API_KEY: 'Resend API key (optional — one email provider required in prod)',
  AWS_ACCESS_KEY_ID: 'AWS access key for SES (optional — one email provider required in prod)',
  AWS_SECRET_ACCESS_KEY: 'AWS secret access key for SES (optional)',
  AWS_SES_REGION: 'AWS SES region (optional)',
  SENDGRID_INBOUND_VERIFY: 'SendGrid inbound webhook verify key (optional)',
  POSTMARK_WEBHOOK_USER: 'Postmark deliverability webhook user (basic auth — required in prod)',
  POSTMARK_WEBHOOK_PASS: 'Postmark deliverability webhook pass (basic auth — required in prod)',
  POSTMARK_INBOUND_USER: 'Postmark inbound webhook user (basic auth — required in prod)',
  POSTMARK_INBOUND_PASS: 'Postmark inbound webhook pass (basic auth — required in prod)',
  POSTMARK_INBOUND_ADDRESS:
    'Postmark inbound stream address (<hash>@inbound.postmarkapp.com). Outbound Reply-To uses this so replies fire the inbound webhook + are forwarded to settings.replyTo.',
  EMAIL_FROM_FALLBACK:
    'Operator-noreply address (e.g. noreply@vibefollow.com). Used for system emails where no project-Domain context exists. NOT used for autopilot drafts. Required in prod.',
  ADMIN_EMAILS:
    'Comma-separated admin founder emails. Empty in dev means no admins — /admin/* routes 403 every request.',
  UNSUBSCRIBE_HMAC_SECRET:
    'Unsubscribe (RFC 8058 one-click) HMAC secret — required in prod, min 32 chars',
  UNSUBSCRIBE_PUBLIC_URL_BASE:
    'Unsubscribe (RFC 8058 one-click) public URL base — required in prod, must be https://',
  DEMO_PUBLIC_URL_BASE: 'Public base URL for the demo lead-magnet flow (optional)',
  DEMO_SESSION_HMAC_SECRET: 'HMAC secret for demo session tokens — min 32 chars (optional in dev)',
  DEMO_DAILY_LLM_CAP_USD: 'Max USD spent on LLM calls per day across all demo runs (default: 25)',
  DEMO_TELEGRAM_BOT_TOKEN:
    'Telegram bot token for demo-lead notifications (@vibefollow_leads_bot). Optional — service is a no-op when unset.',
  DEMO_TELEGRAM_CHAT_ID:
    'Telegram chat destinations for notifications, comma-separated. Each is chatId or chatId:threadId (forum topic), e.g. -1001234567890:791,123456789. Optional — no-op when unset.',
  FRONTEND_URL: 'Frontend URL for CORS',
  LOG_LEVEL: 'Log level (log|debug|warn|error)',
  REDIS_URL: 'Redis connection URL (used by BullMQ)',
  VITE_API_URL: 'API base URL for the frontend (Vite)',
  VITE_GOOGLE_CLIENT_ID: 'Google OAuth client ID for the frontend (optional)',
  POSTGRES_PASSWORD: 'Postgres password for Docker Compose (optional)',
  BRAND_PROFILE_BACKFILL_ON_BOOT:
    'Set to true to run brand profile backfill once on bootstrap (idempotent per project)',
  LIFECYCLE_ACTIVATION_THRESHOLD: 'Number of satisfied KeyActions required for activation',
  EMBEDDING_MODEL:
    'OpenAI embedding model name (default: text-embedding-3-small). Changing this requires re-embedding all KB chunks via `pnpm --filter ./services/api reembed-kb`.',
  KB_CHUNK_MIN_TOKENS: 'Minimum token count per knowledge-base chunk (tiktoken cl100k_base)',
  KB_CHUNK_MAX_TOKENS: 'Maximum token count per knowledge-base chunk (tiktoken cl100k_base)',
  KB_CHUNK_OVERLAP_TOKENS:
    'Token overlap between consecutive KB chunks (continuity bridge for topics that span boundaries). Set 0 to disable.',
  KB_FETCH_TIMEOUT_MS: 'HTTP fetch timeout for knowledge-base URL import (ms)',
  KB_FETCH_MAX_BYTES: 'Maximum response body size for knowledge-base URL import (bytes)',
  KB_RAG_TOP_K: 'Number of top-k chunks returned by RAG retrieval',
  ANTHROPIC_EXTRACTION_MODEL: 'Anthropic model used for onboarding knowledge extraction',
  ANTHROPIC_DRAFT_MODEL: 'Anthropic model used for draft email generation',
  ANTHROPIC_DRAFT_MAX_TOKENS: 'Max tokens for Claude draft generation response',
  AI_ENGINE_HOURLY_CRON: 'Cron expression for the hourly trigger-rules job',
  DRAFT_CONFIDENCE_ESCALATION_THRESHOLD:
    'Confidence score below which a draft is escalated to human review',
  AI_ENGINE_MIN_RECENT_INACTIVE_HOURS:
    'Minimum hours since last event before a user is eligible for a draft',
  DELIVERABILITY_WINDOW_HOURS:
    'Rolling window (hours) over which the bounce / spam rate is computed for auto-pause',
  DELIVERABILITY_MIN_VOLUME_FOR_PAUSE:
    'Minimum sends in the window before the auto-pause check runs (avoids 1-of-1 false positives)',
  BOUNCE_RATE_PAUSE_THRESHOLD:
    'Bounce rate (0-1) above which a project is auto-paused to status=paused_bounce. Default 0.05',
  SPAM_RATE_PAUSE_THRESHOLD:
    'Spam-complaint rate (0-1) above which a project is auto-paused to status=paused_spam. Default 0.001',
  METERING_NIGHTLY_CRON:
    'Cron expression for the nightly metering recompute job (default: 3 AM UTC)',
  ANTHROPIC_CHAT_MODEL: 'Anthropic model used for the in-app chat assistant (Haiku 4.5 only)',
  ANTHROPIC_CHAT_MODEL_SONNET: 'Anthropic Sonnet model promoted to for write-tool turns',
  CHAT_TOOL_HOP_LIMIT: 'Maximum number of tool-use hops per chat agent loop',
  CONFIRMATION_HMAC_SECRET:
    'HMAC secret for single-use write-tool confirmation tokens (min 32 chars)',
  MARKITDOWN_URL: 'URL of the markitdown extraction sidecar (default: http://localhost:8080)',
  MARKITDOWN_TIMEOUT_MS: 'HTTP timeout for markitdown sidecar requests (ms)',
  MCP_RATE_LIMIT_TOOL_PER_MIN:
    'MCP loopback: max tool calls per minute per (apiKeyId, toolName) (default: 60)',
  MCP_RATE_LIMIT_KEY_PER_HOUR: 'MCP loopback: max total calls per hour per apiKeyId (default: 600)',
};

function describeField(key: string, field: z.ZodTypeAny): SchemaEntry {
  let inner = field;
  let required = true;
  let defaultValue: string | undefined;

  // Unwrap optional/default
  while (inner instanceof z.ZodOptional || inner instanceof z.ZodDefault) {
    if (inner instanceof z.ZodOptional) {
      required = false;
      inner = inner._def.innerType as z.ZodTypeAny;
    } else if (inner instanceof z.ZodDefault) {
      const raw = inner._def.defaultValue() as unknown;
      defaultValue = String(raw);
      required = false;
      inner = inner._def.innerType as z.ZodTypeAny;
    }
  }

  return {
    key,
    required,
    defaultValue,
    description: descriptions[key] ?? key,
  };
}

function generateContent(entries: SchemaEntry[]): string {
  const lines: string[] = ['# Auto-generated by scripts/generate-env-example.ts', ''];

  for (const entry of entries) {
    lines.push(`# ${entry.description}`);
    const val = entry.defaultValue ?? '';
    lines.push(`${entry.key}=${val}`);
    lines.push('');
  }

  return lines.join('\n');
}

function main() {
  const isCheck = process.argv.includes('--check');
  const outputPath = resolve(process.cwd(), '.env.example');

  const entries = Object.entries(envShape)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, field]) => describeField(key, field));

  const generated = generateContent(entries);

  if (isCheck) {
    if (!existsSync(outputPath)) {
      console.error('ERROR: .env.example does not exist. Run without --check to generate it.');
      process.exit(1);
    }
    const existing = readFileSync(outputPath, 'utf8');
    if (existing !== generated) {
      console.error(
        'ERROR: .env.example is out of sync with the Zod schema. Run `pnpm generate:env` to update it.',
      );
      process.exit(1);
    }
    console.log('.env.example is in sync with the schema.');
  } else {
    writeFileSync(outputPath, generated, 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main();
