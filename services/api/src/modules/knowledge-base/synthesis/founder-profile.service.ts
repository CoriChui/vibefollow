/**
 * FounderProfileSynthesisService — produces a synthesized
 * "founder profile" KB entry from a thin onboarding KB.
 *
 * Why: a typical founder lands at onboarding with one or two web
 * pages of content — barely enough to ground welcome emails, let
 * alone feature-aware nudges. We already deep-crawl their site
 * (see site-crawler.ts), but most marketing sites are still light
 * on grounded facts: lots of "powerful" and "innovative", little
 * substance.
 *
 * This service takes whatever we did crawl, plus the project name,
 * and asks Claude Haiku to write a structured 6-8 paragraph
 * "founder profile" covering:
 *
 *   - Target customer + persona
 *   - Core value propositions
 *   - Tone of voice (formal vs casual, expected register)
 *   - Key features the AI should reference
 *   - Common questions a new user might have
 *
 * The output is grounded in the crawl — no claims invented out of
 * thin air. When the source material is too thin even for that,
 * the call returns null and the rest of onboarding proceeds
 * without a synthesized profile (failure is non-fatal).
 *
 * The result is saved as a regular `text` KnowledgeSource with
 * status=`auto_imported` so it flows through chunking + embedding
 * exactly like any other KB content.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';

const SYNTHESIS_MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 1500;
const TIMEOUT_MS = 30_000;
/// Source-material floor: if the combined crawl produces less text
/// than this, synthesis isn't worth attempting — the LLM would
/// hallucinate to fill the gap. ~1.5 KB is roughly a landing-page
/// hero + one navbar.
const MIN_SOURCE_CHARS = 1500;
/// Hard cap on the source material we pass to the model. Beyond
/// this, the tail is truncated to keep the prompt under
/// Haiku's caching window.
const MAX_SOURCE_CHARS = 60_000;

const SYSTEM_PROMPT = `You are writing a founder profile for an internal AI tool that will draft lifecycle emails for this SaaS founder's users.

The profile you write becomes a knowledge-base entry. Downstream, another AI will retrieve passages from your profile to ground welcome emails, onboarding nudges, dunning messages, and win-back outreach.

Your output MUST follow these rules:

1. Make claims ONLY about facts present in the source material below. NEVER invent features, customers, pricing tiers, integrations, or numerical claims. If you don't know, say "Not stated in the available source material" and move on.
2. Write in plain prose paragraphs, not bullet lists. 6-8 paragraphs total.
3. Use neutral, factual register — this is a knowledge base, not marketing copy.
4. Each paragraph must cover ONE of these topics, in this order:
   a. Product overview — one sentence on what the product does + one sentence on the target customer.
   b. Target customer & persona — who they are, what they care about.
   c. Core value propositions — what specific outcomes does the product deliver.
   d. Key features the AI should reference in emails — the 3-5 most cite-worthy features from the source.
   e. Tone of voice — formal vs casual; first person ("I/we") vs corporate ("Acme"); reading age; any signature phrases from the homepage.
   f. Pricing & plans — what's stated. Quote prices verbatim if mentioned.
   g. Common questions a new user might have — 3-5 likely questions, framed as "A new user might wonder…".
   h. (Optional) Anything else load-bearing — integrations, compliance, support channels.

Write the paragraphs as continuous prose. Do NOT use headers or section labels — the downstream chunker prefers flat text.`;

export interface SynthesisInput {
  /** The project name (e.g. "AcmeKit"). Used as the explicit subject in the prompt. */
  projectName: string;
  /** All the markdown content we have so far — homepage + pricing + crawled inner pages. */
  rawMarkdown: string;
}

@Injectable()
export class FounderProfileSynthesisService {
  private readonly logger = new Logger(FounderProfileSynthesisService.name);
  private readonly anthropic: Anthropic;

  constructor(config: ConfigService<Env, true>) {
    // Mirrors ClaudeExtractionClient's wiring — module-local Anthropic
    // construction keeps the providers list short and avoids the cross-
    // module ANTHROPIC_CLIENT plumbing for this single call site.
    this.anthropic = new Anthropic({
      apiKey: config.get('ANTHROPIC_API_KEY', { infer: true }),
    });
  }

  /**
   * Synthesize a founder profile from the given KB source material.
   * Returns `null` when:
   *   - source material is below the floor (would force hallucination)
   *   - the model returns an empty / unusable response
   *   - the call throws (timeout, 5xx, network)
   *
   * Callers should treat a null return as "no synthesis happened, carry on."
   */
  async synthesize(input: SynthesisInput): Promise<string | null> {
    if (input.rawMarkdown.length < MIN_SOURCE_CHARS) {
      this.logger.log(
        {
          projectName: input.projectName,
          sourceChars: input.rawMarkdown.length,
          floor: MIN_SOURCE_CHARS,
        },
        'synthesis skipped — source material below floor',
      );
      return null;
    }

    const source = truncate(input.rawMarkdown, MAX_SOURCE_CHARS);
    const userMessage =
      `Project name: ${input.projectName}\n\n` +
      `Source material (homepage + pricing + crawled inner pages, in markdown):\n\n${source}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await this.anthropic.messages.create(
        {
          model: SYNTHESIS_MODEL,
          max_tokens: MAX_TOKENS,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: userMessage }],
        },
        { signal: controller.signal },
      );
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (text.length < 400) {
        // Too short to be a 6-8 paragraph profile. The model probably
        // bailed because the source was too thin in practice; treat
        // as a non-fatal miss.
        this.logger.warn(
          { projectName: input.projectName, returnedChars: text.length },
          'synthesis returned too little content; discarding',
        );
        return null;
      }
      this.logger.log(
        {
          projectName: input.projectName,
          sourceChars: source.length,
          returnedChars: text.length,
        },
        'founder profile synthesized',
      );
      return text;
    } catch (err) {
      this.logger.warn(
        { projectName: input.projectName, err: (err as Error).message },
        'synthesis call failed; continuing without synthesized profile',
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + '\n\n[truncated]';
}
