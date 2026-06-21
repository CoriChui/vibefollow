/**
 * ComponentDataGenerator — calls claude-haiku-4-5 once per project to
 * populate slot text for a default Composition keyed to the brand's
 * vibe. Replaces SlotFillerService for the v2 component pipeline.
 *
 * One Haiku call per project. Cost is accumulated on the shared
 * CostTracker; assertWithinBudget throws TemplateBudgetExceeded if the
 * $0.10 cap is reached.
 *
 * Cacheable system block constraints (mirrors the legacy slot-filler so
 * cache hit-rate carries over):
 *   - No Date.now(), no random IDs, no dynamic nonces.
 *   - Voice samples + vibe interpolated as-is from BrandProfile.
 *   - cache_control: { type: 'ephemeral' } applied to the system block.
 */

import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { BrandProfile } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { AnthropicProvider } from '../../ai-engine/anthropic.provider.js';
import { CostTracker } from '../../brand-profile/cost-tracker.js';
import { TemplateBudgetExceeded } from '../template-budget-exceeded.js';
import type { DesignTokens } from '../vibe-translations.js';
import { pickGroundTruthCtaUrl } from './resolve-cta-url.js';
import type { Component, Composition, Vibe } from './types.js';
import { momentInstruction, type StarterMoment } from './starter-email-moments.js';

const GENERATOR_MODEL = 'claude-haiku-4-5-20251001' as const;
const TOOL_NAME = 'emit_component_slots' as const;

// Haiku 4.5 pricing duplicated here (CostTracker.add takes the model name
// and looks them up internally).
const SUBJECT_MAX = 80;
const PREHEADER_MAX = 120;
const BODY_PARA_MAX = 280;
const TITLE_MAX = 80;

// ── Tool input schema ────────────────────────────────────────────────────────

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
      description: 'Inbox-preview text shown by mail clients next to the subject. ≤120 chars.',
    },
    title: {
      type: 'string' as const,
      description:
        'A short headline (≤80 chars) that sits above the greeting in vibes that include a Title component. Reuse the lead subject if no separate hook fits.',
    },
    greeting: {
      type: 'string' as const,
      description: 'Opening salutation, e.g. "Hi {{first_name}},". Keep the placeholder.',
    },
    bodyParagraphs: {
      type: 'array' as const,
      items: { type: 'string' as const },
      minItems: 2,
      maxItems: 4,
      description: '2–4 short body paragraphs, each ≤280 characters.',
    },
    ctaLabel: {
      type: 'string' as const,
      description: 'Call-to-action label — short, imperative.',
    },
    ctaUrl: {
      type: 'string' as const,
      description:
        "Absolute http(s) click-through URL — the founder's site or a specific product page. " +
        'Never emit "#", an empty string, or a relative path.',
    },
    signatureName: {
      type: 'string' as const,
      description: 'Sign-off name; the brand or a representative human.',
    },
  },
  required: [
    'subjectSamples',
    'preheader',
    'title',
    'greeting',
    'bodyParagraphs',
    'ctaLabel',
    'ctaUrl',
    'signatureName',
  ] as const,
} as const;

const SlotsSchema = z.object({
  subjectSamples: z.tuple([z.string(), z.string(), z.string()]),
  preheader: z.string(),
  title: z.string(),
  greeting: z.string(),
  bodyParagraphs: z.array(z.string()).min(2).max(4),
  ctaLabel: z.string(),
  ctaUrl: z.string(),
  signatureName: z.string(),
});

export type GeneratedSlots = z.infer<typeof SlotsSchema>;

// ── Vibe → default optional component set ────────────────────────────────────
//
// First-generation defaults: keep it lean. Optional components that
// require external assets (logo URLs, hero images) are excluded — the
// founder turns them on later from the Templates page once they have
// the asset URLs to paste in.

const VIBE_DEFAULT_OPTIONALS: Record<Vibe, readonly OptionalKey[]> = {
  editorial: ['title'],
  'branded-card': ['title'],
  minimal: ['title'],
  plain: [],
};

type OptionalKey = 'title';

// ── Public types ─────────────────────────────────────────────────────────────

export interface GenerateInput {
  brandProfile: BrandProfile;
  vibe: Vibe;
  tokens: DesignTokens;
  costTracker: CostTracker;
  moment?: StarterMoment; // omit => default welcome framing
  /**
   * Effective email language as a BCP-47 code (Phase 2). Omit ⇒ `en`. All slot
   * copy is written in this language so the rendered email is fully consistent.
   */
  language?: string;
}

