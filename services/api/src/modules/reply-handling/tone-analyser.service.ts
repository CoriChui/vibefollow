/**
 * ToneAnalyserService
 *
 * Classifies the tone of a persisted Reply using the Anthropic Messages API
 * (tools / structured-output pattern) and updates the Reply and, when negative,
 * the TrackedUser in the same Prisma transaction.
 *
 * Fire-and-forget contract: this service MUST NOT throw upward. All errors are
 * caught and result in Reply.state = 'failed'.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';
import { ToneClassificationSchema, parseEnv } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { ToneAnthropicProvider } from './tone-anthropic.provider.js';
import { TONE_SYSTEM_PROMPT } from './prompts/tone-system-prompt.js';

/** JSON Schema shape mirroring ToneClassificationSchema for use with Anthropic tools. */
const CLASSIFY_REPLY_INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    tone: {
      type: 'string',
      enum: ['positive', 'neutral', 'negative'],
      description: 'The tone classification of the reply.',
    },
    reasoning: {
      type: 'string',
      minLength: 1,
      description: 'A concise explanation of why this tone was chosen.',
    },
  },
  required: ['tone', 'reasoning'],
  additionalProperties: false,
};

@Injectable()
export class ToneAnalyserService {
  private readonly logger = new Logger(ToneAnalyserService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly toneAnthropicProvider: ToneAnthropicProvider,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Classify the tone of a Reply by its ID.
   *
   * Side effects:
   *  - On success: sets Reply.tone, Reply.toneReasoning, Reply.state='analysed', Reply.analysedAt.
   *  - On negative tone: additionally sets TrackedUser.negativelyRepliedAt, decrements
   *    TrackedUser.engagementScore by 25, and sets traits.unsubscribe_candidate = true.
   *  - On any failure: sets Reply.state='failed'. Never throws.
   */
  async analyse(replyId: string): Promise<void> {
    // Load the Reply row — we need bodyText and trackedUserId.
    let reply: { id: string; bodyText: string; trackedUserId: string } | null;
    try {
      reply = await this.prisma.reply.findUnique({
        where: { id: replyId },
        select: { id: true, bodyText: true, trackedUserId: true },
      });
    } catch (err) {
      this.logger.warn(
        { replyId, err },
        'ToneAnalyserService: failed to load Reply — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    if (!reply) {
      this.logger.warn({ replyId }, 'ToneAnalyserService: Reply not found — skipping');
      return;
    }

    // Call Anthropic Messages API with classify_reply tool.
    const env = parseEnv(process.env);
    const model = env.ANTHROPIC_DRAFT_MODEL;
    const client = this.toneAnthropicProvider.getClient();

    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model,
        max_tokens: 256,
        system: [
          {
            type: 'text',
            text: TONE_SYSTEM_PROMPT,
            cache_control: { type: 'ephemeral' },
          },
        ],
        tools: [
          {
            name: 'classify_reply',
            description: 'Classify the tone of an inbound email reply.',
            input_schema: CLASSIFY_REPLY_INPUT_SCHEMA,
          },
        ],
        tool_choice: { type: 'tool', name: 'classify_reply' },
        messages: [
          {
            role: 'user',
            content: `Classify the tone of this reply:\n\n${reply.bodyText}`,
          },
        ],
      });
    } catch (err) {
      this.logger.warn(
        { replyId, err },
        'ToneAnalyserService: Anthropic API call failed — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    // Extract the tool_use block.
    const toolUseBlock = response.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
    );

    if (!toolUseBlock) {
      this.logger.warn(
        { replyId, content: response.content },
        'ToneAnalyserService: no tool_use block in response — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    // Validate with ToneClassificationSchema.
    const parseResult = ToneClassificationSchema.safeParse(toolUseBlock.input);
    if (!parseResult.success) {
      this.logger.warn(
        { replyId, zodError: parseResult.error },
        'ToneAnalyserService: tool_use input failed Zod validation — marking failed',
      );
      await this.markFailed(replyId);
      return;
    }

    const { tone, reasoning } = parseResult.data;

    // Persist the result in a transaction. If tone is negative, also update TrackedUser.
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.reply.update({
          where: { id: replyId },
          data: {
            tone,
            toneReasoning: reasoning,
            state: 'analysed',
            analysedAt: new Date(),
          },
        });

        if (tone === 'negative') {
          // Load current TrackedUser traits to merge unsubscribe_candidate in.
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
      });

      this.logger.log({ replyId, tone }, `ToneAnalyserService: reply classified — tone=${tone}`);
    } catch (err) {
      this.logger.warn({ replyId, err }, 'ToneAnalyserService: DB update failed — marking failed');
      await this.markFailed(replyId);
    }
  }

  /** Sets Reply.state = 'failed'. Best-effort — errors are swallowed. */
  private async markFailed(replyId: string): Promise<void> {
    try {
      await this.prisma.reply.update({
        where: { id: replyId },
        data: { state: 'failed' },
      });
    } catch (err) {
      this.logger.error({ replyId, err }, 'ToneAnalyserService: markFailed itself failed');
    }
  }
}
