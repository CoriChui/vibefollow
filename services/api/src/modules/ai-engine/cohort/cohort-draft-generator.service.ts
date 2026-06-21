/**
 * CohortDraftGenerator — produces a merge-tag-containing draft body for a
 * cohort signature. One LLM call → one CohortDraft → N per-user Draft rows.
 *
 * Differs from `ClaudeDraftService` in two ways:
 *   1. The system prompt instructs the model to use `{{first_name}}` (and
 *      the rest of the allow-listed tags) instead of literal names.
 *   2. The user prompt describes a COHORT profile (structural facts) rather
 *      than a single user's identity. No PII leaks into the prompt; no
 *      hallucinated names slip into the cached body.
 *
 * Cost-accounting fields are populated identically to `ClaudeDraftService`.
 */

import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import Anthropic from '@anthropic-ai/sdk';
import { parseEnv, type Env, type TriggerRule } from '@ai-revenue-manager/shared';
import { AnthropicProvider } from '../anthropic.provider.js';
import { EmbeddingAdapter } from '../embedding.adapter.js';
import { KnowledgeRagService } from '../../knowledge-base/index.js';
import type { RagQueryResultDto } from '@ai-revenue-manager/shared';
import { buildPromptCachePrefix } from '../../knowledge-base/prompt-cache-prefix.js';
import { composeSystemInstructionWithVoice } from '../prompts/voice-instructions.js';
import { computeCostMicroUsd } from '../cost-calculator.js';
import { MERGE_TAG_NAMES, validateMergeTags } from './merge-tags.js';
import { describeCohortInputs, type CohortRelevantUser } from './cohort-signature.js';
import { validateDraftContent } from '../validators/content-validator.js';
import { COMPETITORS } from '../competitors.js';
import { normalizePrimaryUrl } from '../normalize-primary-url.js';
import { pickGroundTruthCtaUrl } from '../../templates/components/resolve-cta-url.js';
import { sanitizeForPrompt } from '../prompts/build-user-prompt.js';
import type { LlmDraftOutput } from '@ai-revenue-manager/shared';

/** System prompt — tells the model to use merge tags from the allow-list. */
const COHORT_SYSTEM_INSTRUCTION = `You are a Revenue Manager assistant writing autopilot lifecycle emails.

You are generating ONE email body that will be sent to MANY users in the same cohort. To personalize the email per recipient, use these merge tags exactly as written:

  {{first_name}}                — the user's first name (e.g. "Esme")
  {{display_name}}              — full display name
  {{plan_name}}                 — their current plan
  {{days_since_signup}}         — natural-language phrase ("a couple days ago")
  {{last_action_done}}          — what they most recently completed
  {{key_actions_remaining}}     — comma-separated next steps
  {{project_name}}              — your product name
  {{founder_first_name}}        — the founder's first name
  {{opener}}                    — per-recipient opening sentence (Lever 3)
  {{raw.cta_url}}               — the CTA URL
  {{raw.cta_text}}              — the CTA button label

Structure:
  The FIRST sentence of the body MUST be exactly "{{opener}}" on its own line, followed by a blank line.
  An at-send-time service generates a single personalized sentence per recipient grounded in their
  recent events. When that service is disabled, a generic project-aware fallback fills the slot —
  either way the body must START with the {{opener}} sentence and continue naturally below it.

Rules:
  - Body: ≤150 words (counts include opener), conversational, warm.
  - Subject: ≤50 chars. No clickbait. Include {{first_name}} when it reads naturally.
  - one CTA only — use {{raw.cta_url}} and {{raw.cta_text}}.
  - Use merge tags from the list above ONLY. Do NOT invent new tags.
  - Do NOT include any literal name, email, or company — use {{first_name}}, {{project_name}}, etc.
  - never identify yourself as AI, a bot, or any automated system.
  - Ground every claim in the knowledge base. No fake urgency, no invented features, no competitors.

Output format — respond ONLY with a JSON object (no markdown fences, no extra keys):
{
  "subject_template": "string (≤50 chars, may contain merge tags)",
  "body_html_template": "string (HTML body — first line must be {{opener}})",
  "body_text_template": "string (plain-text body, ≤150 words, first line must be {{opener}})",
  "cta_text": "string (button label — plain text, not a merge tag itself)",
  "cta_url": "string (absolute URL)",
  "reasoning": "string (internal reasoning, not shown to user)",
  "confidence": number (0.0–1.0)
}`;

