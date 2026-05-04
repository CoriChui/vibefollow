/**
 * SendOrchestrator — the single funnel for all outbound email sends.
 *
 * Flow (sendDraft):
 *  1. Idempotency check: if EmailSendLog already exists for draftId AND draft
 *     is in a terminal post-send state, return { skipped: 'already_sent' }.
 *  2. Load draft + trackedUser + project + setting in one query.
 *  3. Verify draft.status is sendable (pending|approved|edited).
 *  4. Suppression gate: if suppressed → SHORT tx to set status='skipped'.
 *  5. Render body via EmailRendererService (FAIL-CLOSED on URL builder failure).
 *  6. Always use global PostmarkEmailSender (SMTP branch removed in migration 0013).
 *  7. Open $transaction: create EmailSendLog + flip draft.status. Commits BEFORE send.
 *  8. After tx commits: sender.send(). On failure → compensating tx to undo step 7.
 *  9. Return { messageId, suppressed: false }.
 *
 * Hallucination context:
 *  The orchestrator accepts an optional hallucinationContext on sendDraft, which is
 *  persisted verbatim to EmailSendLog. The deadline processor passes draft fields
 *  (reasoning, confidence) as stubs until the AI engine output is wired through.
 *
 * Security invariants:
 *  - Every outbound email is logged BEFORE the network call (log-or-no-send).
 *  - From: address is resolved from the Domain row (never hardcoded).
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import { DraftStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { SuppressionService } from './suppression/suppression.service.js';
import { EmailRendererService, HallucinationContext } from './email-renderer.service.js';
import { EMAIL_SENDER, type EmailSender } from './email-sender.port.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { TemplateRendererService } from '../templates/template-renderer.service.js';
import { TemplateCompileError } from '../templates/template-compile-error.js';

// ---------------------------------------------------------------------------
// Sendable draft statuses
// ---------------------------------------------------------------------------

const SENDABLE_STATUSES: DraftStatus[] = [
  DraftStatus.pending,
  DraftStatus.approved,
  DraftStatus.edited,
];

// Statuses that indicate a draft is already in a terminal post-send state.
const TERMINAL_SENT_STATUSES: DraftStatus[] = [DraftStatus.auto_sent, DraftStatus.skipped];

// ---------------------------------------------------------------------------
// Options + result types
// ---------------------------------------------------------------------------

export interface SendDraftOptions {
  /** Target draft status after successful send (defaults to 'auto_sent'). */
  targetStatus?: DraftStatus;
  /** Hallucination context from the AI engine (optional — falls back to draft fields). */
  hallucinationContext?: HallucinationContext;
}

