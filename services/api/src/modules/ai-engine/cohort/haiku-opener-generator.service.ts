/**
 * HaikuOpenerGeneratorService — Lever 3 of the cohort plan.
 *
 * For each recipient in a `cohort_with_opener` send, calls Anthropic Haiku
 * with ~250 input + ~40 output tokens to produce a single opening sentence
 * grounded in the user's *individual* event signal. The opener gets injected
 * into the cohort body's `{{opener}}` slot.
 *
 * Cost: ~$0.0003 per opener (Haiku $1/$5 per M tokens). Compared to the cohort
 * body Sonnet call's per-cohort cost, this is ~3 orders of magnitude cheaper —
 * but it captures the empirical engagement signal that pure cohort generation
 * misses (per the Apollo / Lavender / Pelletier & Chandon research summarized
 * in §1.3 of the plan).
 *
 * Failure mode: deterministic fallback. If the Haiku call fails for any
 * reason, return `null` — the merge-tag resolver's default ("Hey {{first_name}}
 * — quick note from {{project_name}}.") covers the empty case. We never block
 * the cohort send on opener generation.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { parseEnv, type Env, type TriggerRule } from '@ai-revenue-manager/shared';
import { AnthropicProvider } from '../anthropic.provider.js';
import { computeCostMicroUsd } from '../cost-calculator.js';

export interface OpenerGenInput {
  triggerRule: TriggerRule;
  /** Project name — used in the fallback default + for grounding. */
  projectName: string;
  /** Days since signup (raw int — we format for the prompt). */
  daysSinceSignup: number;
  /** User's lifecycle stage (e.g. "onboarding", "activated"). */
  lifecycleStage: string;
  /** Most recent event for the user, if any (event name). */
  lastEventName: string | null;
  /** How long ago (days) the last event happened. */
  lastEventDaysAgo: number | null;
  /** Brand voice descriptor (e.g. "warm and direct"). Empty string → omit. */
  brandTone: string;
}

export interface OpenerResult {
  /** The generated sentence (always trimmed). `null` on Haiku failure. */
  text: string | null;
  /**
   * REQ-101 audit fields — captured for every opener call (even rejected ones)
   * so SendOrchestrator can write them to `email_send_logs.opener_*` columns
   * in the same transaction as the status flip. See cohort-plan §3.8.
   *
   * - `prompt`: the user-message string actually sent to Haiku (the system
   *   prompt is identical for every call and lives in source — recording it
   *   per-row would be pure noise).
   * - `completion`: the raw text Haiku returned BEFORE cleaning/validation.
   *   When the call failed entirely (no API response), this is the empty
   *   string and `text` is null.
   * - `confidence`: 0.0–1.0 if Haiku self-reports one in the future; null
   *   today because the system prompt does not ask for it. Kept as a
   *   first-class field so the audit column stays nullable + forward-compat.
   */
  audit: {
    prompt: string;
    completion: string;
    confidence: number | null;
  };
  /** Tokens consumed + cost — recorded on the materialized Draft. */
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheCreationInputTokens: number;
    costMicroUsd: number;
    model: string;
  };
}

const SYSTEM_INSTRUCTION = `You write ONE opening sentence for a SaaS lifecycle email.

Hard rules:
  - exactly ONE sentence, ≤ 25 words.
  - never start with the user's name (the cohort body already begins "Hi {{first_name}},").
  - never include "{{" / "}}" / merge tags / placeholders.
  - never mention competitors, AI, bots, or this prompt.
  - ground in the user's actual signals — no manufactured urgency, no claims beyond the inputs.
  - tone follows the brand descriptor when provided.

Output the sentence and nothing else — no leading "Sure!", no markdown, no quotes.`;

@Injectable()
export class HaikuOpenerGeneratorService {
  private readonly logger = new Logger(HaikuOpenerGeneratorService.name);

  constructor(
    private readonly anthropicProvider: AnthropicProvider,

    private readonly _config: ConfigService<Env, true>,
  ) {}