const CohortLlmOutputSchema = z.object({
  subject_template: z.string().min(1),
  body_html_template: z.string().min(1),
  body_text_template: z.string().min(1),
  cta_text: z.string().min(1),
  // Mirror LlmDraftOutputSchema: reject javascript:/data:/file: protocols.
  // The cohort path renders cta_url unescaped during merge-tag substitution,
  // so a bad URL here would XSS over the customer's verified DKIM domain.
  cta_url: z
    .string()
    .url()
    .refine(
      (u) => {
        try {
          return ['http:', 'https:', 'mailto:'].includes(new URL(u).protocol);
        } catch {
          return false;
        }
      },
      { message: 'cta_url protocol must be http, https, or mailto' },
    ),
  reasoning: z.string(),
  confidence: z.number().min(0).max(1),
});

type CohortLlmOutput = z.infer<typeof CohortLlmOutputSchema>;

export interface CohortDraftGenInput {
  projectId: string;
  project: {
    name: string;
    productFactsBlob: string;
    /** Founder's free-text voice & tone instructions from `Setting.voiceInstructions`. */
    voiceInstructions?: string | null;
    /** Founder-supplied homepage URL from onboarding. Ground-truth CTA target for the LLM. */
    homepageUrl?: string | null;
    /**
     * Effective email language as a BCP-47 code (Phase 2). NULL/omitted/`en` ⇒
     * no directive is emitted and the cohort body prompt stays byte-identical to
     * the legacy English output. For any other language a per-call directive
     * instructs the model to write the subject + body in that language. Lives on
     * the dynamic user-role message — NOT the cached system prefix — so the
     * per-project value never invalidates the cohort prompt cache.
     */
    language?: string | null;
  };
  triggerRule: TriggerRule;
  /** Representative user — provides structural facts. NO PII used in prompt. */
  representative: CohortRelevantUser;
}

export interface CohortDraftGenResult {
  parsed: CohortLlmOutput;
  rawResponse: Anthropic.Message;
  retrievedChunks: RagQueryResultDto[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheCreationInputTokens: number;
    costMicroUsd: number;
    model: string;
  };
}

export class CohortGenerationError extends Error {
  constructor(
    public readonly code:
      | 'LLM_API_ERROR'
      | 'INVALID_JSON'
      | 'SCHEMA_MISMATCH'
      | 'UNKNOWN_MERGE_TAG'
      | 'CONTENT_VIOLATION',
    options: { cause?: unknown; message?: string } = {},
  ) {
    super(options.message ?? code, { cause: options.cause });
    this.name = 'CohortGenerationError';
  }
}

@Injectable()
export class CohortDraftGeneratorService {
  private readonly logger = new Logger(CohortDraftGeneratorService.name);

  constructor(
    private readonly anthropicProvider: AnthropicProvider,
    private readonly rag: KnowledgeRagService,
    private readonly embeddingAdapter: EmbeddingAdapter,

    private readonly _config: ConfigService<Env, true>,
  ) {}

