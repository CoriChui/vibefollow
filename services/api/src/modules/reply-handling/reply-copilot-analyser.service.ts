/**
 * ReplyCopilotAnalyserService
 *
 * Single Anthropic Haiku call (claude-haiku-4-5, ANTHROPIC_CHAT_MODEL) with forced
 * tool-use 'classify_extract_draft' to simultaneously classify tone, intent, extract
 * structured data, and draft a reply suggestion.
 *
 * Fire-and-forget contract (analyse):
 *  - MUST NOT throw upward.
 *  - All failures result in Reply.state = 'failed' via markFailed().
 *
 * Cost constraint:
 *  - max_tokens=800 per call.
 *  - cache_control:ephemeral on system block.
 *  - Single call per reply — no retry loops with different prompts.
 */

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';
import { ReplyCopilotOutputSchema } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { ToneAnthropicProvider } from './tone-anthropic.provider.js';
import { detectExplicitUnsubscribe } from './explicit-unsubscribe.detector.js';
import { REPLY_COPILOT_SYSTEM_PROMPT } from './prompts/reply-copilot-system-prompt.js';

/** Intents that warrant generating a reply draft for founder review. */
const DRAFT_ELIGIBLE_INTENTS = new Set([
  'interested',
  'objection',
  'question',
  'meeting_request',
  'support_issue',
]);

/** JSON schema for the classify_extract_draft tool. */
const CLASSIFY_EXTRACT_DRAFT_INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    tone: {
      type: 'string',
      enum: ['positive', 'neutral', 'negative'],
      description: 'The overall tone of the inbound reply.',
    },
    intent: {
      type: 'string',
      enum: [
        'interested',
        'objection',
        'question',
        'meeting_request',
        'unsubscribe_intent',
        'support_issue',
        'out_of_office',
        'other',
      ],
      description: 'The primary intent of the inbound reply.',
    },
    reasoning: {
      type: 'string',
      minLength: 1,
      description: 'Concise explanation of the tone and intent classification.',
    },
    extractedData: {
      type: 'object',
      description: 'Structured data extracted from the reply.',
      properties: {
        meetingProposals: {
          type: 'array',
          items: { type: 'string' },
          description: 'Specific dates or times proposed for a meeting.',
        },
        requestedFeatures: {
          type: 'array',
          items: { type: 'string' },
          description: 'Product features the user explicitly requests.',
        },
        blockers: {
          type: 'array',
          items: { type: 'string' },
          description: 'Obstacles preventing adoption (e.g. missing integration, price).',
        },
        competitorMentions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Competitor product names mentioned by the user.',
        },
      },
      additionalProperties: false,
    },
    draftBody: {
      type: ['string', 'null'],
      description:
        'Suggested reply body (≤200 chars). null for unsubscribe_intent or out_of_office.',
    },
  },
  required: ['tone', 'intent', 'reasoning', 'draftBody'],
  additionalProperties: false,
};

