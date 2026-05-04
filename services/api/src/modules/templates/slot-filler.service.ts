/**
 * SlotFillerService — calls claude-haiku-4-5 with forced tool-use to generate
 * brand-aware copy slots for a given MJML skeleton.
 *
 * One Haiku call per skeleton. Cost is accumulated on the shared CostTracker;
 * assertWithinBudget() throws TemplateBudgetExceeded if the $0.10 project cap
 * is reached mid-loop.
 *
 * Cacheable system block constraints:
 *  - No Date.now(), no random IDs, no dynamic nonces.
 *  - Voice samples + vibe + skeleton name interpolated as-is from BrandProfile.
 *  - cache_control: { type: 'ephemeral' } applied to the system block.
 */

import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { BrandProfile } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { CostTracker } from '../brand-profile/cost-tracker.js';
import { TemplateBudgetExceeded } from './template-budget-exceeded.js';
import type { SkeletonName } from './skeletons/skeleton-registry.js';
import type { DesignTokens } from './vibe-translations.js';

// ── Constants ──────────────────────────────────────────────────────────────────

// Hardcoded model ID for cache stability — do NOT read from env.
const SLOT_FILLER_MODEL = 'claude-haiku-4-5-20251022' as const;

const TOOL_NAME = 'emit_template_slots' as const;

// Haiku 4.5 pricing constants (USD per million tokens).
// Duplicated from cost-tracker.ts because we need TemplateBudgetExceeded,
// not BrandCaptureBudgetExceeded.
const HAIKU_4_5_INPUT_PER_MTOK = 1.0;
const HAIKU_4_5_OUTPUT_PER_MTOK = 5.0;
const HAIKU_4_5_CACHE_WRITE_PER_MTOK = 1.25;
const HAIKU_4_5_CACHE_READ_PER_MTOK = 0.1;

// Truncation limits (post-process enforcement)
const SUBJECT_MAX = 80;
const PREHEADER_MAX = 120;
const BODY_PARA_MAX = 280;

// ── Tool input schema (JSON Schema for API + Zod for validation) ───────────────

const TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    subjectSamples: {
      type: 'array' as const,
      items: { type: 'string' as const },
      minItems: 3,
      maxItems: 3,
      description: 'Exactly 3 subject line variants, each ≤80 characters.',
    },
    preheader: {
      type: 'string' as const,
      description: 'Email preheader text, ≤120 characters.',
    },
    greeting: {
      type: 'string' as const,
      description: 'Opening greeting line (e.g. "Hi {{first_name}},").',
    },
    bodyParagraphs: {
      type: 'array' as const,
      items: { type: 'string' as const },
      minItems: 2,
      maxItems: 4,
      description: '2–4 short body paragraphs, each ≤280 characters.',
    },
    ctaText: {
      type: 'string' as const,
      description: 'Call-to-action button label (short, imperative).',
    },
  },
  required: ['subjectSamples', 'preheader', 'greeting', 'bodyParagraphs', 'ctaText'] as const,
} as const;

const SlotsSchema = z.object({
  subjectSamples: z.tuple([z.string(), z.string(), z.string()]),
  preheader: z.string(),
  greeting: z.string(),
  bodyParagraphs: z.array(z.string()).min(2).max(4),
  ctaText: z.string(),
});

// ── Public types ───────────────────────────────────────────────────────────────

export type Slots = {
  subjectSamples: [string, string, string];
  preheader: string;
  greeting: string;
  bodyParagraphs: string[];
  ctaText: string;
};

export interface GenerateSlotsInput {
  brandProfile: BrandProfile;
  skeletonName: SkeletonName;
  tokens: DesignTokens;
  costTracker: CostTracker;
}

// ── Vibe-to-tone fallback (when voiceSamples absent) ──────────────────────────

const VIBE_TONE_FALLBACK: Record<string, string> = {
  minimal: 'clear, concise, and professional',
  branded_card: 'bold, modern, and visually engaging',
  editorial: 'thoughtful, narrative-driven, and authoritative',
  plain: 'friendly, direct, and conversational',
};

// ── Service ────────────────────────────────────────────────────────────────────

@Injectable()
export class SlotFillerService {
  private readonly logger = new Logger(SlotFillerService.name);

  constructor(
    private readonly anthropic: AnthropicProvider,
    private readonly prisma: PrismaService,
  ) {}

