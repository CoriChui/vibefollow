/**
 * VoiceCampaignParserService — turns a voice transcript into a
 * structured campaign proposal that the founder can review on the
 * inline confirmation card (M3 of chat-first onboarding).
 *
 * Pipeline placement: stage 3 of the voice campaign flow.
 *   capture → transcribe → ✅PARSE → confirm → fire → success
 *
 * Calls Claude with a single tool that has a JSONSchema input. Claude
 * is forced to invoke the tool exactly once via `tool_choice =
 * {type: 'tool', name}`, so the model's job is reduced to filling in
 * the structured fields rather than generating prose. The tool is
 * never actually executed server-side — its input is the parser's
 * output.
 *
 * Why Claude (not gpt-4o-transcribe): transcription returns text;
 * understanding intent + extracting audience criteria + writing
 * email drafts is a different problem. We reuse the same Anthropic
 * provider used by draft generation.
 *
 * Confidence < 0.4 → caller short-circuits to "show transcript +
 * ask founder to type" fallback. See spec §9 risk #1.
 */

import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';

const PARSER_MODEL_DEFAULT = 'claude-sonnet-4-6';
const PARSER_MAX_TOKENS = 2048;
const TOOL_NAME = 'propose_voice_campaign';

/**
 * Pre-flight context surfaced to the parser. Existing audiences let
 * Claude match by name + filter expression rather than reinventing
 * the criteria every time. Project name + plan inform tone.
 */
export interface ParseContext {
  projectId: string;
  projectName: string;
  /** Existing audience names + filter expressions on this project. */
  existingAudiences: Array<{ id: string; name: string; filterExpression: string }>;
}

/**
 * Tool-call payload. Mirrors the schema authored in the Claude tool
 * definition below — keep them in sync.
 */
export interface VoiceCampaignProposal {
  audience: {
    /** Set when matching one of the existing audiences. */
    matchExisting?: { audienceId: string; name: string };
    /** Set when proposing a new audience to be created. */
    newCriteria?: { name: string; filterExpression: string };
    estimatedSize: number;
  };
  sequence: {
    name: string;
    steps: Array<{
      stepNumber: number;
      delayHours: number;
      subject: string;
      body: string;
    }>;
  };
  /** Founder's intent — ad-hoc one-off blast or recurring sequence. */
  oneShotInferred: boolean;
  /** 0–1, model's self-reported confidence in the proposal. */
  confidence: number;
  /** Plain-language reasoning surfaced to the founder via "Why?" expandable. */
  reasoning: string;
}

@Injectable()
export class VoiceCampaignParserService {
  private readonly logger = new Logger(VoiceCampaignParserService.name);
  private readonly model: string;

  constructor(
    private readonly anthropic: AnthropicProvider,
    config: ConfigService<Env, true>,
  ) {
    // Reuse the chat model env to pin a single Claude model across the
    // voice + chat surfaces. Voice is parser-style: needs reasoning,
    // not just stylistic flair, so Sonnet (not Haiku) is the floor.
    const configured = config.get('ANTHROPIC_CHAT_MODEL_SONNET' as never, {
      infer: true,
    });
    this.model = configured ?? PARSER_MODEL_DEFAULT;
  }

  /**
   * Pass the transcript + pre-flight context to Claude and return the
   * structured proposal. Throws on transport / parse error so the
   * caller can render a "the assistant couldn't read your campaign,
   * try again" surface.
   */
  async parse(transcript: string, context: ParseContext): Promise<VoiceCampaignProposal> {
    const systemPrompt = buildSystemPrompt(context);
    const userPrompt = transcript.trim();
    if (userPrompt.length === 0) {
      throw new Error('Transcript is empty after trim.');
    }

    const response = await this.anthropic.getClient().messages.create({
      model: this.model,
      max_tokens: PARSER_MAX_TOKENS,
      system: systemPrompt,
      tools: [VOICE_CAMPAIGN_TOOL],
      tool_choice: { type: 'tool', name: TOOL_NAME },
      messages: [{ role: 'user', content: userPrompt }],
    });

    const toolUse = response.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
    );
    if (!toolUse || toolUse.name !== TOOL_NAME) {
      this.logger.error(
        { stopReason: response.stop_reason },
        'Claude did not invoke the voice-campaign tool',
      );
      throw new Error(`Parser response did not include a ${TOOL_NAME} tool call`);
    }

    const parsed = coerceProposal(toolUse.input);
    this.logger.log(
      {
        projectId: context.projectId,
        confidence: parsed.confidence,
        oneShot: parsed.oneShotInferred,
        audienceMatch: parsed.audience.matchExisting?.name ?? null,
        stepCount: parsed.sequence.steps.length,
      },
      'voice campaign parsed',
    );
    return parsed;
  }
}

// ── Internal helpers ─────────────────────────────────────────────────────────

