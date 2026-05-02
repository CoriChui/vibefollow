/**
 * SuggestKeyActionsService
 *
 * Generates 4–5 AI-suggested key action events for a project by composing a
 * structured prompt from the project's productFacts and most-recent KB chunks,
 * then calling Claude via the injected AnthropicProvider.
 *
 * Business rules:
 *  - If both productFacts and KB chunks are empty → return hard-coded fallback defaults.
 *  - On Claude parse failure → log warning, return fallback defaults with source "fallback-default".
 *  - Per-project in-memory cache with 1-hour TTL (same idiom as KB extraction cache).
 *
 * Requirements: REQ-feature-06
 */

import { Injectable, Logger } from '@nestjs/common';
import { STANDARD_EVENT_NAMES, isStandardEventName } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { AnthropicProvider } from '../ai-engine/index.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface KeyActionSuggestion {
  name: string;
  weight: number;
  isConversion: boolean;
}

export interface SuggestKeyActionsResult {
  suggestions: KeyActionSuggestion[];
  source: 'claude' | 'fallback-default';
}

// ── Constants ─────────────────────────────────────────────────────────────────

const SUGGEST_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_KB_CHARS = 8000;
const MAX_CHUNKS = 20;

const FALLBACK_SUGGESTIONS: KeyActionSuggestion[] = [
  { name: 'signup', weight: 5, isConversion: false },
  { name: 'first_session', weight: 6, isConversion: false },
  { name: 'dashboard_created', weight: 7, isConversion: false },
  { name: 'integration_connected', weight: 8, isConversion: false },
  { name: 'subscription_upgraded', weight: 10, isConversion: true },
];

const SYSTEM_PROMPT =
  'You analyse SaaS products and identify the user actions that signal conversion intent. ' +
  'Given a product description, return 4–5 event names in snake_case with a weight 1–10 ' +
  '(10 = strongest conversion signal) and isConversion=true ONLY for the final paid-subscription event. ' +
  'Names must be lowercase snake_case event names a backend would emit (e.g. "dashboard_created", "first_integration_connected"). ' +
  'Return as JSON: {"suggestions": [{"name": "...", "weight": 0, "isConversion": false}, ...]}. ' +
  'Do not return any other prose. ' +
  `Do NOT propose any of these reserved event names — they're already wired into the lifecycle engine and can't double as custom key actions: ${STANDARD_EVENT_NAMES.join(', ')}. ` +
  'Suggestions must be project-specific custom events that signal product engagement (e.g. "dashboard_created", "integration_connected", "first_message_sent").';

// ── Cache ─────────────────────────────────────────────────────────────────────

interface SuggestionCacheEntry {
  result: SuggestKeyActionsResult;
  timer: ReturnType<typeof setTimeout>;
}

// ── Service ───────────────────────────────────────────────────────────────────

@Injectable()
export class SuggestKeyActionsService {
  private readonly logger = new Logger(SuggestKeyActionsService.name);
  private readonly cache = new Map<string, SuggestionCacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly anthropicProvider: AnthropicProvider,
  ) {}

  async suggestForProject(projectId: string): Promise<SuggestKeyActionsResult> {
    // ── Cache hit ───────────────────────────────────────────────────────────
    const cached = this.cache.get(projectId);
    if (cached) {
      this.logger.log({ projectId }, 'SuggestKeyActions: cache hit');
      return cached.result;
    }

    // ── Load productFacts ───────────────────────────────────────────────────
    const productFactsRow = await this.prisma.productFacts.findUnique({
      where: { projectId },
    });

    const productFacts = productFactsRow?.facts
      ? (productFactsRow.facts as Record<string, unknown>)
      : null;

    // ── Load up to 20 most-recent KB chunks (URL + FILE only) ───────────────
    const rawChunks = await this.prisma.$queryRawUnsafe<Array<{ content: string }>>(
      `SELECT content
       FROM knowledge_chunks
       WHERE project_id = $1::uuid
         AND source_kind IN ('URL', 'FILE')
       ORDER BY ingested_at DESC
       LIMIT $2`,
      projectId,
      MAX_CHUNKS,
    );

    const chunks = rawChunks.map((r) => r.content);

    // ── Empty-state fallback ────────────────────────────────────────────────
    const hasProductFacts =
      productFacts &&
      (typeof productFacts['product_name'] === 'string' ||
        typeof productFacts['value_prop'] === 'string');

    if (!hasProductFacts && chunks.length === 0) {
      this.logger.log(
        { projectId },
        'SuggestKeyActions: empty state → returning fallback defaults',
      );
      const result: SuggestKeyActionsResult = {
        suggestions: FALLBACK_SUGGESTIONS,
        source: 'fallback-default',
      };
      this.setCached(projectId, result);
      return result;
    }

    // ── Build user prompt ───────────────────────────────────────────────────
    const userPrompt = buildUserPrompt(productFacts, chunks);

    // ── Call Claude ─────────────────────────────────────────────────────────
    let suggestions: KeyActionSuggestion[];
    let source: 'claude' | 'fallback-default';

    try {
      const message = await this.anthropicProvider.getClient().messages.create({
        model: 'claude-haiku-4-5',
        max_tokens: 1024,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userPrompt }],
      });

      const textBlock = message.content.find((b) => b.type === 'text');
      const rawText = textBlock && textBlock.type === 'text' ? textBlock.text : '';

      const parsed = parseSuggestions(rawText);
      if (parsed !== null) {
        // Defense-in-depth: drop any suggestion whose name collides with a reserved event name.
        const filtered = parsed.filter((s) => !isStandardEventName(s.name));
        if (filtered.length < parsed.length) {
          this.logger.warn(
            { projectId, dropped: parsed.length - filtered.length },
            'SuggestKeyActions: dropped reserved-name suggestion(s) from Claude response',
          );
        }
        // If filtering left fewer than 3, top up from fallback (only non-reserved, non-duplicate entries).
        let final = filtered;
        if (final.length < 3) {
          const existingNames = new Set(final.map((s) => s.name));
          for (const fb of FALLBACK_SUGGESTIONS) {
            if (final.length >= 3) break;
            if (!existingNames.has(fb.name) && !isStandardEventName(fb.name)) {
              final = [...final, fb];
              existingNames.add(fb.name);
            }
          }
        }
        suggestions = final;
        source = 'claude';
      } else {
        this.logger.warn(
          { projectId },
          'SuggestKeyActions: Claude returned unparseable JSON → fallback',
        );
        suggestions = FALLBACK_SUGGESTIONS;
        source = 'fallback-default';
      }
    } catch (err) {
      this.logger.warn(
        { projectId, error: String(err) },
        'SuggestKeyActions: Claude call failed → fallback',
      );
      suggestions = FALLBACK_SUGGESTIONS;
      source = 'fallback-default';
    }

    const result: SuggestKeyActionsResult = { suggestions, source };
    this.setCached(projectId, result);
    return result;
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  private setCached(projectId: string, result: SuggestKeyActionsResult): void {
    const existing = this.cache.get(projectId);
    if (existing) {
      clearTimeout(existing.timer);
    }

    const timer = setTimeout(() => {
      this.cache.delete(projectId);
    }, SUGGEST_CACHE_TTL_MS);

    if (timer.unref) timer.unref();

    this.cache.set(projectId, { result, timer });
  }
}

