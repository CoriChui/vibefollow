/**
 * EmailRendererService takes a Draft and produces a fully-formed HTML/text email
 * with unsubscribe footer and RFC 8058 List-Unsubscribe headers.
 *
 * As of feature 07, the input may include precompiled `compiledHtml`/`compiledText`
 * (produced upstream by TemplateRendererService.compileDraft when the
 * EMAIL_RENDERER_USE_TEMPLATES flag is on AND the project has a default Template).
 * When present, these override the legacy `draft.bodyHtml`/`draft.bodyText` path.
 * The renderer's FAIL-CLOSED contract is unchanged — it throws EmailRendererError
 * BEFORE any DB transaction if the unsubscribe URL builder fails.
 *
 * Responsibilities:
 *  1. Builds List-Unsubscribe + List-Unsubscribe-Post (RFC 8058) headers.
 *  2. Appends an unsubscribe footer to both html and text bodies.
 *  3. Passes through the hallucination context (prompt, retrievedChunks,
 *     llmReasoning, confidenceScore) to the orchestrator for logging; this
 *     data is NOT included in the email itself.
 *
 * FAIL-CLOSED invariant:
 *  If buildUnsubscribeUrl() throws or returns a falsy value, EmailRendererError
 *  is thrown BEFORE the orchestrator opens any database transaction. Sending
 *  an email without an unsubscribe mechanism is never acceptable.
 *
 * HTML escaping:
 *  Tiny inline escapeHtml implementation — no additional dependency.
 *
 * Strip HTML:
 *  Tiny inline stripHtml that removes tags and normalises whitespace —
 *  no additional dependency.
 */

import { Injectable } from '@nestjs/common';
import type { Draft, TrackedUser, Project, Setting } from '@prisma/client';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';
import type { EmailMessage } from './email-sender.port.js';

// ---------------------------------------------------------------------------
// Domain error
// ---------------------------------------------------------------------------

export class EmailRendererError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailRendererError';
  }
}

// ---------------------------------------------------------------------------
// Hallucination context (what gets persisted to EmailSendLog)
// ---------------------------------------------------------------------------

export interface HallucinationContext {
  prompt: Record<string, unknown>;
  retrievedChunks: unknown[];
  llmReasoning: string;
  confidenceScore: number;
}

// ---------------------------------------------------------------------------
// Render input
// ---------------------------------------------------------------------------

export interface RenderInput {
  draft: Draft;
  trackedUser: TrackedUser;
  project: Project;
  setting: Setting | null;
  hallucinationContext: HallucinationContext;
  /**
   * Resolved From: address for this project's domain.
   * Determined by the caller (SendOrchestrator) from the Domain row:
   *   - dkimVerified → hello@<domain.name>
   *   - trial period → hello+<slug>@<EMAIL_TRIAL_PARENT_DOMAIN>
   * Must be non-empty; renderer will throw EmailRendererError if empty.
   */
  fromAddress: string;
  /**
   * Pre-compiled HTML body produced by TemplateRendererService.
   * When provided, takes precedence over draft.bodyHtml / draft.bodyText.
   * All other behaviour (unsubscribe footer, RFC 8058 headers, etc.) is unchanged.
   */
  compiledHtml?: string;
  /**
   * Pre-compiled plain-text body produced by TemplateRendererService.
   * When provided alongside compiledHtml, takes precedence over draft.bodyText.
   */
  compiledText?: string;
}

// ---------------------------------------------------------------------------
// Render output
// ---------------------------------------------------------------------------

export interface RenderedEmail {
  message: EmailMessage;
  hallucinationContext: HallucinationContext;
}

// ---------------------------------------------------------------------------
// Tiny inline HTML utilities (no extra deps)
// ---------------------------------------------------------------------------

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtml(html: string): string {
  // Remove all HTML tags, then normalise whitespace.
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class EmailRendererService {
  constructor(private readonly unsubscribeTokenService: UnsubscribeTokenService) {}

  render(input: RenderInput): RenderedEmail {
    const {
      draft,
      trackedUser,
      project,
      setting,
      hallucinationContext,
      fromAddress,
      compiledHtml,
      compiledText,
    } = input;

    // ── subject ────────────────────────────────────────────────────────────
    if (!draft.subject) {
      throw new EmailRendererError(
        `EmailRendererService: draft ${draft.id} has no subject — cannot render email`,
      );
    }

    // ── unsubscribe URL (FAIL-CLOSED) ──────────────────────────────────────
    let unsubscribeUrl: string;
    try {
      unsubscribeUrl = this.unsubscribeTokenService.buildUnsubscribeUrl({
        projectId: project.id,
        email: trackedUser.email?.toLowerCase() ?? '',
        draftId: draft.id,
        iat: Date.now(),
      });
    } catch (err) {
      throw new EmailRendererError(
        `EmailRendererService: buildUnsubscribeUrl threw for draft ${draft.id}: ${String(err)}`,
      );
    }

    if (!unsubscribeUrl) {
      throw new EmailRendererError(
        `EmailRendererService: buildUnsubscribeUrl returned an empty URL for draft ${draft.id}`,
      );
    }

    // ── body (html + text) ─────────────────────────────────────────────────
    // compiledHtml/compiledText (from TemplateRendererService) take precedence when present.
    const rawHtml = compiledHtml ?? draft.bodyHtml ?? `<p>${escapeHtml(draft.bodyText ?? '')}</p>`;
    const rawText = compiledText ?? draft.bodyText ?? stripHtml(draft.bodyHtml ?? '');

    // Footer
    const htmlFooter = `<p style="color:#888;font-size:12px;margin-top:24px">Don't want these? <a href="${unsubscribeUrl}">Unsubscribe</a></p>`;
    const textFooter = `\n\n--\nDon't want these? Unsubscribe: ${unsubscribeUrl}\n`;

    const html = `${rawHtml}${htmlFooter}`;
    const text = `${rawText}${textFooter}`;

    // ── RFC 8058 headers ───────────────────────────────────────────────────
    const headers: Record<string, string> = {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };

    // ── from address ───────────────────────────────────────────────────────
    // Provided by the orchestrator from the Domain row (dkimVerified or transient path).
    const from = fromAddress;
    if (!from) {
      throw new EmailRendererError(
        `EmailRendererService: fromAddress is empty for draft ${draft.id} — cannot render email`,
      );
    }

    // ── metadata for deliverability webhook routing + idempotency ──────────
    // `idempotencyKey` is used by send-orchestrator's recovery path: on an
    // ambiguous Postmark error (network timeout, 5xx) we deliberately do NOT
    // compensate, since the message may have been delivered. A reconciliation
    // job can query the Postmark Messages API for this key to confirm-or-resend
    // without risking a duplicate send.
    const metadata: Record<string, string> = {
      projectId: project.id,
      idempotencyKey: `draft-${draft.id}`,
    };

    const message: EmailMessage = {
      to: trackedUser.email?.toLowerCase() ?? '',
      from,
      replyTo: setting?.replyTo ?? undefined,
      subject: draft.subject,
      html,
      text,
      headers,
      metadata,
    };

    return { message, hallucinationContext };
  }
}
