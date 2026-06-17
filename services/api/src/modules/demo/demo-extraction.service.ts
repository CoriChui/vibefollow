/**
 * DemoExtractionService
 *
 * Fetches a product's homepage, calls Haiku once with a structured-output tool,
 * and returns a product context + inferred lifecycle events ready for the demo
 * generation pipeline.
 *
 * Per-domain in-memory cache (TTL 15 min) prevents duplicate fetches during a
 * single demo session. Cache misses from fetch failures are never stored —
 * only successful extractions are cached.
 */

import { Injectable, Logger } from '@nestjs/common';
import { TriggerRule } from '@prisma/client';
import { HomepagePricingFetcher } from '../knowledge-base/onboarding-import/homepage-pricing.fetcher.js';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { normalizePrimaryUrl } from '../ai-engine/normalize-primary-url.js';

// ── Public contracts ────────────────────────────────────────────────────────

export interface DemoProductContext {
  productName: string;
  oneLiner: string;
  audience: string;
  keyActions: string[];
  domain: string;
}

export interface DemoEvent {
  key: string;
  label: string;
  triggerRule: TriggerRule;
}

export type DemoAnalyzeResult =
  | { needsDescription: true }
  | { needsDescription: false; productContext: DemoProductContext; events: DemoEvent[] };

// ── Internal types & constants ──────────────────────────────────────────────

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

const HAIKU_MODEL = 'claude-haiku-4-5-20251001';
const TOOL_NAME = 'extract_product_context';

/** All valid TriggerRule values as a Set for O(1) membership checks. */
const VALID_TRIGGER_RULES = new Set<string>(Object.values(TriggerRule));

/** The full enum list embedded in the JSON schema so Haiku can enumerate valid values. */
const TRIGGER_RULE_ENUM = Object.values(TriggerRule);

/** Sensible fallback events used when Haiku returns zero valid events. */
const FALLBACK_EVENTS: DemoEvent[] = [
  { key: 'user_signed_up', label: 'User Signed Up', triggerRule: TriggerRule.welcome },
  {
    key: 'onboarding_stalled',
    label: 'Onboarding Stalled',
    triggerRule: TriggerRule.onboarding_stall,
  },
  { key: 'user_inactive', label: 'User Inactive', triggerRule: TriggerRule.at_risk_winback },
];

interface HaikuEventRaw {
  key: string;
  label: string;
  triggerRule: string;
}

interface HaikuToolInput {
  productName: string;
  oneLiner: string;
  audience: string;
  keyActions: string[];
  events: HaikuEventRaw[];
}

interface CacheEntry {
  value: DemoAnalyzeResult & { needsDescription: false };
  expiresAt: number;
}

// ── Service ─────────────────────────────────────────────────────────────────

@Injectable()
export class DemoExtractionService {
  private readonly logger = new Logger(DemoExtractionService.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly fetcher: HomepagePricingFetcher,
    private readonly anthropic: AnthropicProvider,
  ) {}

  /**
   * Fetches the homepage at productUrl and runs Haiku extraction over it.
   * On fetch failure, returns `{ needsDescription: true }` (not cached).
   * On success, caches for 15 minutes keyed by normalized domain.
   */
  async analyze(productUrl: string): Promise<DemoAnalyzeResult> {
    const domain = this.normalizeDomain(productUrl);

    const cached = this.getFromCache(domain);
    if (cached !== null) return cached;

    let homepageText: string;
    try {
      const fetchResult = await this.fetcher.fetchCore(productUrl);
      homepageText = fetchResult.homepageText;
    } catch (err: unknown) {
      this.logger.warn(
        { productUrl, error: String(err) },
        'Homepage fetch failed — returning needsDescription:true',
      );
      return { needsDescription: true };
    }

    const sourceText = `Product homepage:\n\n${homepageText}`;
    const result = await this.runHaiku(sourceText, domain);
    this.setCache(domain, result);
    return result;
  }

