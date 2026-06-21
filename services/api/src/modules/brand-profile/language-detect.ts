/**
 * Language detection — one cheap claude-haiku-4-5 text classification of the
 * brand content to derive the project's dominant email language as a BCP-47
 * code (e.g. `en`, `ru`, `es`).
 *
 * Phase 2 of the email-language work (see
 * docs/superpowers/plans/2026-06-21-email-language-phase2.md). The detected
 * value is written once into `setting.language` at onboarding and is
 * founder-overridable thereafter — it is NOT re-detected per send.
 *
 * Mirrors voice-pass.ts: text-only, single tool call, cost accumulated on the
 * shared CostTracker. Fails closed to `en` (the universal default) whenever the
 * sample is empty, the model is uncertain, or the response is unparseable — so a
 * detection hiccup never blocks onboarding or produces a garbage language code.
 */

import Anthropic from '@anthropic-ai/sdk';
import type { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { type CostTracker } from './cost-tracker.js';

const DETECT_MODEL = 'claude-haiku-4-5' as const;

/** Universal default — existing English projects are unaffected. */
export const DEFAULT_LANGUAGE = 'en' as const;

/** Max sample we send to the model — enough signal, bounded cost. */
const MAX_SAMPLE_CHARS = 2000;

/**
 * Clamp/validate a raw model string to a lenient BCP-47 code.
 *
 * Accepts a 2-letter primary subtag with an optional 2-letter region
 * (`en`, `ru`, `pt-br`), normalised to lowercase. Anything else — free text,
 * a sentence, three-letter codes, empty — collapses to `en`. Pure: exported
 * for unit testing without an LLM round-trip.
 */
export function clampLanguageCode(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_LANGUAGE;
  const trimmed = raw.trim().toLowerCase();
  const match = /^[a-z]{2}(-[a-z]{2})?$/.exec(trimmed);
  return match ? trimmed : DEFAULT_LANGUAGE;
}

export interface DetectLanguageInput {
  sampleText: string;
  anthropic: AnthropicProvider;
  /** Optional — when provided, the detection call's token cost is accumulated. */
  cost?: CostTracker;
}

const SYSTEM_PROMPT =
  'You are a language identifier. Given a sample of marketing / product copy, ' +
  'determine the single dominant natural language of the text. ' +
  'Reply with ONLY the BCP-47 language code (e.g. "en", "ru", "es", "pt-br") — ' +
  'no explanation, no punctuation, no extra words. If you cannot tell, reply "en".';

/**
 * Detect the dominant language of `sampleText`, returning a lenient BCP-47
 * code. Defaults to `en` on empty input, model uncertainty, or any error.
 */
export async function detectLanguage(input: DetectLanguageInput): Promise<string> {
  const { anthropic, cost } = input;
  const sample = input.sampleText.trim().slice(0, MAX_SAMPLE_CHARS);

  // Nothing to classify — fall back to the universal default without a call.
  if (sample.length === 0) {
    return DEFAULT_LANGUAGE;
  }

  let message: Anthropic.Message;
  try {
    const client = anthropic.getClient();
    message = await client.messages.create({
      model: DETECT_MODEL,
      max_tokens: 16,
      system: [
        {
          type: 'text',
          text: SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [{ role: 'user', content: sample }],
    });
  } catch {
    // Detection is best-effort — a transient API failure must not block
    // onboarding. Fall back to the universal default.
    return DEFAULT_LANGUAGE;
  }

  if (cost) {
    const usage = message.usage as Anthropic.Usage & {
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
    };
    cost.add(
      {
        input: usage.input_tokens,
        output: usage.output_tokens,
        cacheWrite: usage.cache_creation_input_tokens ?? 0,
        cacheRead: usage.cache_read_input_tokens ?? 0,
      },
      'haiku-4-5',
    );
  }

  const textBlock = message.content.find((b): b is Anthropic.TextBlock => b.type === 'text');
  return clampLanguageCode(textBlock?.text);
}
