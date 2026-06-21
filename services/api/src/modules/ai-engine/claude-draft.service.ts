/**
 * ClaudeDraftService
 *
 * Orchestrates the full LLM-call pipeline for generating a personalized draft:
 *   1. Compute a query embedding (lifecycle + rule + traits).
 *   2. Retrieve top-K KB chunks via KnowledgeRagService.
 *   3. Build the cacheable system prefix via buildPromptCachePrefix.
 *   4. Call the Anthropic Messages API with the cached prefix + dynamic user prompt.
 *   5. Parse and Zod-validate the response; throw DraftGenerationError on failure.
 *
 * Requirements: REQ-044, REQ-045, REQ-047
 */

import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { Env, LlmDraftOutput, RagQueryResultDto } from '@ai-revenue-manager/shared';
import { LlmDraftOutputSchema } from '@ai-revenue-manager/shared';
import type { LifecycleStage, TriggerRule } from '@ai-revenue-manager/shared';
import { parseEnv } from '@ai-revenue-manager/shared';
import { KnowledgeRagService } from '../knowledge-base/index.js';
import { buildPromptCachePrefix } from '../knowledge-base/prompt-cache-prefix.js';
import { SYSTEM_INSTRUCTION } from './prompts/system-prompt.js';
import { composeSystemInstructionWithVoice } from './prompts/voice-instructions.js';
import { buildAssistantUserPrompt } from './prompts/build-user-prompt.js';
import type { RecentEvent } from './prompts/format-recent-activity.js';
import { DraftGenerationError } from './claude-draft.errors.js';
import { AnthropicProvider } from './anthropic.provider.js';
import { EmbeddingAdapter } from './embedding.adapter.js';
import { sanitizeBodyHtmlLinks } from './sanitize-body-html-links.js';

export interface DraftGenInput {
  projectId: string;
  project: {
    name: string;
    productFactsBlob: string;
    timezone?: string;
    /** Founder's free-text voice & tone instructions from `Setting.voiceInstructions`. */
    voiceInstructions?: string | null;
    /**
     * Rendered voice-fine-tune block from `BrandProfile.voiceFineTune`,
     * already converted to the compact prompt format by
     * `VoiceFineTuneService.renderForPrompt`. NULL/empty for projects on
     * lower plans or that haven't uploaded a corpus yet.
     */
    voiceFineTuneBlock?: string | null;
    /**
     * The project's primary URL (homepage) supplied as ground truth for the
     * LLM's CTA target. The CTA will always resolve to this URL's origin root
     * (paths are discarded by pickGroundTruthCtaUrl). Already normalized to an
     * absolute http(s) URL —
     * the orchestrator runs `normalizePrimaryUrl(project.homepageUrl)`
     * before passing it in. NULL when the founder skipped onboarding step 1
     * or typed a value that couldn't be coerced into a valid URL.
     */
    primaryUrl?: string | null;
    /**
     * Founder-chosen display name for the AI revenue manager (default
     * "Reese"). Surfaced to Claude as part of the dynamic user prompt so
     * the model adopts the persona — kept off the cached system block so
     * a rename doesn't invalidate the prompt cache.
     */
    assistantName?: string | null;
    /**
     * Effective email language as a BCP-47 code (Phase 2). NULL/omitted ⇒ `en`.
     * Threaded into the dynamic user prompt (NOT the cached system block) so the
     * per-project value never invalidates the prompt cache. The model is told to
     * write the subject + body in this language.
     */
    language?: string | null;
  };
  trackedUser: {
    lifecycle: LifecycleStage;
    trait_summary: string;
    key_actions_done: number;
    days_since_signup: number;
    recent_events?: RecentEvent[];
    /**
     * Plan denormalization — written by ingest when a `subscription_changed`
     * event lands. Surfaced in the user prompt so Claude can reference plan
     * tier and billing cycle without inferring from the event payload diff.
     */
    plan_name?: string | null;
    plan_interval?: string | null;
    /** Cents (e.g. 9900 = $99). Rendered in dollars in the prompt. */
    plan_mrr?: number | null;
  };
  triggerRule: TriggerRule;
  /**
   * When generating a draft as step N of a multi-touch sequence, pass the
   * step position so the prompt can instruct Claude to vary the email
   * instead of repeating itself touch over touch. Omitted for single-shot
   * rules.
   */
  sequenceStep?: {
    stepNumber: number;
    totalSteps: number;
    previousSubject?: string | null;
    hoursSincePreviousStep?: number | null;
  };
}