function buildSystemPrompt(ctx: ParseContext): string {
  const audienceList =
    ctx.existingAudiences.length === 0
      ? '(none yet — propose a `newCriteria` block instead of matchExisting)'
      : ctx.existingAudiences
          .map((a) => `  - id=${a.id} · name="${a.name}" · filter=\`${a.filterExpression}\``)
          .join('\n');

  return [
    `You translate a founder's spoken campaign brief into a structured proposal.`,
    `Project: ${ctx.projectName}.`,
    ``,
    `Existing audiences on this project (prefer matchExisting over newCriteria when the founder's intent aligns with one):`,
    audienceList,
    ``,
    `Rules:`,
    `- Call the propose_voice_campaign tool exactly once.`,
    `- Set oneShotInferred=true when the founder used language like "send", "blast", "one-time", "for this week only".`,
    `- Set oneShotInferred=false when they used setup language like "auto-send to all", "set up a sequence", "from now on".`,
    `- Confidence < 0.4 means you could not parse the intent. The frontend will fall back to a typed input.`,
    `- The sequence should have 1–3 steps. Step 1 always has delayHours=0. Subsequent steps have realistic delays (24–168h).`,
    `- Reasoning is one to three sentences. Make it concrete about what you matched, what you inferred, and what you might be wrong about.`,
  ].join('\n');
}

/**
 * The Claude tool definition. Keep the JSONSchema and the
 * VoiceCampaignProposal interface in sync — when one changes, edit
 * both. The tool is never executed; we extract `input` from the
 * tool_use block and treat it as the parser's output.
 */
const VOICE_CAMPAIGN_TOOL: Anthropic.Tool = {
  name: TOOL_NAME,
  description:
    "Propose an audience + email sequence based on a founder's voice transcript. Always invoked exactly once per request.",
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['audience', 'sequence', 'oneShotInferred', 'confidence', 'reasoning'],
    properties: {
      audience: {
        type: 'object',
        additionalProperties: false,
        required: ['estimatedSize'],
        properties: {
          matchExisting: {
            type: 'object',
            additionalProperties: false,
            required: ['audienceId', 'name'],
            properties: {
              audienceId: {
                type: 'string',
                description: 'UUID of an existing audience on this project.',
              },
              name: { type: 'string' },
            },
          },
          newCriteria: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'filterExpression'],
            properties: {
              name: { type: 'string', maxLength: 80 },
              filterExpression: {
                type: 'string',
                description:
                  'Audience filter expression in the same grammar used by trigger rules. Example: "event:trial_signup AND last_active < -14d".',
              },
            },
          },
          estimatedSize: {
            type: 'integer',
            minimum: 0,
            description: 'Approximate user count this audience covers.',
          },
        },
      },
      sequence: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'steps'],
        properties: {
          name: { type: 'string', maxLength: 120 },
          steps: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['stepNumber', 'delayHours', 'subject', 'body'],
              properties: {
                stepNumber: { type: 'integer', minimum: 1, maximum: 3 },
                delayHours: { type: 'integer', minimum: 0, maximum: 720 },
                subject: { type: 'string', maxLength: 140 },
                body: { type: 'string', maxLength: 4000 },
              },
            },
          },
        },
      },
      oneShotInferred: {
        type: 'boolean',
        description:
          'True for ad-hoc one-off blasts; false for recurring sequences that should keep catching new matching users over time.',
      },
      confidence: {
        type: 'number',
        minimum: 0,
        maximum: 1,
        description:
          'Self-reported parsing confidence. Below 0.4 the frontend will discard the proposal and ask the founder to type instead.',
      },
      reasoning: {
        type: 'string',
        minLength: 10,
        maxLength: 600,
        description:
          'Plain-language explanation surfaced under a "Why?" expandable on the confirmation card.',
      },
    },
  },
};

function coerceProposal(raw: unknown): VoiceCampaignProposal {
  // Anthropic SDK gives `input` as `unknown`; the schema constraints
  // above mean we can safely cast, but we still re-validate the
  // structural invariants the type relies on. A malformed payload
  // throws so the caller can surface the error.
  const r = raw as Partial<VoiceCampaignProposal>;
  if (!r.audience || !r.sequence) {
    throw new Error('Parser response missing audience or sequence block');
  }
  if (typeof r.confidence !== 'number' || typeof r.oneShotInferred !== 'boolean') {
    throw new Error('Parser response missing confidence or oneShotInferred');
  }
  if (typeof r.reasoning !== 'string' || r.reasoning.length < 10) {
    throw new Error('Parser response missing reasoning');
  }
  if (!Array.isArray(r.sequence.steps) || r.sequence.steps.length === 0) {
    throw new Error('Parser response has no sequence steps');
  }
  return r as VoiceCampaignProposal;
}
