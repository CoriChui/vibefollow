/**
 * EmailRendererService assembles the final outbound `EmailMessage` from a
 * Draft + a precompiled body + the unsubscribe URL the caller already
 * built.
 *
 * As of the v2 component pipeline, the unsubscribe URL is built upstream
 * by SendOrchestrator and passed in. The composer's Footer component
 * already renders the unsubscribe link inline in `compiledHtml`, so this
 * service no longer appends a second footer — it only:
 *
 *  1. Builds List-Unsubscribe + List-Unsubscribe-Post (RFC 8058) headers
 *     using the supplied URL.
 *  2. Falls back to a tiny appended footer ONLY when the caller has not
 *     produced compiled HTML (legacy `draft.bodyHtml` / `draft.bodyText`
 *     code path — kept for non-template sends).
 *  3. Passes hallucination context through to the orchestrator for
 *     logging; this data is NOT included in the email itself.
 *
 * FAIL-CLOSED invariant:
 *  If `unsubscribeUrl` is missing/empty, EmailRendererError is thrown
 *  BEFORE the orchestrator opens any database transaction. Sending an
 *  email without an unsubscribe mechanism is never acceptable.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Draft, TrackedUser, Project, Setting } from '@prisma/client';
import type { Env } from '@ai-revenue-manager/shared';
import type { EmailMessage } from './email-sender.port.js';
import { resolveReplyToAlias } from './reply-to-alias.util.js';
import { renderBrandFooter, type BrandSocials } from './render-brand-footer.js';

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
   *   - trial period → hello@<EMAIL_TRIAL_PARENT_DOMAIN>
   * Must be non-empty; renderer will throw EmailRendererError if empty.
   */
  fromAddress: string;
  /**
   * Pre-compiled HTML body produced by TemplateRendererService. When
   * provided, takes precedence over draft.bodyHtml / draft.bodyText AND
   * is assumed to already contain the composed Footer component (with
   * the unsubscribe link inlined) — this service won't append a second
   * footer to it.
   */
  compiledHtml?: string;
  /**
   * Pre-compiled plain-text body produced by TemplateRendererService.
   * When provided alongside compiledHtml, takes precedence over
   * draft.bodyText AND is treated as already containing the footer text.
   */
  compiledText?: string;
  /**
   * Unsubscribe URL built by the caller (SendOrchestrator /
   * ReplySendOrchestrator / TestEmailService) via UnsubscribeTokenService.
   * Used for the List-Unsubscribe headers and — only when no compiled
   * body is provided — for the appended legacy footer.
   */
  unsubscribeUrl: string;
  /**
   * A/B subject-line variant override. When set, replaces `draft.subject`
   * for the rendered message — used by SendOrchestrator to pick between
   * draft.subject (variant A) and draft.subjectAlt (variant B). The draft
   * row itself is not mutated; only the outbound message uses the override.
   */
  subjectOverride?: string;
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
  private readonly logger = new Logger(EmailRendererService.name);

  constructor(private readonly config: ConfigService<Env>) {}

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
      unsubscribeUrl,
      subjectOverride,
    } = input;

    // ── subject (A/B variant override wins over draft.subject when set) ────
    const subject = subjectOverride ?? draft.subject;
    if (!subject) {
      throw new EmailRendererError(
        `EmailRendererService: draft ${draft.id} has no subject — cannot render email`,
      );
    }

    // ── unsubscribe URL (FAIL-CLOSED) ──────────────────────────────────────
    if (!unsubscribeUrl) {
      throw new EmailRendererError(
        `EmailRendererService: unsubscribeUrl is missing for draft ${draft.id}`,
      );
    }

    // ── body (html + text) ─────────────────────────────────────────────────
    // When compiledHtml/compiledText are present, they came from the v2
    // component pipeline and already contain the rendered Footer component
    // (unsubscribe link, brand name, etc.). When they're absent the legacy
    // draft.bodyHtml/draft.bodyText path applies — we still append a tiny
    // text footer there so the email is RFC-compliant in both branches.
    const usingCompiled = compiledHtml !== undefined || compiledText !== undefined;
    const rawHtml = compiledHtml ?? draft.bodyHtml ?? `<p>${escapeHtml(draft.bodyText ?? '')}</p>`;
    const rawText = compiledText ?? draft.bodyText ?? stripHtml(draft.bodyHtml ?? '');

    // Footer assembly. When `usingCompiled` is true the v2 template
    // pipeline already rendered a Footer component inline — don't double-
    // up. Otherwise we render the shared brand footer that includes
    // logo/tagline/socials/address/recipient+unsubscribe.
    //
    // Defence in depth: if `renderBrandFooter` throws for any reason
    // (shouldn't — it's pure + null-safe — but Setting carries founder-
    // typed data) we fall back to the previous 1-liner so a footer-render
    // error never blocks the send. The unsubscribe + recipient row in
    // that fallback is still RFC 8058 compliant.
    let htmlFooter = '';
    let textFooter = '';
    if (!usingCompiled) {
      try {
        const recipientEmail = trackedUser.email?.toLowerCase() ?? '';
        const rendered = renderBrandFooter({
          brandLogoUrl: setting?.brandLogoUrl ?? null,
          brandTagline: setting?.brandTagline ?? null,
          brandSocials: (setting?.brandSocials as BrandSocials | null) ?? null,
          mailingAddress: setting?.mailingAddress ?? null,
          recipientEmail,
          unsubscribeUrl,
          brandName: project.name,
        });
        htmlFooter = rendered.html;
        textFooter = rendered.text;
      } catch (err) {
        this.logger.warn(
          { draftId: draft.id, projectId: project.id, error: String(err) },
          'renderBrandFooter failed — falling back to 1-liner footer',
        );
        htmlFooter = `<p style="color:#888;font-size:12px;margin-top:24px">This email was sent to ${escapeHtml(
          trackedUser.email?.toLowerCase() ?? '',
        )}. <a href="${unsubscribeUrl}">Unsubscribe</a></p>`;
        textFooter = `\n\n--\nThis email was sent to ${
          trackedUser.email?.toLowerCase() ?? ''
        }.\nUnsubscribe: ${unsubscribeUrl}\n`;
      }
    }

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
      // triggerRule drives Postmark MessageStream selection in
      // PostmarkEmailSender — lifecycle/marketing → broadcast stream,
      // transactional (payment_failed) → outbound. See
      // docs/deliverability-tier-1-2026-05-27.md.
      triggerRule: draft.triggerRule,
    };

    const message: EmailMessage = {
      to: trackedUser.email?.toLowerCase() ?? '',
      from,
      replyTo: resolveReplyToAlias(this.config, project.id, setting?.replyTo),
      subject,
      html,
      text,
      headers,
      metadata,
    };

    return { message, hallucinationContext };
  }
}