@Injectable()
export class ReplyCopilotAnalyserService {
  private readonly logger = new Logger(ReplyCopilotAnalyserService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly toneAnthropicProvider: ToneAnthropicProvider,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Classify tone + intent, extract structured data, and optionally create a ReplyDraft.
   *
   * Side effects (all in a single $transaction):
   *  - Reply: tone, toneReasoning, intent, extractedData, state='analysed', analysedAt.
   *  - If tone=negative: TrackedUser negativelyRepliedAt, engagementScore -25, traits.
   *  - If intent=unsubscribe_intent AND detector matches: upsert Suppression
   *    with status='unsubscribe' AND cascade TrackedUser.lifecycleStage='unsubscribed'
   *    (REQ-100 — reply-driven and one-click unsubscribes produce the same terminal state).
   *  - If intent in DRAFT_ELIGIBLE_INTENTS: create ReplyDraft.
   *
   * Never throws. Failure → Reply.state='failed'.
   */
  async analyse(replyId: string): Promise<void> {
    // ── 1. Load Reply ─────────────────────────────────────────────────────────
    let reply: {
      id: string;
      projectId: string;
      trackedUserId: string;
      fromEmail: string;
      bodyText: string;
    } | null;

    try {
      reply = await this.prisma.reply.findUnique({
        where: { id: replyId },
        select: {
          id: true,
          projectId: true,
          trackedUserId: true,
          fromEmail: true,
          bodyText: true,
        },
      });
    } catch (err) {
      this.logger.warn(
        { replyId, err },
        'ReplyCopilotAnalyserService.analyse: failed to load Reply — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    if (!reply) {
      this.logger.warn(
        { replyId },
        'ReplyCopilotAnalyserService.analyse: Reply not found — skipping',
      );
      return;
    }

    // ── 2. Anthropic call ─────────────────────────────────────────────────────
    const model = this.config.get('ANTHROPIC_CHAT_MODEL', { infer: true });
    const client = this.toneAnthropicProvider.getClient();

    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model,
        max_tokens: 800,
        system: [
          {
            type: 'text',
            text: REPLY_COPILOT_SYSTEM_PROMPT,
            cache_control: { type: 'ephemeral' },
          },
        ],
        tools: [
          {
            name: 'classify_extract_draft',
            description:
              'Classify tone and intent, extract structured data, and suggest a reply draft.',
            input_schema: CLASSIFY_EXTRACT_DRAFT_INPUT_SCHEMA,
          },
        ],
        tool_choice: { type: 'tool', name: 'classify_extract_draft' },
        messages: [
          {
            role: 'user',
            content: `Analyse this inbound reply:\n\n${reply.bodyText}`,
          },
        ],
      });
    } catch (err) {
      this.logger.warn(
        { replyId, err },
        'ReplyCopilotAnalyserService.analyse: Anthropic API call failed — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    // ── 3. Extract and validate tool_use block ────────────────────────────────
    const toolUseBlock = response.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
    );

    if (!toolUseBlock) {
      this.logger.warn(
        { replyId, content: response.content },
        'ReplyCopilotAnalyserService.analyse: no tool_use block in response — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    const parseResult = ReplyCopilotOutputSchema.safeParse(toolUseBlock.input);
    if (!parseResult.success) {
      this.logger.warn(
        { replyId, zodError: parseResult.error },
        'ReplyCopilotAnalyserService.analyse: Zod validation failed — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    const { tone, intent, reasoning, extractedData, draftBody } = parseResult.data;

    // ── 4. Persist in single transaction ──────────────────────────────────────
    try {
      await this.prisma.$transaction(async (tx) => {
        // 4a. Update Reply
        await tx.reply.update({
          where: { id: replyId },
          data: {
            tone,
            toneReasoning: reasoning,
            intent,
            extractedData: (extractedData as Prisma.InputJsonValue | undefined) ?? Prisma.DbNull,
            state: 'analysed',
            analysedAt: new Date(),
          },
        });

        // 4b. If negative tone: apply TrackedUser side effects (ported from ToneAnalyserService)
        if (tone === 'negative') {
          const trackedUser = await tx.trackedUser.findUniqueOrThrow({
            where: { id: reply.trackedUserId },
            select: { traits: true },
          });

          const existingTraits =
            typeof trackedUser.traits === 'object' && trackedUser.traits !== null
              ? (trackedUser.traits as Record<string, unknown>)
              : {};

          await tx.trackedUser.update({
            where: { id: reply.trackedUserId },
            data: {
              negativelyRepliedAt: new Date(),
              engagementScore: { decrement: 25 },
              traits: { ...existingTraits, unsubscribe_candidate: true },
            },
          });
        }

        // 4c. If unsubscribe_intent AND detector matches: upsert Suppression
        //     with status='unsubscribe' AND cascade lifecycleStage='unsubscribed'.
        //
        // The cascade is required for REQ-100 compliance — reply-driven
        // unsubscribes must produce the same terminal state as one-click
        // unsubscribes so audience filters that gate on
        // `lifecycleStage = 'unsubscribed'` work uniformly. Using
        // `SuppressionStatus.unsubscribe` (rather than the prior
        // `user_request_inbound`) makes the cascade-eligible set explicit
        // and mirrors SuppressionService.suppress() exactly. The `source`
        // field preserves the reply-inbound attribution for audit.
        if (intent === 'unsubscribe_intent') {
          const detectorResult = detectExplicitUnsubscribe(reply.bodyText);
          if (detectorResult.matches) {
            await tx.suppression.upsert({
              where: {
                projectId_emailLower: {
                  projectId: reply.projectId,
                  emailLower: reply.fromEmail.toLowerCase(),
                },
              },
              create: {
                projectId: reply.projectId,
                emailLower: reply.fromEmail.toLowerCase(),
                status: 'unsubscribe',
                source: 'reply_inbound',
                reason: replyId,
              },
              update: {
                status: 'unsubscribe',
                source: 'reply_inbound',
                reason: replyId,
              },
            });

            const cascaded = await tx.trackedUser.updateMany({
              where: {
                projectId: reply.projectId,
                email: { equals: reply.fromEmail, mode: 'insensitive' },
                lifecycleStage: { not: 'unsubscribed' },
              },
              data: { lifecycleStage: 'unsubscribed' },
            });

            this.logger.log(
              { replyId, email: reply.fromEmail, lifecycleCascaded: cascaded.count },
              'ReplyCopilotAnalyserService: reply-driven unsubscribe — suppression + lifecycle cascaded',
            );
          } else {
            this.logger.log(
              { replyId },
              'ReplyCopilotAnalyserService: intent=unsubscribe_intent but detector did not match — suppression skipped',
            );
          }
        }

        // 4d. Create ReplyDraft for draft-eligible intents
        if (DRAFT_ELIGIBLE_INTENTS.has(intent) && draftBody !== null) {
          await tx.replyDraft.create({
            data: {
              replyId,
              projectId: reply.projectId,
              bodyText: draftBody,
              status: 'pending',
            },
          });

          this.logger.log({ replyId, intent }, 'ReplyCopilotAnalyserService: ReplyDraft created');
        }
        // 4e. unsubscribe_intent / out_of_office: no ReplyDraft
      });

      this.logger.log(
        { replyId, tone, intent },
        `ReplyCopilotAnalyserService: reply analysed — tone=${tone} intent=${intent}`,
      );
    } catch (err) {
      this.logger.warn(
        { replyId, err },
        'ReplyCopilotAnalyserService.analyse: DB transaction failed — marking failed',
      );
      await this.markFailed(replyId);
    }
  }

  /**
   * Re-generate a reply draft for an already-analysed reply.
   *
   * Does NOT re-classify the reply. Reuses existing intent. Makes a fresh Anthropic call
   * to get a new draftBody, then persists a new ReplyDraft with status=pending.
   *
   * Throws BadRequestException('intent_not_eligible') if intent is not in DRAFT_ELIGIBLE_INTENTS.
   */
  async draftOnly(
    replyId: string,
  ): Promise<{ replyDraftId: string; bodyText: string; intent: string }> {
    const reply = await this.prisma.reply.findUniqueOrThrow({
      where: { id: replyId },
      select: {
        id: true,
        projectId: true,
        trackedUserId: true,
        fromEmail: true,
        bodyText: true,
        intent: true,
      },
    });

    if (!reply.intent || !DRAFT_ELIGIBLE_INTENTS.has(reply.intent)) {
      throw new BadRequestException('intent_not_eligible');
    }

    // Make a fresh Anthropic call for a new draft body
    const model = this.config.get('ANTHROPIC_CHAT_MODEL', { infer: true });
    const client = this.toneAnthropicProvider.getClient();

    const response = await client.messages.create({
      model,
      max_tokens: 800,
      system: [
        {
          type: 'text',
          text: REPLY_COPILOT_SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ],
      tools: [
        {
          name: 'classify_extract_draft',
          description:
            'Classify tone and intent, extract structured data, and suggest a reply draft.',
          input_schema: CLASSIFY_EXTRACT_DRAFT_INPUT_SCHEMA,
        },
      ],
      tool_choice: { type: 'tool', name: 'classify_extract_draft' },
      messages: [
        {
          role: 'user',
          content: `Analyse this inbound reply:\n\n${reply.bodyText}`,
        },
      ],
    });

    const toolUseBlock = response.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
    );

    if (!toolUseBlock) {
      throw new Error('ReplyCopilotAnalyserService.draftOnly: no tool_use block in response');
    }

    const parseResult = ReplyCopilotOutputSchema.safeParse(toolUseBlock.input);
    if (!parseResult.success) {
      throw new Error(
        `ReplyCopilotAnalyserService.draftOnly: Zod validation failed — ${parseResult.error.message}`,
      );
    }

    const { draftBody } = parseResult.data;

    if (!draftBody) {
      throw new BadRequestException('intent_not_eligible');
    }

    const replyDraft = await this.prisma.replyDraft.create({
      data: {
        replyId,
        projectId: reply.projectId,
        bodyText: draftBody,
        status: 'pending',
      },
    });

    return {
      replyDraftId: replyDraft.id,
      bodyText: replyDraft.bodyText,
      intent: reply.intent,
    };
  }

  /** Sets Reply.state = 'failed'. Best-effort — errors are swallowed. */
  private async markFailed(replyId: string): Promise<void> {
    try {
      await this.prisma.reply.update({
        where: { id: replyId },
        data: { state: 'failed' },
      });
    } catch (err) {
      this.logger.error({ replyId, err }, 'ReplyCopilotAnalyserService.markFailed: itself failed');
    }
  }
}
