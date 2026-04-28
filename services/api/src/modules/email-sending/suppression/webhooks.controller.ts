import { timingSafeEqual } from 'crypto';
import { Controller, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ConfigService } from '@nestjs/config';
import { SuppressionStatus } from '@prisma/client';
import { Public } from '../../auth/decorators/public.decorator.js';
import { SuppressionService } from './suppression.service.js';
import type { Env } from '@ai-revenue-manager/shared';

// ---------------------------------------------------------------------------
// Postmark webhook payload schema (partial — only fields we care about)
// ---------------------------------------------------------------------------

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const postmarkPayloadSchema = z.object({
  RecordType: z.string(),
  Email: z.string().email().optional(),
  MessageID: z.string().optional(),
  Description: z.string().optional(),
  Metadata: z
    .object({
      projectId: z.string().optional(),
    })
    .optional(),
});

type PostmarkPayload = z.infer<typeof postmarkPayloadSchema>;

// RecordTypes that require a Suppression write
const HARD_BOUNCE_TYPES = new Set<string>(['HardBounce', 'Bounce']);
const SPAM_COMPLAINT_TYPES = new Set<string>(['SpamComplaint']);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toBuffer(value: string): Buffer {
  return Buffer.from(value, 'utf8');
}

/**
 * Constant-time basic-auth verification.
 * Returns true only when both user and password match exactly.
 */
function verifyBasicAuth(
  authHeader: string | undefined,
  expectedUser: string,
  expectedPass: string,
): boolean {
  if (!authHeader || !authHeader.startsWith('Basic ')) return false;
  const encoded = authHeader.slice('Basic '.length);
  let decoded: string;
  try {
    decoded = Buffer.from(encoded, 'base64').toString('utf8');
  } catch {
    return false;
  }
  const colonIdx = decoded.indexOf(':');
  if (colonIdx === -1) return false;
  const user = decoded.slice(0, colonIdx);
  const pass = decoded.slice(colonIdx + 1);

  const userBuf = toBuffer(user);
  const expectedUserBuf = toBuffer(expectedUser);
  const passBuf = toBuffer(pass);
  const expectedPassBuf = toBuffer(expectedPass);

  // Pad to same length for timingSafeEqual (it requires equal-length buffers)
  const maxUserLen = Math.max(userBuf.length, expectedUserBuf.length);
  const maxPassLen = Math.max(passBuf.length, expectedPassBuf.length);

  const u1 = Buffer.concat([userBuf], maxUserLen);
  const u2 = Buffer.concat([expectedUserBuf], maxUserLen);
  const p1 = Buffer.concat([passBuf], maxPassLen);
  const p2 = Buffer.concat([expectedPassBuf], maxPassLen);

  // Both must match to avoid timing-attack leakage; use & not &&
  return timingSafeEqual(u1, u2) && timingSafeEqual(p1, p2);
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

@Controller('webhooks/deliverability')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly suppressionService: SuppressionService,
    private readonly config: ConfigService<Env>,
  ) {}

  @Post()
  @Public()
  @HttpCode(200)
  async handleDeliverabilityWebhook(@Req() req: Request, @Res() res: Response): Promise<void> {
    // ── 1. Auth ────────────────────────────────────────────────────────────

    const webhookUser = this.config.get<string>('POSTMARK_WEBHOOK_USER');
    const webhookPass = this.config.get<string>('POSTMARK_WEBHOOK_PASS');

    // If credentials are configured, enforce them
    if (webhookUser && webhookPass) {
      const valid = verifyBasicAuth(req.headers['authorization'], webhookUser, webhookPass);
      if (!valid) {
        res.status(401).json({ ok: false, reason: 'unauthorized' });
        return;
      }
    }

    // ── 2. Parse body ──────────────────────────────────────────────────────

    const rawBody: unknown = req.body;
    const parsed = postmarkPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      this.logger.warn(`Postmark webhook: invalid payload shape — ${parsed.error.message}`);
      res.status(200).json({ ok: false, reason: 'invalid_payload_shape' });
      return;
    }

    const payload: PostmarkPayload = parsed.data;
    const recordType = payload.RecordType;
    const messageId = payload.MessageID ?? 'n/a';

    // ── 3. Route by RecordType ─────────────────────────────────────────────

    const isHardBounce = HARD_BOUNCE_TYPES.has(recordType);
    const isSpamComplaint = SPAM_COMPLAINT_TYPES.has(recordType);

    if (!isHardBounce && !isSpamComplaint) {
      this.logger.debug(
        `Postmark webhook: RecordType=${recordType} MessageID=${messageId} — no-op`,
      );
      res.status(200).json({ ok: true });
      return;
    }

    // ── 4. Validate projectId ──────────────────────────────────────────────

    const projectId = payload.Metadata?.projectId;
    if (!projectId || !UUID_REGEX.test(projectId)) {
      this.logger.warn(
        `Postmark webhook: RecordType=${recordType} MessageID=${messageId} — missing or invalid Metadata.projectId; skipping suppression`,
      );
      res.status(200).json({ ok: false, reason: 'missing_project_id' });
      return;
    }

    // ── 5. Validate email ──────────────────────────────────────────────────

    const email = payload.Email;
    if (!email) {
      this.logger.warn(
        `Postmark webhook: RecordType=${recordType} MessageID=${messageId} projectId=${projectId} — missing Email field; skipping`,
      );
      res.status(200).json({ ok: false, reason: 'missing_email' });
      return;
    }

    // ── 6. Write suppression ───────────────────────────────────────────────

    const status: SuppressionStatus = isHardBounce
      ? SuppressionStatus.hard_bounce
      : SuppressionStatus.complaint;

    await this.suppressionService.suppress({
      projectId,
      email,
      status,
      source: 'postmark_webhook',
      reason: payload.Description ?? null,
    });

    this.logger.log(
      `Postmark webhook: suppressed email for projectId=${projectId} RecordType=${recordType} MessageID=${messageId}`,
    );

    res.status(200).json({ ok: true });
  }
}