  async generateSlots(input: GenerateSlotsInput): Promise<Slots> {
    const { brandProfile, skeletonName, tokens, costTracker } = input;

    // ── 1. Build byte-stable system block ─────────────────────────────────────
    const voiceTokens = brandProfile.voiceTokens as {
      voiceSamples?: string[];
    } | null;

    const voiceSamples =
      Array.isArray(voiceTokens?.voiceSamples) && voiceTokens.voiceSamples.length > 0
        ? voiceTokens.voiceSamples.join(' | ')
        : (VIBE_TONE_FALLBACK[brandProfile.vibe] ?? 'professional and direct');

    // System block is byte-stable: no Date.now, no random IDs, no nonces.
    const systemText =
      `You are a copywriter generating email template slots for a SaaS product's lifecycle email.\n` +
      `The brand vibe is ${brandProfile.vibe}. The skeleton is ${skeletonName}. Tone samples to mirror: ${voiceSamples}.\n` +
      `Generate slots that fit a ${skeletonName} layout: subject lines should fit ≤80 chars, preheader ≤120 chars, body paragraphs short and direct.`;

    // ── 2. Resolve optional product facts for user block ──────────────────────
    let productFactsText = '';
    try {
      const pf = await this.prisma.productFacts.findUnique({
        where: { projectId: brandProfile.projectId },
        select: { facts: true },
      });
      if (pf?.facts) {
        const facts = pf.facts as Record<string, unknown>;
        const highlights = Object.entries(facts)
          .slice(0, 5)
          .map(([k, v]) => `${k}: ${String(v)}`)
          .join('; ');
        if (highlights) {
          productFactsText = `\nProduct facts: ${highlights}`;
        }
      }
    } catch {
      // Non-fatal — proceed without product facts
    }

    const userText =
      `Generate template slots for a ${skeletonName} lifecycle email for this SaaS product.${productFactsText}\n` +
      `Use the brand vibe (${brandProfile.vibe}) and tone samples provided in the system prompt.\n` +
      `Brand primary colour: ${tokens.primary}. Focus on welcoming new users.`;

    // ── 3. Call Anthropic ─────────────────────────────────────────────────────
    const client = this.anthropic.getClient();

    const message = await client.messages.create({
      model: SLOT_FILLER_MODEL,
      max_tokens: 1024,
      system: [
        {
          type: 'text',
          text: systemText,
          cache_control: { type: 'ephemeral' },
        },
      ],
      tools: [
        {
          name: TOOL_NAME,
          description: 'Emit the structured copy slots for the email template.',
          input_schema: TOOL_INPUT_SCHEMA,
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
      messages: [{ role: 'user', content: userText }],
    });

    // ── 4. Cost tracking ──────────────────────────────────────────────────────
    const usage = message.usage as Anthropic.Usage & {
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
    };

    const inputCost = ((usage.input_tokens ?? 0) / 1_000_000) * HAIKU_4_5_INPUT_PER_MTOK;
    const outputCost = ((usage.output_tokens ?? 0) / 1_000_000) * HAIKU_4_5_OUTPUT_PER_MTOK;
    const cacheWriteCost =
      ((usage.cache_creation_input_tokens ?? 0) / 1_000_000) * HAIKU_4_5_CACHE_WRITE_PER_MTOK;
    const cacheReadCost =
      ((usage.cache_read_input_tokens ?? 0) / 1_000_000) * HAIKU_4_5_CACHE_READ_PER_MTOK;

    // Directly mutate totalUsd on the shared tracker (CostTracker exposes add())
    costTracker.add(
      {
        input: usage.input_tokens,
        output: usage.output_tokens,
        cacheWrite: usage.cache_creation_input_tokens ?? 0,
        cacheRead: usage.cache_read_input_tokens ?? 0,
      },
      'haiku-4-5',
    );

    // Silence unused variable warning — costs already accumulated via add()
    void (inputCost + outputCost + cacheWriteCost + cacheReadCost);

    // Budget check: throw TemplateBudgetExceeded if over $0.10
    if (costTracker.totalUsd > costTracker.capUsd) {
      throw new TemplateBudgetExceeded(costTracker.totalUsd, costTracker.capUsd);
    }

    // ── 5. Extract tool-use block ─────────────────────────────────────────────
    const toolBlock = message.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
    );

    if (!toolBlock) {
      this.logger.warn(
        { skeletonName, vibe: brandProfile.vibe },
        'slot-filler: no tool_use block in response; using defaults',
      );
      return this.defaultSlots(skeletonName);
    }

    // ── 6. Zod validation ─────────────────────────────────────────────────────
    const parsed = SlotsSchema.parse(toolBlock.input);

    // ── 7. Post-process truncation ────────────────────────────────────────────
    const slots: Slots = {
      subjectSamples: [
        parsed.subjectSamples[0].slice(0, SUBJECT_MAX),
        parsed.subjectSamples[1].slice(0, SUBJECT_MAX),
        parsed.subjectSamples[2].slice(0, SUBJECT_MAX),
      ],
      preheader: parsed.preheader.slice(0, PREHEADER_MAX),
      greeting: parsed.greeting,
      bodyParagraphs: parsed.bodyParagraphs.map((p) => p.slice(0, BODY_PARA_MAX)),
      ctaText: parsed.ctaText,
    };

    return slots;
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  private defaultSlots(skeletonName: SkeletonName): Slots {
    return {
      subjectSamples: [
        'Welcome — get started in minutes',
        'Your account is ready',
        "Let's get you set up",
      ],
      preheader: 'Everything you need to get started is right here.',
      greeting: 'Hi there,',
      bodyParagraphs: [
        `Thanks for signing up. We're excited to have you on board.`,
        `Here's what you can do next to get the most out of your account.`,
      ],
      ctaText: 'Get started',
    };

    void skeletonName; // skeleton-specific defaults could vary in a future iteration
  }
}