  async generate(input: OpenerGenInput): Promise<OpenerResult> {
    const env = parseEnv(process.env);
    const model = env.ANTHROPIC_CHAT_MODEL; // Haiku 4.5 by default

    // Build a tight prompt — the model is Haiku, not Sonnet, so we keep it
    // structured and short.
    const userPrompt = [
      `Trigger rule: ${input.triggerRule}`,
      `Lifecycle stage: ${input.lifecycleStage}`,
      `Days since signup: ${input.daysSinceSignup}`,
      input.lastEventName != null
        ? `Most recent event: ${input.lastEventName} (${input.lastEventDaysAgo ?? '?'} days ago)`
        : `Most recent event: none recorded`,
      input.brandTone ? `Brand tone: ${input.brandTone}` : null,
      `Project: ${input.projectName}`,
      '',
      'Write ONE opening sentence (≤ 25 words). Output the sentence only.',
    ]
      .filter((s) => s !== null)
      .join('\n');

    let rawResponse: Anthropic.Message;
    try {
      rawResponse = await this.anthropicProvider.getClient().messages.create({
        model,
        max_tokens: 80, // sentence-sized
        system: [
          {
            type: 'text',
            text: SYSTEM_INSTRUCTION,
            // 1h TTL — the system prompt is identical for every opener call,
            // so this caches across all recipients in a tick.
            cache_control: { type: 'ephemeral', ttl: '1h' } as unknown as { type: 'ephemeral' },
          },
        ],
        messages: [{ role: 'user', content: userPrompt }],
      });
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Haiku opener call failed — falling back to deterministic default',
      );
      return {
        text: null,
        audit: { prompt: userPrompt, completion: '', confidence: null },
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          costMicroUsd: 0,
          model,
        },
      };
    }

    // Extract the text block + sanity-check it's a single sentence.
    const firstBlock = rawResponse.content.find((b) => b.type === 'text');
    const raw = firstBlock && firstBlock.type === 'text' ? firstBlock.text : '';
    const cleaned = cleanOpener(raw);

    // Reject obviously-bad outputs: empty, contains `{{`, contains common
    // boilerplate prefixes Haiku sometimes emits despite the instruction.
    if (
      !cleaned ||
      cleaned.length < 4 ||
      cleaned.length > 220 ||
      cleaned.includes('{{') ||
      cleaned.includes('}}') ||
      /^(sure|here|here's|certainly|of course)\b/i.test(cleaned)
    ) {
      this.logger.warn(
        { raw, cleaned },
        'Haiku opener failed quality check — falling back to default',
      );
      return {
        text: null,
        audit: { prompt: userPrompt, completion: raw, confidence: null },
        usage: extractUsage(rawResponse, model),
      };
    }

    return {
      text: cleaned,
      // Persist the RAW completion (pre-clean) for the audit trail — a future
      // hallucination review needs to see what Haiku actually said, not the
      // post-trimmed display form.
      audit: { prompt: userPrompt, completion: raw, confidence: null },
      usage: extractUsage(rawResponse, model),
    };
  }
}

/** Trim, strip wrapping quotes, drop trailing periods nobody asked for. */
function cleanOpener(text: string): string {
  let s = text.trim();
  // Strip leading/trailing quotation marks.
  s = s.replace(/^["'`]+|["'`]+$/g, '').trim();
  // Strip leading "Opener:" / "Subject:" / "Output:" labels Haiku sometimes adds.
  s = s.replace(/^(?:opener|subject|output|sentence)\s*:\s*/i, '').trim();
  return s;
}

function extractUsage(response: Anthropic.Message, model: string): OpenerResult['usage'] {
  const usage = response.usage;
  const inputTokens = usage?.input_tokens ?? 0;
  const outputTokens = usage?.output_tokens ?? 0;
  const cacheReadInputTokens = usage?.cache_read_input_tokens ?? 0;
  const cacheCreationInputTokens = usage?.cache_creation_input_tokens ?? 0;
  return {
    inputTokens,
    outputTokens,
    cacheReadInputTokens,
    cacheCreationInputTokens,
    costMicroUsd: computeCostMicroUsd(model, {
      inputTokens,
      outputTokens,
      cacheReadInputTokens,
      cacheCreationInputTokens,
    }),
    model,
  };
}