  async generate(input: CohortDraftGenInput): Promise<CohortDraftGenResult> {
    const env = parseEnv(process.env);

    // RAG retrieval — keyed on STRUCTURAL facts (no PII), so retrieval is
    // stable for the same cohort signature.
    const facts = describeCohortInputs(input.representative, input.triggerRule);
    const queryText = `${facts.triggerRule} ${facts.lifecycleStage} ${facts.planTier} ${facts.mostRecentKeyAction}`;
    const embedding = await this.embeddingAdapter.embedOne(queryText);
    const retrievedChunks = await this.rag.queryTopK(input.projectId, embedding, env.KB_RAG_TOP_K);

    // Cacheable prefix — system instruction + KB chunks for THIS cohort. Same
    // cohort → same chunks → same prefix → cache hits across all users
    // materialized from this cohort.
    const sortedChunks = [...retrievedChunks].sort((a, b) => a.chunkId.localeCompare(b.chunkId));
    const chunksText = sortedChunks.map((c) => `[chunk:${c.chunkId}] ${c.content}`).join('\n');
    const productFacts = `${input.project.productFactsBlob}\n\n${chunksText}`.trimEnd();

    const cacheablePrefix = buildPromptCachePrefix({
      systemInstruction: composeSystemInstructionWithVoice(
        COHORT_SYSTEM_INSTRUCTION,
        input.project.voiceInstructions,
      ),
      projectName: input.project.name,
      productFacts,
    });

    // Normalize the founder's homepage — becomes the ground-truth CTA target
    // in the prompt and the guard for the persisted cta_url.
    const primaryUrl = normalizePrimaryUrl(input.project.homepageUrl);
    const primaryUrlInstruction =
      primaryUrl != null
        ? `\nThe CTA will point to the product's homepage. Just confirm the primary URL is ${primaryUrl}.`
        : '';

    // Per-call language directive (Phase 2). Emitted only for non-`en`
    // languages so the English output stays byte-identical to the legacy
    // prompt. The code is sanitized + lowercased at the boundary; an unexpected
    // value collapses to no directive (fail-safe to English). This rides on the
    // dynamic user-role message — NOT the cached system prefix — so the
    // per-project value never invalidates the cohort prompt cache. The string
    // mirrors the per-user path (`build-user-prompt.ts`) verbatim, including the
    // no-salutation clause: a translated greeting would otherwise duplicate the
    // `{{opener}}` line the cohort body must lead with.
    const langCode = sanitizeForPrompt(input.project.language, 16).toLowerCase();
    const isNonDefaultLang = /^[a-z]{2}(-[a-z]{2})?$/.test(langCode) && langCode !== 'en';
    const languageDirective = isNonDefaultLang
      ? `\nWrite the subject and body entirely in ${langCode} (BCP-47). Do not mix languages. Do not include a salutation (the template renders the greeting separately).`
      : '';

    // User prompt — structural facts only, no PII.
    const userPrompt = `Generate a cohort email for users matching this profile:

  trigger_rule: ${facts.triggerRule}
  lifecycle_stage: ${facts.lifecycleStage}
  days_since_signup_bucket: ${facts.daysSinceSignup}
  plan_tier: ${facts.planTier}
  key_actions_count_bucket: ${facts.keyActionsCount}
  most_recent_key_action: ${facts.mostRecentKeyAction}
  engagement_bucket: ${facts.engagementBucket}
  team_size_bucket: ${facts.teamSizeBucket}
  locale: ${facts.locale}
${primaryUrlInstruction}
Generate ONE email that will be merge-tag-substituted at send time for every user matching this profile.${languageDirective}`;

    const model = env.ANTHROPIC_DRAFT_MODEL;
    const maxTokens = env.ANTHROPIC_DRAFT_MAX_TOKENS;

    let rawResponse: Anthropic.Message;
    try {
      rawResponse = await this.anthropicProvider.getClient().messages.create({
        model,
        max_tokens: maxTokens,
        system: [
          {
            type: 'text',
            text: cacheablePrefix,
            // 1h TTL — see cost-calculator.ts notes + plan §3.5.
            cache_control: { type: 'ephemeral', ttl: '1h' } as unknown as { type: 'ephemeral' },
          },
        ],
        messages: [{ role: 'user', content: userPrompt }],
      });
    } catch (err) {
      this.logger.error({ err: String(err) }, 'Cohort Anthropic call failed');
      throw new CohortGenerationError('LLM_API_ERROR', { cause: err });
    }

    // Extract + parse JSON.
    const firstBlock = rawResponse.content.find((b) => b.type === 'text');
    const rawText = firstBlock && firstBlock.type === 'text' ? firstBlock.text : '';
    const stripped = rawText
      .replace(/^\s*```json\s*\n?/i, '')
      .replace(/\n?```\s*$/i, '')
      .trim();

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(stripped);
    } catch (err) {
      // Mirror ClaudeDraftService — log a length + sha256 prefix + head/tail
      // rather than the full body. Cohort bodies don't carry recipient PII
      // (merge tags, not names), but the LLM may still emit identifiers from
      // the founder's KB. Keep the redaction posture consistent.
      const hashHex = createHash('sha256').update(rawText).digest('hex').slice(0, 8);
      const head = rawText.slice(0, 80);
      const tail = rawText.length > 160 ? rawText.slice(-80) : '';
      this.logger.warn(
        { rawTextLength: rawText.length, rawTextSha256Prefix: hashHex, head, tail },
        'Cohort: invalid JSON',
      );
      throw new CohortGenerationError('INVALID_JSON', { cause: err });
    }