/** Universal default email language — existing English projects are unaffected. */
const DEFAULT_LANGUAGE = 'en' as const;

export interface GenerateOutput {
  composition: Composition;
  subjectSamples: [string, string, string];
}

// ── Vibe-to-tone fallback (when voiceSamples absent) ─────────────────────────

const VIBE_TONE_FALLBACK: Record<Vibe, string> = {
  minimal: 'clear, concise, and professional',
  'branded-card': 'bold, modern, and visually engaging',
  editorial: 'thoughtful, narrative-driven, and authoritative',
  plain: 'friendly, direct, and conversational',
};

// ── Pure prompt helpers ──────────────────────────────────────────────────────

export function buildStarterUserText(
  vibe: string,
  primaryColor: string,
  productFactsText: string,
  momentInstructionText: string,
): string {
  const trimmed = momentInstructionText.trim();
  const focus = trimmed.length > 0 ? trimmed : 'Focus on welcoming new users.';
  return (
    `Generate slot text for a welcoming lifecycle email in vibe "${vibe}".${productFactsText}\n` +
    `Brand primary colour: ${primaryColor}. ${focus}`
  );
}

// ── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class ComponentDataGenerator {
  private readonly logger = new Logger(ComponentDataGenerator.name);

  constructor(
    private readonly anthropic: AnthropicProvider,
    private readonly prisma: PrismaService,
  ) {}

  async generate(input: GenerateInput): Promise<GenerateOutput> {
    const { brandProfile, vibe, tokens, costTracker } = input;

    // ── 1. Build byte-stable system block ───────────────────────────────────
    const voiceTokens = brandProfile.voiceTokens as { voiceSamples?: string[] } | null;
    const voiceSamples =
      Array.isArray(voiceTokens?.voiceSamples) && voiceTokens.voiceSamples.length > 0
        ? voiceTokens.voiceSamples.join(' | ')
        : (VIBE_TONE_FALLBACK[vibe] ?? 'professional and direct');

    const language = input.language ?? DEFAULT_LANGUAGE;

    const systemText =
      `You are a copywriter generating slot text for a SaaS product's lifecycle email template.\n` +
      `The brand vibe is ${vibe}. Tone samples to mirror: ${voiceSamples}.\n` +
      `Write ALL slot copy (subject, preheader, greeting, body, CTA, signature) in ${language} (BCP-47). Do not mix languages.\n` +
      `Subject lines fit ≤80 chars; preheader ≤120 chars; body paragraphs short and direct (≤280 chars each).`;

    // ── 2. Optional product facts for the user block ────────────────────────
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
        if (highlights) productFactsText = `\nProduct facts: ${highlights}`;
      }
    } catch {
      // Non-fatal — proceed without product facts.
    }

    // Always pass a moment through — default to 'welcome' — so the preheader and
    // greeting always match an explicit email purpose (closes the original Bug-1
    // gap where an omitted moment produced generic, mismatched copy).
    const moment: StarterMoment = input.moment ?? 'welcome';
    const momentInstructionText = momentInstruction(moment);
    const userText = buildStarterUserText(
      vibe,
      tokens.primary,
      productFactsText,
      momentInstructionText,
    );

    // ── 3. Anthropic call ───────────────────────────────────────────────────
    const client = this.anthropic.getClient();

    const message = await client.messages.create({
      model: GENERATOR_MODEL,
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
          description: 'Emit the structured slot text for a default v2 template composition.',
          input_schema: TOOL_INPUT_SCHEMA,
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
      messages: [{ role: 'user', content: userText }],
    });

    // ── 4. Cost tracking ────────────────────────────────────────────────────
    const usage = message.usage as Anthropic.Usage & {
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
    };
    costTracker.add(
      {
        input: usage.input_tokens,
        output: usage.output_tokens,
        cacheWrite: usage.cache_creation_input_tokens ?? 0,
        cacheRead: usage.cache_read_input_tokens ?? 0,
      },
      'haiku-4-5',
    );
    if (costTracker.totalUsd > costTracker.capUsd) {
      throw new TemplateBudgetExceeded(costTracker.totalUsd, costTracker.capUsd);
    }

    // ── 5. Extract + parse tool block ───────────────────────────────────────
    const toolBlock = message.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
    );

    const slots = toolBlock ? SlotsSchema.parse(toolBlock.input) : this.fallbackSlots();
    if (!toolBlock) {
      this.logger.warn(
        { vibe, projectId: brandProfile.projectId },
        'component-data-generator: no tool_use block; using fallback slots',
      );
    }

    // ── 6. Resolve the CTA URL ──────────────────────────────────────────────
    // Claude's `ctaUrl` is a free string and `fallbackSlots()` emits a sentinel,
    // so either can be "#"/""/relative — a dead same-page anchor in the inbox
    // (the VibeSEO incident, 2026-05-20). Rewrite to the founder's homepage, then
    // the brand-profile crawl source. The CTA component is structurally required
    // (see registry.ts), so a null result is a hard error — fail closed rather
    // than ship a broken link.
    const project = await this.prisma.project.findUnique({
      where: { id: brandProfile.projectId },
      select: { homepageUrl: true },
    });
    const ctaUrl = pickGroundTruthCtaUrl(
      slots.ctaUrl,
      project?.homepageUrl,
      brandProfile.capturedFromUrl,
    );
    if (!ctaUrl) {
      throw new Error(
        `component-data-generator: no usable CTA URL for project ${brandProfile.projectId} ` +
          `(model gave "${slots.ctaUrl}"; no valid homepage or brand-profile URL fallback) — ` +
          'refusing to ship a broken "#" link.',
      );
    }

    // ── 7. Truncation ───────────────────────────────────────────────────────
    const truncated: GeneratedSlots = {
      subjectSamples: [
        slots.subjectSamples[0].slice(0, SUBJECT_MAX),
        slots.subjectSamples[1].slice(0, SUBJECT_MAX),
        slots.subjectSamples[2].slice(0, SUBJECT_MAX),
      ],
      preheader: slots.preheader.slice(0, PREHEADER_MAX),
      title: slots.title.slice(0, TITLE_MAX),
      greeting: slots.greeting,
      bodyParagraphs: slots.bodyParagraphs.map((p) => p.slice(0, BODY_PARA_MAX)),
      ctaLabel: slots.ctaLabel,
      ctaUrl,
      signatureName: slots.signatureName,
    };

    // ── 8. Assemble Composition for the vibe ────────────────────────────────
    const composition = composeFromSlots(vibe, truncated);
    return { composition, subjectSamples: truncated.subjectSamples };
  }

  private fallbackSlots(): GeneratedSlots {
    return {
      subjectSamples: [
        'Welcome — get started in minutes',
        'Your account is ready',
        "Let's get you set up",
      ],
      preheader: 'Everything you need to get started is right here.',
      title: 'Welcome aboard',
      greeting: 'Hi {{first_name}},',
      bodyParagraphs: [
        `Thanks for signing up. We're excited to have you on board.`,
        `Here's what you can do next to get the most out of your account.`,
      ],
      ctaLabel: 'Get started',
      // Empty sentinel — resolveCtaUrl() rewrites this to the project's real
      // URL. Never "#": that would survive as a dead same-page anchor.
      ctaUrl: '',
      signatureName: 'The team',
    };
  }
}