export type SendDraftResult =
  | { skipped: true; reason: 'suppression' | 'already_sent' }
  | { skipped: false; messageId: string };

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class SendOrchestrator {
  private readonly logger = new Logger(SendOrchestrator.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly suppression: SuppressionService,
    private readonly renderer: EmailRendererService,
    private readonly logRepo: EmailSendLogRepository,
    private readonly emailDomainService: EmailDomainService,
    private readonly config: ConfigService<Env, true>,
    @Inject(EMAIL_SENDER) private readonly globalSender: EmailSender,
    private readonly templateRenderer: TemplateRendererService,
  ) {}

  async sendDraft(draftId: string, opts: SendDraftOptions = {}): Promise<SendDraftResult> {
    // ── 1. Idempotency check ──────────────────────────────────────────────
    const existingLog = await this.logRepo.findByDraftId(draftId);
    if (existingLog) {
      // Check if draft is in a terminal state.
      const currentDraft = await this.prisma.draft.findUnique({
        where: { id: draftId },
        select: { status: true },
      });
      if (currentDraft && TERMINAL_SENT_STATUSES.includes(currentDraft.status)) {
        this.logger.log({ draftId }, 'Draft already sent — skipping (idempotent)');
        return { skipped: true, reason: 'already_sent' };
      }
    }

    // ── 2. Load draft + relations ─────────────────────────────────────────
    const draft = await this.prisma.draft.findUnique({
      where: { id: draftId },
      include: {
        trackedUser: true,
        project: {
          include: { setting: true },
        },
      },
    });

    if (!draft) {
      throw new Error(`SendOrchestrator: draft ${draftId} not found`);
    }

    const { trackedUser, project } = draft;
    const setting = project.setting ?? null;

    // ── 3. Status gate ────────────────────────────────────────────────────
    if (!SENDABLE_STATUSES.includes(draft.status)) {
      throw new Error(
        `SendOrchestrator: draft ${draftId} has status '${draft.status}' which is not sendable. ` +
          `Allowed: ${SENDABLE_STATUSES.join(', ')}`,
      );
    }

    // ── 4. Suppression gate ───────────────────────────────────────────────
    const email = trackedUser.email?.toLowerCase() ?? '';
    const isSuppressed = await this.suppression.isSuppressed(project.id, email);

    if (isSuppressed) {
      const now = DateTime.utc().toJSDate();
      await this.prisma.$transaction(async (tx) => {
        await tx.draft.update({
          where: { id: draftId },
          data: { status: 'skipped', skippedAt: now },
        });
      });
      this.logger.log(
        { draftId, email, projectId: project.id },
        'Draft skipped — email suppressed',
      );
      return { skipped: true, reason: 'suppression' };
    }

    // ── 5. Render (FAIL-CLOSED) ───────────────────────────────────────────
    const hallucinationContext: HallucinationContext = opts.hallucinationContext ?? {
      prompt: {},
      retrievedChunks: [],
      llmReasoning: draft.reasoning ?? '',
      confidenceScore: draft.confidence ?? 0,
    };

    // ── 5a. Template compile (FAIL-CLOSED — BEFORE any DB transaction) ────
    // compileDraft() throws TemplateCompileError synchronously (after async DB reads)
    // if the template cannot be resolved. This must happen before prisma.$transaction.
    let compiledHtml: string | undefined;
    let compiledText: string | undefined;
    try {
      const compiled = await this.templateRenderer.compileDraft(draft);
      if (compiled) {
        compiledHtml = compiled.html;
        compiledText = compiled.text;
      }
    } catch (err) {
      if (err instanceof TemplateCompileError) {
        // Surface as a renderer-level error — no DB writes have occurred.
        throw err;
      }
      throw err;
    }

    // Resolve From: address from the Domain row before rendering.
    const fromAddress = await this.resolveFromAddress(project.id);

    const { message } = this.renderer.render({
      draft,
      trackedUser,
      project,
      setting,
      hallucinationContext,
      fromAddress,
      compiledHtml,
      compiledText,
    });

    // ── 6. Always use global PostmarkEmailSender ──────────────────────────
    // SMTP credentials removed in migration 0013; per-project SMTP transport deleted.
    const sender: EmailSender = this.globalSender;

    // ── 7. Open transaction: log first, flip status second ────────────────
    const targetStatus = opts.targetStatus ?? DraftStatus.auto_sent;
    const now = DateTime.utc().toJSDate();
    const priorStatus = draft.status;

    let logId: string;
    await this.prisma.$transaction(async (tx) => {
      const log = await this.logRepo.createWithinTransaction(tx, {
        draftId,
        projectId: project.id,
        trackedUserId: trackedUser.id,
        toEmail: email,
        status: 'sent',
        prompt: hallucinationContext.prompt,
        retrievedChunks: hallucinationContext.retrievedChunks,
        llmReasoning: hallucinationContext.llmReasoning,
        confidenceScore: hallucinationContext.confidenceScore,
        sentAt: now,
      });
      logId = log.id;

      await tx.draft.update({
        where: { id: draftId },
        data: { status: targetStatus, sentAt: now },
      });
    });

    // ── 8. Network send (with compensation on failure) ────────────────────
    let sendResult: { messageId: string };
    try {
      sendResult = await sender.send(message);
    } catch (err) {
      this.logger.error({ draftId, err }, 'Email send failed — running compensation');

      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.emailSendLog.delete({ where: { id: logId! } });
          await tx.draft.update({
            where: { id: draftId },
            data: { status: priorStatus, sentAt: null },
          });
        });
      } catch (compensationErr) {
        this.logger.error(
          { draftId, compensationErr },
          'Compensation transaction failed — manual intervention may be required',
        );
      }

      throw err;
    }

    // ── 9. Persist provider message ID (best-effort, non-retryable) ──────
    try {
      await this.logRepo.updateProviderMessageId(logId!, sendResult.messageId);
    } catch (updateErr) {
      this.logger.warn(
        { draftId, logId: logId!, messageId: sendResult.messageId, updateErr },
        'Failed to persist providerMessageId on EmailSendLog — email was sent; send is NOT retried',
      );
    }

    this.logger.log({ draftId, messageId: sendResult.messageId }, 'Email sent successfully');
    return { skipped: false, messageId: sendResult.messageId };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Resolves the From: address for the given project from its Domain row.
   *
   * - dkimVerified → hello@<domain.name>  (production path — unchanged)
   * - not verified → hello+<slug>@<EMAIL_TRIAL_PARENT_DOMAIN>  (trial path via plus-addressing)
   * - no domain    → throws (draft should not have been queued without a domain)
   */
  private async resolveFromAddress(projectId: string): Promise<string> {
    const domain = await this.emailDomainService.getDomainForProject(projectId);

    if (!domain) {
      throw new Error(
        `SendOrchestrator: no Domain registered for project ${projectId} — cannot resolve From: address`,
      );
    }

    if (domain.dkimVerified) {
      const localpart = 'hello';
      return `${localpart}@${domain.name}`;
    }

    // Trial path: parent domain + plus-addressing for tenant isolation (RFC 5321).
    const parentDomain = this.config.get('EMAIL_TRIAL_PARENT_DOMAIN', { infer: true });
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { name: true },
    });
    const slug = project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
    return `hello+${slug}@${parentDomain}`;
  }
}