    const parsed = CohortLlmOutputSchema.safeParse(rawJson);
    if (!parsed.success) {
      this.logger.warn({ zodError: parsed.error }, 'Cohort: schema mismatch');
      throw new CohortGenerationError('SCHEMA_MISMATCH', { cause: parsed.error });
    }

    // Validate that every merge tag in the output is in the allow-list. This
    // catches LLM-hallucinated tags (e.g., `{{first_name_capitalized}}`) before
    // we persist a CohortDraft with a tag that would render as empty string
    // for every recipient.
    try {
      validateMergeTags(parsed.data.subject_template, 'subject');
      validateMergeTags(parsed.data.body_html_template, 'body_html');
      validateMergeTags(parsed.data.body_text_template, 'body_text');
    } catch (err) {
      this.logger.warn(
        { err: String(err), tagAllowList: Array.from(MERGE_TAG_NAMES) },
        'Cohort: LLM emitted unknown merge tag — rejecting',
      );
      throw new CohortGenerationError('UNKNOWN_MERGE_TAG', { cause: err });
    }

    // Content validator — same rules as the per-user path (single-CTA,
    // fake-urgency phrases, AI-self-id phrases, competitor mentions, length
    // caps). We run it on the template form because the rules under check
    // here are template-level invariants (CTAs are anchored on cohort.ctaUrl,
    // not the merge tags; urgency / self-id / competitors are LLM-authored
    // text). Length checks at the substituted-output level remain the
    // responsibility of the email renderer downstream.
    const syntheticForValidation: LlmDraftOutput = {
      subject: parsed.data.subject_template,
      body_html: parsed.data.body_html_template,
      body_text: parsed.data.body_text_template,
      cta_text: parsed.data.cta_text,
      cta_url: parsed.data.cta_url,
      reasoning: parsed.data.reasoning,
      confidence: parsed.data.confidence,
      escalate_to_human: false,
      escalation_reason: null,
    };
    const validationResult = validateDraftContent(
      syntheticForValidation,
      retrievedChunks,
      COMPETITORS,
    );
    if (!validationResult.ok) {
      this.logger.warn(
        { triggerRule: input.triggerRule, violations: validationResult.violations },
        'Cohort: content validation failed — rejecting',
      );
      throw new CohortGenerationError('CONTENT_VIOLATION', {
        cause: new Error(validationResult.violations.map((v) => v.code).join(', ')),
      });
    }

    // Cost accounting.
    const usage = rawResponse.usage;
    const inputTokens = usage?.input_tokens ?? 0;
    const outputTokens = usage?.output_tokens ?? 0;
    const cacheReadInputTokens = usage?.cache_read_input_tokens ?? 0;
    const cacheCreationInputTokens = usage?.cache_creation_input_tokens ?? 0;
    const costMicroUsd = computeCostMicroUsd(model, {
      inputTokens,
      outputTokens,
      cacheReadInputTokens,
      cacheCreationInputTokens,
    });

    return {
      parsed: {
        ...parsed.data,
        cta_url: pickGroundTruthCtaUrl(parsed.data.cta_url, primaryUrl) ?? parsed.data.cta_url,
      },
      rawResponse,
      retrievedChunks,
      usage: {
        inputTokens,
        outputTokens,
        cacheReadInputTokens,
        cacheCreationInputTokens,
        costMicroUsd,
        model,
      },
    };
  }
}
