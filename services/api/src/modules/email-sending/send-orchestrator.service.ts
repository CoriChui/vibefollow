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
import { EMAIL_SENDER, type EmailSender, type EmailMessage } from './email-sender.port.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { TemplateRendererService } from '../templates/template-renderer.service.js';
import { TemplateCompileError } from '../templates/template-compile-error.js';
import type { FooterData } from '../templates/components/mjml-composer.service.js';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';
import { ReplyDraftSendForbiddenError } from './reply-draft-send-forbidden.error.js';
import { resolveReplyToAlias } from './reply-to-alias.util.js';
import { resolveFromAddress } from './resolve-from-address.js';
import {
  PostmarkClientError,
  PostmarkInactiveRecipientError,
  PostmarkAuthError,
  PostmarkNetworkError,
  PostmarkServerError,
} from '../email-domains/clients/postmark-error.js';

/**
 * Decides whether a send error means "the email definitely was NOT delivered"
 * (compensate + retry-safe) vs "the email may have been delivered" (do NOT
 * compensate, to avoid sending the same message twice).
 *
 * Definite-not-delivered: 4xx from Postmark, auth failures, inactive recipient
 * — all return BEFORE the message hit Postmark's queue.
 *
 * Ambiguous: network timeouts and 5xx — Postmark may have queued the message
 * before the response was lost. The receiver could already have it.
 */
function isDefiniteSendRejection(err: unknown): boolean {
  return (
    err instanceof PostmarkClientError ||
    err instanceof PostmarkAuthError ||
    err instanceof PostmarkInactiveRecipientError
  );
}

function isAmbiguousSendError(err: unknown): boolean {
  return err instanceof PostmarkServerError || err instanceof PostmarkNetworkError;
}

/**
 * Maps a definite-rejection error to a short machine code persisted on
 * Draft.lastSendFailureCode. The frontend renders these as user-visible
 * hints on the queue's cluster recipient row, so codes must be stable and
 * mappable client-side. Keep this list narrow — when in doubt, return
 * `provider_rejected` rather than inventing a new code.
 */
function rejectionCodeFor(err: unknown): string {
  if (err instanceof PostmarkInactiveRecipientError) return 'inactive_recipient';
  if (err instanceof PostmarkAuthError) return 'provider_auth';
  if (err instanceof PostmarkClientError) return 'provider_rejected';
  return 'provider_rejected';
}

// ---------------------------------------------------------------------------
// Tiny inline HTML escaper (no extra deps — mirrors email-renderer pattern)
// ---------------------------------------------------------------------------