// ── Composition assembly ─────────────────────────────────────────────────────

/**
 * Build a default Composition from flat `GeneratedSlots` for the given vibe.
 * Exported so StarterEmailRenderer (and tests) can call it without going
 * through the full AI generation path.
 */
export function composeFromSlots(vibe: Vibe, slots: GeneratedSlots): Composition {
  const newId = (): string => randomUUID();
  const optionals = VIBE_DEFAULT_OPTIONALS[vibe];
  const components: Component[] = [];

  components.push({ id: newId(), type: 'preheader', text: slots.preheader });

  if (optionals.includes('title')) {
    components.push({ id: newId(), type: 'title', text: slots.title });
  }

  components.push({ id: newId(), type: 'greeting', text: slots.greeting });

  // Editorial gets BodyWithDropCap (uses paragraphs[0]'s first char as drop cap),
  // every other vibe gets plain Body. Branded-card supports BulletList but the
  // generator emits paragraph copy, not bullet items, on first generation —
  // founder toggles to BulletList later if they want it.
  if (vibe === 'editorial') {
    components.push({
      id: newId(),
      type: 'body_with_drop_cap',
      paragraphs: slots.bodyParagraphs,
    });
  } else {
    components.push({ id: newId(), type: 'body', paragraphs: slots.bodyParagraphs });
  }

  components.push({
    id: newId(),
    type: 'cta',
    variant: vibe === 'plain' ? 'link' : 'button',
    label: slots.ctaLabel,
    url: slots.ctaUrl,
  });

  components.push({ id: newId(), type: 'signature', name: slots.signatureName });
  components.push({ id: newId(), type: 'footer' });

  return { vibe, components };
}