export interface DraftGenResult {
  parsed: LlmDraftOutput;
  rawResponse: Anthropic.Message;
  retrievedChunks: RagQueryResultDto[];
}

@Injectable()
export class ClaudeDraftService {
  private readonly logger = new Logger(ClaudeDraftService.name);

  constructor(
    private readonly anthropicProvider: AnthropicProvider,
    private readonly rag: KnowledgeRagService,
    private readonly embeddingAdapter: EmbeddingAdapter,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async generateDraft(input: DraftGenInput): Promise<DraftGenResult> {
    const env = parseEnv(process.env);

    // Step 1: Compute query embedding
    const queryText = `${input.trackedUser.lifecycle} ${input.triggerRule} ${input.trackedUser.trait_summary}`;
    const embedding = await this.embeddingAdapter.embedOne(queryText);

    // Step 2: RAG retrieval
    const topK = env.KB_RAG_TOP_K;
    const retrievedChunks = await this.rag.queryTopK(input.projectId, embedding, topK);

    // Step 3: Build the cacheable prefix.
    //
    // CURRENT STATUS (Phase 1 of cohort-based-draft-generation plan):
    //   The prefix INCLUDES the per-user RAG top-K chunks so the system block
    //   crosses Anthropic's 2048-token minimum cache-eligible size. As a side
    //   effect, the prefix bytes vary per user (different RAG retrievals) and
    //   the cache invalidates on each call — `cache_creation_input_tokens` fires
    //   on every call, `cache_read_input_tokens` stays 0. The TTL marker below
    //   is wire-correct and ready for Phase 2 to exploit.
    //
    // PLANNED FIX (Phase 2 cohort path, docs/cohort-based-draft-generation.md
    // §3.5): per cohort, the prefix becomes stable across all users in the
    // cohort, and `cache_read_input_tokens` will dominate. The fix is therefore
    // an architectural concern, not a tweak to this file.
    //
    // Sort chunks by chunkId for byte-stable ordering across calls within the
    // SAME (project, user, rule) — so the rare same-user-retried case still
    // benefits from cache.
    const sortedChunks = [...retrievedChunks].sort((a, b) => a.chunkId.localeCompare(b.chunkId));
    const chunksText = sortedChunks.map((c) => `[chunk:${c.chunkId}] ${c.content}`).join('\n');
    const productFacts = `${input.project.productFactsBlob}\n\n${chunksText}`.trimEnd();

    const cacheablePrefix = buildPromptCachePrefix({
      systemInstruction: composeSystemInstructionWithVoice(
        SYSTEM_INSTRUCTION,
        input.project.voiceInstructions,
        input.project.voiceFineTuneBlock,
      ),
      projectName: input.project.name,
      productFacts,
    });

    // Step 4: Call Anthropic Messages API with prompt caching on the system block
    const model = env.ANTHROPIC_DRAFT_MODEL;
    const maxTokens = env.ANTHROPIC_DRAFT_MAX_TOKENS;

    const userPrompt = buildAssistantUserPrompt({
      lifecycle: input.trackedUser.lifecycle,
      trait_summary: input.trackedUser.trait_summary,
      key_actions_done: input.trackedUser.key_actions_done,
      days_since_signup: input.trackedUser.days_since_signup,
      trigger_rule: input.triggerRule,
      rag_chunks: retrievedChunks,
      recent_events: input.trackedUser.recent_events,
      project_timezone: input.project.timezone,
      plan_name: input.trackedUser.plan_name ?? null,
      plan_interval: input.trackedUser.plan_interval ?? null,
      plan_mrr: input.trackedUser.plan_mrr ?? null,
      primary_url: input.project.primaryUrl ?? null,
      assistant_name: input.project.assistantName ?? null,
      language: input.project.language ?? null,
      ...(input.sequenceStep ? { sequence_step: input.sequenceStep } : {}),
    });

    let rawResponse: Anthropic.Message;
    try {
      rawResponse = await this.anthropicProvider.getClient().messages.create({
        model,
        max_tokens: maxTokens,
        system: [
          {
            type: 'text',
            text: cacheablePrefix,
            // 1h TTL (2× write, 0.1× read) is the right choice for the cohort
            // tick fan-out: 25–500 generations within one hourly cron, all
            // sharing the same system prompt + KB chunks. See cost-calculator.ts
            // for the math + docs/cohort-based-draft-generation.md §3.5.
            //
            // The `ttl` field is accepted on the wire but `CacheControlEphemeral`
            // on @anthropic-ai/sdk@0.39 doesn't expose it (the type was extended
            // around SDK 0.50+). Cast through `unknown` rather than upgrading the
            // SDK in this Phase-1 PR — SDK upgrade is its own coordinated change.
            // TODO(sdk-upgrade): drop the cast once @anthropic-ai/sdk ≥ 0.50.
            cache_control: { type: 'ephemeral', ttl: '1h' } as unknown as { type: 'ephemeral' },
          },
        ],
        messages: [
          {
            role: 'user',
            content: userPrompt,
          },
        ],
      });
    } catch (err) {
      this.logger.error({ error: String(err) }, 'Anthropic API call failed');
      throw new DraftGenerationError({ code: 'API_ERROR', cause: err });
    }

    // Step 5: Extract text block and parse JSON
    const firstBlock = rawResponse.content.find((block) => block.type === 'text');
    const rawText = firstBlock && firstBlock.type === 'text' ? firstBlock.text : '';

    // Claude routinely wraps JSON in a ```json fenced code block despite system
    // instructions asking for raw JSON. Strip the fence before parsing — naive
    // JSON.parse fails on `\`\`\`json\n{...}\n\`\`\`` and rejects every draft
    // even when the content itself is well-formed.
    const stripped = stripJsonFence(rawText);

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(stripped);
    } catch (err) {
      // Don't emit the full LLM body — it may carry subject + body_text +
      // the recipient's first name. Log just enough to debug a malformed
      // response: a length + sha256 prefix (so we can correlate with the
      // raw transcript captured elsewhere if needed) plus the head/tail
      // slice (first/last 80 chars) that almost always shows the JSON
      // syntax problem.
      const hashHex = createHash('sha256').update(rawText).digest('hex').slice(0, 8);
      const head = rawText.slice(0, 80);
      const tail = rawText.length > 160 ? rawText.slice(-80) : '';
      this.logger.warn(
        { rawTextLength: rawText.length, rawTextSha256Prefix: hashHex, head, tail },
        'Claude response was not valid JSON',
      );
      throw new DraftGenerationError({ code: 'INVALID_JSON', cause: err });
    }

    const parseResult = LlmDraftOutputSchema.safeParse(rawJson);
    if (!parseResult.success) {
      this.logger.warn({ zodError: parseResult.error }, 'Claude response failed Zod validation');
      throw new DraftGenerationError({ code: 'SCHEMA_MISMATCH', cause: parseResult.error });
    }

    // Post-validation pass: Claude's `body_html` is a raw string (Zod can't
    // see into it), but it frequently contains inline `<a href="#">…</a>`
    // CTAs when Claude has no real URL to point at — see the VibeSEO
    // incident on 2026-05-27. Rewrite those broken anchors to use the
    // validated `cta_url` instead so a broken email never ships.
    const linkFix = sanitizeBodyHtmlLinks(parseResult.data.body_html, parseResult.data.cta_url);
    if (linkFix.fixedCount > 0) {
      this.logger.warn(
        {
          projectId: input.projectId,
          triggerRule: input.triggerRule,
          fixedCount: linkFix.fixedCount,
          fixedSamples: linkFix.fixedSamples,
          fallbackUrl: parseResult.data.cta_url,
        },
        'Rewrote broken hrefs in Claude-generated body_html',
      );
    }
    const sanitized = {
      ...parseResult.data,
      body_html: linkFix.html,
    };

    return {
      parsed: sanitized,
      rawResponse,
      retrievedChunks,
    };
  }
}

/**
 * Strip a leading / trailing markdown fence (` ```json ... ``` ` or plain ` ``` `)
 * from Claude's response so JSON.parse can consume it. Returns the input
 * unchanged when no fence is detected. Trims whitespace as a side effect because
 * JSON.parse tolerates it but matching is cleaner without it.
 */
export function stripJsonFence(input: string): string {
  const trimmed = input.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}