function escapeHtmlInline(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------------------------------------------------------------------------
// A/B subject-line variant picker (Phase 4 #2)
// ---------------------------------------------------------------------------

/**
 * Deterministic per-draft A/B subject variant pick. When the draft has
 * a `subjectAlt` (Growing+ founder), hash the draft id and split 50/50
 * between primary (variant 'A') and alternative (variant 'B'). NULL
 * subjectAlt → always 'A' (returned variant is `null` so analytics
 * doesn't attribute open rate to a non-existent test).
 *
 * Determinism is critical: a draft may be sent, retried, etc — the
 * variant picked must remain stable so the EmailSendLog.subjectVariant
 * matches the subject that actually went out.
 */
function pickSubjectVariant(draft: {
  id: string;
  subject: string | null;
  subjectAlt: string | null;
}): { effectiveSubject: string | null; subjectVariant: 'A' | 'B' | null } {
  if (!draft.subjectAlt) {
    return { effectiveSubject: draft.subject, subjectVariant: null };
  }
  // Hash UUID by summing the byte values — cheap, sufficient for 50/50.
  let h = 0;
  for (let i = 0; i < draft.id.length; i++) h = (h + draft.id.charCodeAt(i)) >>> 0;
  const isB = h % 2 === 1;
  return isB
    ? { effectiveSubject: draft.subjectAlt, subjectVariant: 'B' }
    : { effectiveSubject: draft.subject, subjectVariant: 'A' };
}

// ---------------------------------------------------------------------------
// Opener audit extraction (REQ-101 cohort plan §3.8)
// ---------------------------------------------------------------------------

interface OpenerAuditFields {
  openerPrompt: string | null;
  openerCompletion: string | null;
  openerConfidence: number | null;
  mergeTagContext: Record<string, unknown> | null;
}

/**
 * Pulls the per-recipient opener audit + merge-tag context off a Draft's
 * `openerContext` JSON column for write-through into `email_send_logs`.
 *
 * Shape (set by CohortOrchestrator.materializeDraft):
 *   { opener: { prompt, completion, confidence } | null, mergeTags: { ... } }
 *
 * - `cohort_with_opener`: `opener` is the Haiku call's audit triple.
 * - `cohort_only`: `opener` is `null` (the three opener_* columns stay NULL).
 * - per-user / reply-draft / legacy: `openerContext` is `null` → all four
 *   returned fields are `null`.
 *
 * Returns `null` for any field that's missing or wrong-shaped — we never
 * raise here. A malformed audit row is a worse outcome than missing fields:
 * the send must still complete.
 */
function extractOpenerAuditFields(rawContext: unknown): OpenerAuditFields {
  const empty: OpenerAuditFields = {
    openerPrompt: null,
    openerCompletion: null,
    openerConfidence: null,
    mergeTagContext: null,
  };
  if (rawContext == null || typeof rawContext !== 'object') return empty;
  const ctx = rawContext as Record<string, unknown>;

  const opener = ctx['opener'];
  const openerObj =
    opener != null && typeof opener === 'object' ? (opener as Record<string, unknown>) : null;
  const openerPrompt =
    openerObj && typeof openerObj['prompt'] === 'string' ? openerObj['prompt'] : null;
  const openerCompletion =
    openerObj && typeof openerObj['completion'] === 'string' ? openerObj['completion'] : null;
  const openerConfidence =
    openerObj && typeof openerObj['confidence'] === 'number' ? openerObj['confidence'] : null;

  const mergeTags = ctx['mergeTags'];
  const mergeTagContext =
    mergeTags != null && typeof mergeTags === 'object'
      ? (mergeTags as Record<string, unknown>)
      : null;

  return { openerPrompt, openerCompletion, openerConfidence, mergeTagContext };
}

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

/**
 * Pull the recipient's first name out of the TrackedUser traits for the
 * greeting component. Prefers an explicit `first_name` trait (set by ingest
 * and CSV import — see cohort-actions.service.ts); otherwise takes the first
 * whitespace-delimited token of a `name`/`display_name` trait (same split
 * the stripe event mapper + onboarding-starter use). Returns null when no
 * usable name is present so the renderer keeps its "there" fallback.
 */
function deriveRecipientFirstName(traits: Record<string, unknown>): string | null {
  const explicit = traits['first_name'];
  if (typeof explicit === 'string' && explicit.trim().length > 0) {
    return explicit.trim();
  }
  for (const key of ['name', 'display_name', 'full_name']) {
    const value = traits[key];
    if (typeof value === 'string') {
      const first = value.trim().split(/\s+/)[0];
      if (first) return first;
    }
  }
  return null;
}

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
    private readonly unsubscribeTokenService: UnsubscribeTokenService,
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
    //
    // Hallucination-log context (REQ-101). When the caller passes an explicit
    // context, use it verbatim. Otherwise we build one — denormalized from the
    // originating CohortDraft when the draft was materialized via the cohort
    // path, falling back to the draft's own reasoning/confidence with empty
    // prompt/retrievals for legacy per-user-mode drafts.
    //
    // This denormalization is the Phase-4a audit-durability fix: the values
    // get copied INTO email_send_logs inside the same transaction as the
    // pending → auto_sent flip, so even after cohort_drafts cleanup removes
    // the source row, the per-send audit row retains full provenance.
    let hallucinationContext: HallucinationContext;
    if (opts.hallucinationContext) {
      hallucinationContext = opts.hallucinationContext;
    } else if (draft.cohortDraftId) {
      const cohort = await this.prisma.cohortDraft.findUnique({
        where: { id: draft.cohortDraftId },
        select: { prompt: true, retrievedChunks: true, reasoning: true, confidence: true },
      });
      hallucinationContext = {
        prompt: (cohort?.prompt as Record<string, unknown>) ?? {},
        retrievedChunks: (cohort?.retrievedChunks as unknown[]) ?? [],
        llmReasoning: cohort?.reasoning ?? draft.reasoning ?? '',
        confidenceScore: cohort?.confidence ?? draft.confidence ?? 0,
      };
    } else {
      // REQ-101 fix (2026-05-11): the per-user-mode default-context used to
      // be `prompt={}` + `retrievedChunks=[]` because the deadline cron
      // doesn't pass an explicit hallucinationContext. We now persist both
      // fields on the Draft row at generation time (see DraftOrchestrator),
      // so the fallback reads them through instead of writing empty audit
      // values to email_send_logs. Legacy rows (pre-migration) still fall
      // back to `{}` / `[]` — the columns are nullable.
      hallucinationContext = {
        prompt: (draft.prompt as Record<string, unknown>) ?? {},
        retrievedChunks: (draft.retrievedChunks as unknown[]) ?? [],
        llmReasoning: draft.reasoning ?? '',
        confidenceScore: draft.confidence ?? 0,
      };
    }

    // ── 5a. Build the unsubscribe URL (FAIL-CLOSED) ───────────────────────
    // Built up-front so it can flow into BOTH the composed template footer
    // (via FooterData → ComponentComposerService.render) AND the RFC 8058
    // List-Unsubscribe header on the outbound message. Throwing here keeps
    // the FAIL-CLOSED contract: no DB transaction has opened yet.
    let unsubscribeUrl: string;
    try {
      unsubscribeUrl = this.unsubscribeTokenService.buildUnsubscribeUrl({
        projectId: project.id,
        email: trackedUser.email?.toLowerCase() ?? '',
        draftId: draft.id,
        iat: Date.now(),
      });
    } catch (err) {
      throw new Error(
        `SendOrchestrator: buildUnsubscribeUrl threw for draft ${draft.id}: ${String(err)}`,
      );
    }
    if (!unsubscribeUrl) {
      throw new Error(
        `SendOrchestrator: buildUnsubscribeUrl returned an empty URL for draft ${draft.id}`,
      );
    }

    // Query Setting for the footer fields. The new path (post-2026-05-28)
    // pulls brandLogoUrl/brandTagline/brandSocials/mailingAddress in addition
    // to the legacy avatar bytes so the unified renderBrandFooter helper has
    // everything it needs in one round-trip. recipientEmail comes from the
    // tracked user further below.
    const footerSetting = await this.prisma.setting.findUnique({
      where: { projectId: project.id },
      select: {
        avatarData: true,
        avatarUpdatedAt: true,
        brandLogoUrl: true,
        brandTagline: true,
        brandSocials: true,
        mailingAddress: true,
      },
    });

    const footerData: FooterData = {
      brandName: project.name,
      unsubscribeUrl,
      // recipientEmail is the marker that flips the MJML composer onto the
      // unified renderBrandFooter path. Lowercase to match what we send.
      recipientEmail: trackedUser.email?.toLowerCase() ?? '',
      brandLogoUrl: footerSetting?.brandLogoUrl ?? null,
      brandTagline: footerSetting?.brandTagline ?? null,
      brandSocials: (footerSetting?.brandSocials as FooterData['brandSocials']) ?? null,
      mailingAddress: footerSetting?.mailingAddress ?? null,
    };

    if (footerSetting?.avatarData && footerSetting.avatarUpdatedAt) {
      const publicBase = this.config.get('UNSUBSCRIBE_PUBLIC_URL_BASE', { infer: true });
      if (publicBase) {
        const v = footerSetting.avatarUpdatedAt.getTime();
        footerData.avatarUrl = `${publicBase}/api/projects/${project.id}/avatar?v=${v}`;
      }
    }

    // ── 5b. Template compile (FAIL-CLOSED — BEFORE any DB transaction) ────
    // compileDraft() throws TemplateCompileError synchronously (after async DB reads)
    // if the template cannot be resolved. This must happen before prisma.$transaction.
    // Derive the recipient's first name for the greeting component. The
    // canonical source is `traits.first_name` (set by ingest/import); fall
    // back to the first whitespace-delimited token of a `name`/`display_name`
    // trait. Null when none is available — the renderer keeps its "there"
    // fallback.
    const recipientFirstName = deriveRecipientFirstName(
      (trackedUser.traits ?? {}) as Record<string, unknown>,
    );

    let compiledHtml: string | undefined;
    let compiledText: string | undefined;
    try {
      const compiled = await this.templateRenderer.compileDraft(
        draft,
        footerData,
        recipientFirstName,
      );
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

    // ── A/B subject-line variant pick ────────────────────────────────────
    // When draft.subjectAlt is set (Growing+ founder), pick A or B
    // deterministically per draft so the split is even across the cohort
    // even though each draft is sent independently. Hash the draft.id and
    // mod 2: even → A (primary), odd → B (alt). NULL subjectAlt → always
    // A with no variant tracking.
    const { effectiveSubject, subjectVariant } = pickSubjectVariant(draft);

    const { message } = this.renderer.render({
      draft,
      trackedUser,
      project,
      setting,
      hallucinationContext,
      fromAddress,
      compiledHtml,
      compiledText,
      unsubscribeUrl,
      subjectOverride:
        effectiveSubject != null && effectiveSubject !== draft.subject
          ? effectiveSubject
          : undefined,
    });

    // ── 6. Always use global PostmarkEmailSender ──────────────────────────
    // SMTP credentials removed in migration 0013; per-project SMTP transport deleted.
    const sender: EmailSender = this.globalSender;

    // ── 7. Open transaction: log first, flip status second ────────────────
    const targetStatus = opts.targetStatus ?? DraftStatus.auto_sent;
    const now = DateTime.utc().toJSDate();
    const priorStatus = draft.status;

    // REQ-101 per-recipient opener audit (cohort plan §3.8). Read the
    // captured opener prompt/completion/confidence + merge-tag context off
    // the Draft so they get copied into email_send_logs in the same
    // transaction as the status flip. `openerContext` is NULL for legacy
    // rows + reply-draft sends + drafts created via the per-user path; in
    // those cases the four new audit columns stay NULL (the negative case
    // in the cohort_only spec).
    const openerAuditFields = extractOpenerAuditFields(draft.openerContext);

    let logId: string;
    await this.prisma.$transaction(async (tx) => {
      const log = await this.logRepo.createWithinTransaction(tx, {
        draftId,
        replyDraftId: null,
        projectId: project.id,
        trackedUserId: trackedUser.id,
        toEmail: email,
        status: 'sent',
        prompt: hallucinationContext.prompt,
        retrievedChunks: hallucinationContext.retrievedChunks,
        llmReasoning: hallucinationContext.llmReasoning,
        confidenceScore: hallucinationContext.confidenceScore,
        sentAt: now,
        openerPrompt: openerAuditFields.openerPrompt,
        openerCompletion: openerAuditFields.openerCompletion,
        openerConfidence: openerAuditFields.openerConfidence,
        mergeTagContext: openerAuditFields.mergeTagContext,
        subjectVariant,
      });
      logId = log.id;

      await tx.draft.update({
        where: { id: draftId },
        data: {
          status: targetStatus,
          sentAt: now,
          // Successful send clears any prior provider-rejection record so
          // a retried-then-succeeded draft doesn't carry stale failure
          // info into terminal state.
          lastSendFailureCode: null,
          lastSendFailureAt: null,
        },
      });
    });

    // ── 8. Network send (with selective compensation on failure) ─────────
    //
    // Two flavours of failure:
    //   - Definite reject  (4xx, auth, inactive-recipient): the message did
    //     NOT hit Postmark's queue. Compensate + revert draft so the deadline
    //     scheduler can retry, OR the founder can edit the draft.
    //   - Ambiguous        (5xx, network timeout): the message MAY have been
    //     delivered before the response was lost. We do NOT compensate —
    //     compensating would clear the EmailSendLog and let the next deadline
    //     tick re-send, which is the duplicate-email path. Instead we leave
    //     the log in place with providerMessageId=null so a reconciliation
    //     job can query Postmark by `metadata.idempotencyKey = draft-${id}`
    //     to confirm-or-retry. The draft remains at its target status
    //     (auto_sent), so the next tick treats it as already-sent and skips.
    //
    // Either way we still throw — callers (deadline processor, founder
    // approve flow) decide what to surface.
    let sendResult: { messageId: string };
    try {
      sendResult = await sender.send(message);
    } catch (err) {
      if (isDefiniteSendRejection(err)) {
        this.logger.error({ draftId, err }, 'Email send rejected by Postmark — compensating');
        const failureCode = rejectionCodeFor(err);
        const failureAt = DateTime.utc().toJSDate();
        try {
          await this.prisma.$transaction(async (tx) => {
            await tx.emailSendLog.delete({ where: { id: logId! } });
            await tx.draft.update({
              where: { id: draftId },
              data: {
                status: priorStatus,
                sentAt: null,
                // Persist the rejection code so the queue UI can render
                // "rejected by provider" / "recipient inactive" inline on
                // the next list-drafts response. Cleared on later success.
                lastSendFailureCode: failureCode,
                lastSendFailureAt: failureAt,
              },
            });
          });
        } catch (compensationErr) {
          this.logger.error(
            { draftId, compensationErr },
            'Compensation transaction failed — manual intervention may be required',
          );
        }
      } else if (isAmbiguousSendError(err)) {
        // Leave the EmailSendLog and draft.status=auto_sent in place so the
        // deadline scheduler does not re-send. Reconciliation owns recovery.
        this.logger.warn(
          { draftId, logId: logId!, err: String(err) },
          'Postmark send ambiguous (network/5xx) — log kept; reconciliation owns retry',
        );
      } else {
        // Unknown error class — be conservative and treat as ambiguous (skip
        // compensation). A duplicate is worse than a missed retry.
        this.logger.error(
          { draftId, logId: logId!, err: String(err) },
          'Unknown send error — log kept; manual reconciliation required',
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
  // Reply-draft send path (REQ-072)
  // ---------------------------------------------------------------------------

  /**
   * Sends a founder-approved ReplyDraft as a threaded email reply.
   *
   * REQ-072 GUARD: rejects unless a matching AgentAction exists with
   *   toolName='af_approve_reply_draft', status='executed',
   *   afterState.replyDraftId === replyDraftId.
   *
   * Flow:
   *  1. REQ-072 guard.
   *  2. Load ReplyDraft + parent Reply.
   *  3. Build outbound EmailMessage with In-Reply-To + References headers.
   *  4. Open $transaction: create EmailSendLog (replyDraftId set) + update ReplyDraft.status.
   *  5. Send via global PostmarkEmailSender.
   *  6. Persist providerMessageId best-effort.
   *  7. Return { providerMessageId, emailSendLogId }.
   */
  async sendReplyDraft(
    replyDraftId: string,
    opts: { agentActionId: string },
  ): Promise<{ providerMessageId: string; emailSendLogId: string }> {
    // ── 1. REQ-072 guard ──────────────────────────────────────────────────
    const matching = await this.prisma.agentAction.findFirst({
      where: {
        id: opts.agentActionId,
        toolName: 'af_approve_reply_draft',
        status: 'executed',
        afterState: {
          path: ['replyDraftId'],
          equals: replyDraftId,
        },
      },
    });

    if (!matching) {
      throw new ReplyDraftSendForbiddenError(
        `REQ-072: no matching af_approve_reply_draft AgentAction (id=${opts.agentActionId}) ` +
          `with status=executed and afterState.replyDraftId=${replyDraftId}`,
      );
    }

    // ── 2. Load ReplyDraft + parent Reply ─────────────────────────────────
    const replyDraft = await this.prisma.replyDraft.findUnique({
      where: { id: replyDraftId },
      include: {
        reply: {
          select: {
            id: true,
            projectId: true,
            trackedUserId: true,
            fromEmail: true,
            subject: true,
            providerMessageId: true,
            references: true,
          },
        },
        project: {
          include: { setting: true },
        },
      },
    });

    if (!replyDraft) {
      throw new Error(`SendOrchestrator: ReplyDraft ${replyDraftId} not found`);
    }

    const { reply } = replyDraft;
    const project = replyDraft.project;
    const toEmail = reply.fromEmail.toLowerCase();

    // ── 3. Build outbound message ─────────────────────────────────────────
    const fromAddress = await this.resolveFromAddress(project.id);

    // Subject: prefix "Re: " idempotently
    const originalSubject = reply.subject ?? '';
    const subject = originalSubject.toLowerCase().startsWith('re:')
      ? originalSubject
      : `Re: ${originalSubject}`;

    // Body: use bodyHtml if available, else wrap bodyText in a plain <p>
    const bodyText = replyDraft.bodyText;
    const bodyHtml = replyDraft.bodyHtml ?? null;
    const html = bodyHtml ?? `<p>${escapeHtmlInline(bodyText)}</p>`;
    const text = bodyText;

    // Threading headers
    const threadingHeaders: Record<string, string> = {};
    if (reply.providerMessageId) {
      threadingHeaders['In-Reply-To'] = `<${reply.providerMessageId}>`;
      // Append to References chain if it exists, otherwise seed it
      const existingRefs = reply.references ? reply.references.trim() : '';
      const newRef = `<${reply.providerMessageId}>`;
      threadingHeaders['References'] = existingRefs ? `${existingRefs} ${newRef}` : newRef;
    }

    const message: EmailMessage = {
      to: toEmail,
      from: fromAddress,
      replyTo: resolveReplyToAlias(this.config, project.id, project.setting?.replyTo),
      subject,
      html,
      text,
      headers: threadingHeaders,
      // triggerRule:'reply' routes this 1:1 conversational mail through
      // Postmark's transactional `outbound` stream instead of the
      // broadcast pool. Without this metadata the stream selector
      // defaults to broadcast, which is wrong for reply sends. See
      // docs/deliverability-tier-1-2026-05-27.md.
      metadata: { projectId: project.id, replyDraftId, triggerRule: 'reply' },
    };

    // Load trackedUser for EmailSendLog
    const trackedUser = await this.prisma.trackedUser.findUnique({
      where: { id: reply.trackedUserId },
      select: { id: true },
    });
    if (!trackedUser) {
      throw new Error(`SendOrchestrator: TrackedUser ${reply.trackedUserId} not found`);
    }

    // ── 4. Transaction: log first, flip ReplyDraft.status ─────────────────
    const now = DateTime.utc().toJSDate();
    const hallucinationContext: HallucinationContext = {
      prompt: { replyDraftId, agentActionId: opts.agentActionId },
      retrievedChunks: [],
      llmReasoning: 'Founder-approved reply draft',
      confidenceScore: 1.0,
    };

    let logId: string;
    await this.prisma.$transaction(async (tx) => {
      const log = await this.logRepo.createWithinTransaction(tx, {
        draftId: null,
        replyDraftId,
        projectId: project.id,
        trackedUserId: trackedUser.id,
        toEmail,
        status: 'sent',
        prompt: hallucinationContext.prompt,
        retrievedChunks: hallucinationContext.retrievedChunks,
        llmReasoning: hallucinationContext.llmReasoning,
        confidenceScore: hallucinationContext.confidenceScore,
        sentAt: now,
      });
      logId = log.id;

      await tx.replyDraft.update({
        where: { id: replyDraftId },
        data: { status: 'approved', approvedAt: now },
      });
    });

    // ── 5. Network send (selective compensation, see sendDraft for rationale) ─
    let sendResult: { messageId: string };
    try {
      sendResult = await this.globalSender.send(message);
    } catch (err) {
      if (isDefiniteSendRejection(err)) {
        this.logger.error(
          { replyDraftId, err },
          'ReplyDraft send rejected by Postmark — compensating',
        );
        try {
          await this.prisma.$transaction(async (tx) => {
            await tx.emailSendLog.delete({ where: { id: logId! } });
            await tx.replyDraft.update({
              where: { id: replyDraftId },
              data: { status: 'pending', approvedAt: null },
            });
          });
        } catch (compensationErr) {
          this.logger.error(
            { replyDraftId, compensationErr },
            'ReplyDraft compensation failed — manual intervention required',
          );
        }
      } else {
        // Ambiguous (network / 5xx) or unknown — keep the log + approved status
        // so a duplicate send is impossible. Reconciliation owns recovery.
        this.logger.warn(
          { replyDraftId, logId: logId!, err: String(err) },
          'ReplyDraft send ambiguous — log kept; reconciliation owns retry',
        );
      }
      throw err;
    }

    // ── 6. Persist providerMessageId (best-effort) ────────────────────────
    try {
      await this.logRepo.updateProviderMessageId(logId!, sendResult.messageId);
    } catch (updateErr) {
      this.logger.warn(
        { replyDraftId, logId: logId!, messageId: sendResult.messageId, updateErr },
        'Failed to persist providerMessageId for ReplyDraft send — email was sent',
      );
    }

    this.logger.log(
      { replyDraftId, messageId: sendResult.messageId },
      'ReplyDraft email sent successfully',
    );
    return { providerMessageId: sendResult.messageId, emailSendLogId: logId! };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Resolves the From: address for the given project from its Domain row +
   * Setting.fromLocalPart (default 'hello').
   *
   * - dkimVerified → <localPart>@<domain.name>     (production)
   * - not verified → <localPart>@<TRIAL_PARENT>    (trial on the shared parent)
   * - no domain    → throws (draft should not have been queued without a domain)
   *
   * The trial path used to plus-address the slug (`<localPart>+<slug>@…`) for
   * a tenant-eyeball aid in Postmark logs, but the founder-facing address
   * looked noisy ("kaon+startclaw@…") and the slug was redundant with the
   * project_id metadata header already set on every send. Inbound replies
   * route through a separate Postmark inbound alias keyed by projectId
   * (`reply-to-alias.util.ts`), so dropping the slug doesn't affect routing.
   */
  private async resolveFromAddress(projectId: string): Promise<string> {
    const domain = await this.emailDomainService.getDomainForProject(projectId);

    if (!domain) {
      throw new Error(
        `SendOrchestrator: no Domain registered for project ${projectId} — cannot resolve From: address`,
      );
    }

    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
      select: { fromLocalPart: true },
    });
    const localpart = setting?.fromLocalPart ?? 'hello';

    return resolveFromAddress({
      localpart,
      domainName: domain.name,
      dkimVerified: domain.dkimVerified,
      trialParentDomain: this.config.get('EMAIL_TRIAL_PARENT_DOMAIN', { infer: true }),
    });
  }
}
