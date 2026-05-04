/**
 * Voice pass — calls claude-haiku-4-5 (text-only) to derive tone labels and up to
 * 3 short exemplar phrases from the page's headline/CTA copy.
 *
 * Output: { tone: string[], voiceSamples: string[] }
 *   - Each voiceSample is at most 120 chars (enforced by post-process truncation).
 *   - If all copy fields are empty the API call is skipped and neutral defaults are returned.
 */

import Anthropic from '@anthropic-ai/sdk';
import type { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { type CostTracker } from './cost-tracker.js';

const VOICE_MODEL = 'claude-haiku-4-5' as const;
const TOOL_NAME = 'report_brand_voice';
const MAX_SAMPLE_LENGTH = 120;

const TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    tone: {
      type: 'array' as const,
      items: { type: 'string' as const },
      minItems: 3,
      maxItems: 6,
      description:
        '3–6 adjective labels describing the brand tone (e.g. "conversational", "bold").',
    },
    voiceSamples: {
      type: 'array' as const,
      items: { type: 'string' as const },
      minItems: 3,
      maxItems: 3,
      description:
        'Exactly 3 short exemplar phrases (≤120 chars each) that capture the brand voice, ' +
        'inspired by the provided copy.',
    },
  },
  required: ['tone', 'voiceSamples'] as const,
};

const SYSTEM_PROMPT =
  'You are a brand voice analyst. ' +
  'Given headline, sub-headline, and CTA copy from a SaaS landing page, ' +
  'extract tone adjectives and write exactly 3 short exemplar phrases that ' +
  'capture the brand voice. Each phrase must be ≤120 characters. ' +
  'Respond only through the provided tool — no free text.';

export type VoiceResult = {
  tone: string[];
  voiceSamples: string[];
};

export interface PageCopy {
  headline: string;
  subHeadline: string;
  cta: string;
}

export interface VoicePassInput {
  copy: PageCopy;
  anthropic: AnthropicProvider;
  cost: CostTracker;
}

function truncateSample(s: string): string {
  if (s.length <= MAX_SAMPLE_LENGTH) return s;
  return s.slice(0, MAX_SAMPLE_LENGTH - 1) + '…';
}

export async function runVoicePass(input: VoicePassInput): Promise<VoiceResult> {
  const { copy, anthropic, cost } = input;

  // If all copy fields are empty, skip the API call.
  const isEmpty = !copy.headline.trim() && !copy.subHeadline.trim() && !copy.cta.trim();
  if (isEmpty) {
    cost.lastSkipReason = 'no-copy';
    return { tone: ['neutral'], voiceSamples: [] };
  }

  const client = anthropic.getClient();

  const userText =
    `Headline: ${copy.headline || '(none)'}\n` +
    `Sub-headline: ${copy.subHeadline || '(none)'}\n` +
    `CTA: ${copy.cta || '(none)'}`;

  const message = await client.messages.create({
    model: VOICE_MODEL,
    max_tokens: 512,
    system: [
      {
        type: 'text',
        text: SYSTEM_PROMPT,
        cache_control: { type: 'ephemeral' },
      },
    ],
    tools: [
      {
        name: TOOL_NAME,
        description: 'Report the brand voice analysis: tone adjectives and exemplar phrases.',
        input_schema: TOOL_INPUT_SCHEMA,
      },
    ],
    tool_choice: { type: 'tool', name: TOOL_NAME },
    messages: [{ role: 'user', content: userText }],
  });

  // Accumulate cost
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

  // Extract tool-use block
  const toolBlock = message.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
  if (!toolBlock) {
    return { tone: ['neutral'], voiceSamples: [] };
  }

  const raw = toolBlock.input as { tone?: unknown; voiceSamples?: unknown };

  const tone: string[] = Array.isArray(raw.tone)
    ? raw.tone.filter((t): t is string => typeof t === 'string')
    : ['neutral'];

  const rawSamples: string[] = Array.isArray(raw.voiceSamples)
    ? raw.voiceSamples.filter((s): s is string => typeof s === 'string')
    : [];

  const voiceSamples = rawSamples.slice(0, 3).map(truncateSample);

  return { tone, voiceSamples };
}
