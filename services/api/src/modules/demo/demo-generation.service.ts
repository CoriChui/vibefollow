/**
 * DemoGenerationService
 *
 * Generates a personalized lifecycle email from a demo product context and
 * chosen event. Uses a single Haiku call with a forced structured-output tool —
 * no DB access, no Project/TrackedUser records required.
 *
 * The CTA URL is ALWAYS the origin root of the product's ground-truth domain;
 * any path the model produces is discarded (pickGroundTruthCtaUrl policy).
 */

import { Injectable } from '@nestjs/common';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { pickGroundTruthCtaUrl } from '../templates/components/resolve-cta-url.js';
import type { DemoProductContext, DemoEvent } from './demo-extraction.service.js';

// ── Public contract ──────────────────────────────────────────────────────────

export interface DemoEmail {
  subject: string;
  bodyHtml: string;
  bodyText: string;
  ctaLabel: string;
  ctaUrl: string;
  reasoning: string;
}

// ── Internal constants ────────────────────────────────────────────────────────

const HAIKU_MODEL = 'claude-haiku-4-5-20251001' as const;
const TOOL_NAME = 'generate_lifecycle_email' as const;
const DEFAULT_CTA_LABEL = 'Get started';
const SAMPLE_RECIPIENT_NAME = 'John';
const AGENT_SIGNATURE = 'Reeze';

const TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  required: ['subject', 'bodyText', 'ctaLabel', 'reasoning'] as const,
  properties: {
    subject: {
      type: 'string' as const,
      description: 'Email subject line (max 80 characters).',
    },
    bodyText: {
      type: 'string' as const,
      description:
        'Plain-text email body. Use blank lines to separate paragraphs. ' +
        'Keep it concise — 3 to 5 short paragraphs.',
    },
    bodyHtml: {
      type: 'string' as const,
      description: 'Optional HTML version of the email body. Omit if you prefer plain text only.',
    },
    ctaLabel: {
      type: 'string' as const,
      description: 'Call-to-action button label (e.g. "Get started", "Try it free").',
    },
    ctaUrl: {
      type: 'string' as const,
      description:
        'Call-to-action destination URL. Must be a valid absolute https URL on the product domain.',
    },
    reasoning: {
      type: 'string' as const,
      description:
        'A 2–3 sentence, founder-facing rationale (≈300 characters max) for why the agent sent ' +
        'this email. First, tell a plausible behavioral journey for THIS recipient, grounded in ' +
        'the event being demoed (e.g. signed up → opened the welcome → went quiet a few days → ' +
        'why reach out now). Then explain why this specific message and CTA fit the recipient’s ' +
        'likely persona. Be confident and concrete. Write it in the same language as the email body.',
    },
  },
};

// ── Internal types ────────────────────────────────────────────────────────────

interface ToolInput {
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  reasoning: string;
}

// ── Tiny inline HTML utilities ────────────────────────────────────────────────

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Derive minimal HTML from plain text: split on blank lines → wrap each
 * paragraph in <p>, then append a CTA anchor.
 */
function deriveHtml(bodyText: string, ctaUrl: string, ctaLabel: string): string {
  const paragraphs = bodyText
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join('\n');

  const cta = `<p><a href="${ctaUrl}">${escapeHtml(ctaLabel)}</a></p>`;
  return `${paragraphs}\n${cta}`;
}

// ── Service ───────────────────────────────────────────────────────────────────

@Injectable()
export class DemoGenerationService {
  constructor(private readonly anthropic: AnthropicProvider) {}

  async generate(input: {
    productContext: DemoProductContext;
    event: DemoEvent;
    senderName?: string;
  }): Promise<DemoEmail> {
    const { productContext, event } = input;
    const signature = input.senderName?.trim() || AGENT_SIGNATURE;

    const userText =
      `You are ${signature}, an AI revenue manager for ${productContext.productName} ` +
      `(${productContext.oneLiner}). ` +
      `Write a personal, first-person email from yourself (${signature}) to a user named ${SAMPLE_RECIPIENT_NAME}. ` +
      `Greet them as "Hey ${SAMPLE_RECIPIENT_NAME}," at the very top. ` +
      `The email is triggered by this specific event: "${event.label}". ` +
      `Open the email body by directly acknowledging what the user just did (or failed to do) based on that event label — ` +
      `do NOT write a generic welcome; make the connection explicit and personal. ` +
      `Then offer a concrete next step or helpful nudge. ` +
      `Tone: warm, specific, no fake urgency. ONE clear CTA. 3–5 short paragraphs. ` +
      `End bodyText with exactly:\n\nRegards,\n${signature}\n\n` +
      `The product audience is: ${productContext.audience}. ` +
      `Return subject, bodyText, ctaLabel, and a reasoning. The reasoning must be a 2–3 sentence ` +
      `(≈300 characters max), confident, founder-facing rationale that (1) tells a plausible ` +
      `behavioral journey for this recipient grounded in the event "${event.label}" (e.g. signed up → ` +
      `opened the welcome → went quiet a few days → why reach out now) and (2) explains why this ` +
      `message and CTA fit the recipient's likely persona. Write the reasoning in the same language as the email body.`;

    const client = this.anthropic.getClient();

    const message = await client.messages.create({
      model: HAIKU_MODEL,
      max_tokens: 1024,
      tools: [
        {
          name: TOOL_NAME,
          description: 'Emit the structured fields for a personalized lifecycle email.',
          input_schema: TOOL_INPUT_SCHEMA,
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
      messages: [{ role: 'user', content: userText }],
    });

    // Extract the forced tool_use block.
    const toolBlock = message.content.find(
      (b): b is { type: 'tool_use'; id: string; name: string; input: unknown } =>
        b.type === 'tool_use',
    );

    if (toolBlock === undefined) {
      throw new Error('demo-generation: model returned no email');
    }

    const raw = toolBlock.input as ToolInput;

    // CTA URL: always the origin root of the ground-truth domain.
    const groundTruthUrl = `https://${productContext.domain}`;
    const ctaUrl =
      pickGroundTruthCtaUrl(raw.ctaUrl ?? null, groundTruthUrl) ?? groundTruthUrl + '/';

    const ctaLabel = raw.ctaLabel?.trim() || DEFAULT_CTA_LABEL;

    // HTML: use model-provided bodyHtml if present, else derive from bodyText.
    const bodyHtml =
      raw.bodyHtml && raw.bodyHtml.trim().length > 0
        ? raw.bodyHtml
        : deriveHtml(raw.bodyText, ctaUrl, ctaLabel);

    return {
      subject: raw.subject,
      bodyText: raw.bodyText,
      bodyHtml,
      ctaLabel,
      ctaUrl,
      reasoning: raw.reasoning,
    };
  }
}