// ── Module-private helpers ────────────────────────────────────────────────────

function buildUserPrompt(productFacts: Record<string, unknown> | null, chunks: string[]): string {
  const parts: string[] = [];

  if (productFacts) {
    const name =
      typeof productFacts['product_name'] === 'string' ? productFacts['product_name'] : '';
    const valueProp =
      typeof productFacts['value_prop'] === 'string' ? productFacts['value_prop'] : '';
    const tariffsRaw = Array.isArray(productFacts['tariffs']) ? productFacts['tariffs'] : [];
    const featuresRaw = Array.isArray(productFacts['features']) ? productFacts['features'] : [];

    if (name) parts.push(`Product name: ${name}`);
    if (valueProp) parts.push(`Value proposition: ${valueProp}`);

    if (tariffsRaw.length > 0) {
      parts.push('Pricing tiers:');
      for (const t of tariffsRaw) {
        const tariff = t as Record<string, unknown>;
        const tName = typeof tariff['name'] === 'string' ? tariff['name'] : '';
        const tPrice = typeof tariff['price'] === 'string' ? ` (${tariff['price']})` : '';
        const tSummary = typeof tariff['summary'] === 'string' ? `: ${tariff['summary']}` : '';
        parts.push(`  - ${tName}${tPrice}${tSummary}`);
      }
    }

    if (featuresRaw.length > 0) {
      parts.push('Key features:');
      for (const f of featuresRaw) {
        const feature = f as Record<string, unknown>;
        const fName = typeof feature['name'] === 'string' ? feature['name'] : '';
        const fSummary = typeof feature['summary'] === 'string' ? `: ${feature['summary']}` : '';
        parts.push(`  - ${fName}${fSummary}`);
      }
    }
  }

  if (chunks.length > 0) {
    // Cap total chunk content at MAX_KB_CHARS
    let totalChars = 0;
    const selectedChunks: string[] = [];
    for (const chunk of chunks) {
      if (totalChars + chunk.length > MAX_KB_CHARS) break;
      selectedChunks.push(chunk);
      totalChars += chunk.length;
    }

    if (selectedChunks.length > 0) {
      parts.push('');
      parts.push('Knowledge base excerpts:');
      for (const chunk of selectedChunks) {
        parts.push(`---\n${chunk}`);
      }
    }
  }

  return (
    'Based on the following product information, suggest 4–5 key user actions that signal conversion intent:\n\n' +
    parts.join('\n')
  );
}

interface ClaudeJsonOutput {
  suggestions: Array<{ name: string; weight: number; isConversion: boolean }>;
}

/**
 * Parses Claude's JSON response into a KeyActionSuggestion array.
 * Returns null when parsing fails or the output is structurally invalid so the
 * caller can distinguish "Claude returned valid data" from "Claude failed".
 */
function parseSuggestions(rawText: string): KeyActionSuggestion[] | null {
  let json: unknown;
  try {
    // Strip markdown code fences if present
    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim();
    json = JSON.parse(cleaned);
  } catch {
    return null;
  }

  const output = json as Partial<ClaudeJsonOutput>;
  const arr = output?.suggestions;

  if (!Array.isArray(arr) || arr.length === 0) {
    return null;
  }

  const parsed: KeyActionSuggestion[] = [];
  for (const item of arr) {
    if (
      typeof item.name === 'string' &&
      typeof item.weight === 'number' &&
      typeof item.isConversion === 'boolean'
    ) {
      parsed.push({ name: item.name, weight: item.weight, isConversion: item.isConversion });
    }
  }

  return parsed.length > 0 ? parsed : null;
}