  /**
   * Skips the homepage fetch; runs Haiku extraction over the provided
   * description text instead. Always returns the full extraction result
   * (never `{ needsDescription: true }`). Caches by domain.
   */
  async analyzeFromDescription(
    productUrl: string,
    description: string,
  ): Promise<DemoAnalyzeResult> {
    const domain = this.normalizeDomain(productUrl);

    const cached = this.getFromCache(domain);
    if (cached !== null) return cached;

    const sourceText = `Product description:\n\n${description}`;
    const result = await this.runHaiku(sourceText, domain);
    this.setCache(domain, result);
    return result;
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private normalizeDomain(productUrl: string): string {
    const normalized = normalizePrimaryUrl(productUrl);
    if (normalized === null) {
      // Fall back to the raw input as the cache key — better than crashing.
      return productUrl.trim().toLowerCase();
    }
    try {
      return new URL(normalized).hostname.toLowerCase();
    } catch {
      return normalized;
    }
  }

  private getFromCache(domain: string): (DemoAnalyzeResult & { needsDescription: false }) | null {
    const entry = this.cache.get(domain);
    if (entry === undefined) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(domain);
      return null;
    }
    return entry.value;
  }

  private setCache(domain: string, value: DemoAnalyzeResult & { needsDescription: false }): void {
    this.cache.set(domain, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  /**
   * Calls Haiku with a single structured-output tool to extract product context
   * and lifecycle events from `sourceText`. Validates and sanitizes the output.
   */
  private async runHaiku(
    sourceText: string,
    domain: string,
  ): Promise<DemoAnalyzeResult & { needsDescription: false }> {
    const client = this.anthropic.getClient();

    const message = await client.messages.create({
      model: HAIKU_MODEL,
      max_tokens: 1024,
      tools: [
        {
          name: TOOL_NAME,
          description:
            'Extract the product name, one-liner, target audience, key user actions, ' +
            'and 4–6 lifecycle events that map to the canonical email trigger-rule set.',
          input_schema: {
            type: 'object' as const,
            required: ['productName', 'oneLiner', 'audience', 'keyActions', 'events'],
            properties: {
              productName: { type: 'string', description: 'Short commercial product name.' },
              oneLiner: {
                type: 'string',
                description: 'One sentence that explains what the product does.',
              },
              audience: {
                type: 'string',
                description: 'Primary target audience (e.g. "B2B SaaS founders").',
              },
              keyActions: {
                type: 'array',
                items: { type: 'string' },
                description: 'The 3–6 most important actions a user takes in the product.',
              },
              events: {
                type: 'array',
                description:
                  'Between 4 and 6 lifecycle events inferred from the product. ' +
                  'Each event must map to one of the canonical triggerRule values.',
                items: {
                  type: 'object',
                  required: ['key', 'label', 'triggerRule'],
                  properties: {
                    key: {
                      type: 'string',
                      description: 'snake_case identifier for the event (e.g. user_signed_up).',
                    },
                    label: {
                      type: 'string',
                      description: 'Human-readable event label (e.g. "User Signed Up").',
                    },
                    triggerRule: {
                      type: 'string',
                      enum: TRIGGER_RULE_ENUM,
                      description: 'Must be one of the canonical TriggerRule enum values.',
                    },
                  },
                },
              },
            },
          },
        },
      ],
      tool_choice: { type: 'tool', name: TOOL_NAME },
      messages: [{ role: 'user', content: sourceText }],
    });

    // Find the tool_use content block.
    const toolBlock = message.content.find(
      (b): b is { type: 'tool_use'; id: string; name: string; input: unknown } =>
        b.type === 'tool_use',
    );

    if (toolBlock === undefined) {
      this.logger.warn('Haiku returned no tool_use block — using fallback events');
      return this.buildResult(domain, this.buildDefaultToolInput(domain), []);
    }

    const raw = toolBlock.input as HaikuToolInput;

    // Filter out any events whose triggerRule is not a valid enum member.
    const validEvents: DemoEvent[] = (raw.events ?? [])
      .filter((e): boolean => VALID_TRIGGER_RULES.has(e.triggerRule))
      .map(
        (e): DemoEvent => ({
          key: e.key,
          label: e.label,
          triggerRule: e.triggerRule as TriggerRule,
        }),
      );

    return this.buildResult(domain, raw, validEvents);
  }

  private buildResult(
    domain: string,
    raw: HaikuToolInput,
    validEvents: DemoEvent[],
  ): DemoAnalyzeResult & { needsDescription: false } {
    const events = validEvents.length >= 1 ? validEvents : FALLBACK_EVENTS;

    const productContext: DemoProductContext = {
      productName: raw.productName ?? domain,
      oneLiner: raw.oneLiner ?? '',
      audience: raw.audience ?? '',
      keyActions: raw.keyActions ?? [],
      domain,
    };

    return { needsDescription: false, productContext, events };
  }

  private buildDefaultToolInput(domain: string): HaikuToolInput {
    return {
      productName: domain,
      oneLiner: '',
      audience: '',
      keyActions: [],
      events: [],
    };
  }
}
