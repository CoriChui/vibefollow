/**
 * ChatSummarizerProcessor — BullMQ worker for the chat-summarizer queue.
 *
 * Compresses messages older than the live N=20 window into ChatSession.summarySoFar.
 * Runs fire-and-forget: enqueued by ChatSessionService.appendMessage after every
 * debounce threshold (>30 messages, every 10 new messages since last summary).
 *
 * Idempotency:
 *   The job carries the current summaryUpToMsgId at enqueue time. If the session's
 *   summaryUpToMsgId has already advanced past the candidate cutoff (a prior job ran),
 *   we skip the Anthropic call entirely.
 *
 * Atomicity:
 *   The summarySoFar update and summaryUpToMsgId pointer advance are committed in a
 *   single Prisma transaction alongside the cost increment on the session row.
 */

import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import type Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CostTracker } from './cost-tracker.js';
import { SUMMARIZER_SYSTEM_PROMPT } from './summarizer-prompt.js';

export const CHAT_SUMMARIZER_QUEUE_NAME = 'chat-summarizer';
export const CHAT_SUMMARIZER_JOB_NAME = 'summarize';

const LIVE_WINDOW_SIZE = 20;
const SUMMARIZER_MAX_TOKENS = 800;

export interface SummarizerJobData {
  sessionId: string;
  summaryUpToMsgId: string | null;
}

@Processor(CHAT_SUMMARIZER_QUEUE_NAME)
export class ChatSummarizerProcessor extends WorkerHost {
  private readonly logger = new Logger(ChatSummarizerProcessor.name);
  private readonly costTracker = new CostTracker();

  constructor(
    private readonly anthropicProvider: AnthropicProvider,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {
    super();
  }

  async process(job: Job<SummarizerJobData>): Promise<void> {
    const { sessionId, summaryUpToMsgId: enqueuedSummaryUpToMsgId } = job.data;

    this.logger.debug({ sessionId, enqueuedSummaryUpToMsgId }, 'Starting summarization job');

    // 1. Load the session with all messages ordered chronologically
    const session = await this.prisma.chatSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: {
        summaryUpToMsgId: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, role: true, content: true },
        },
      },
    });

    const totalMessages = session.messages.length;

    // 2. Idempotency check: if we have fewer than LIVE_WINDOW_SIZE + 1 messages,
    //    there is nothing outside the live window to summarize.
    if (totalMessages <= LIVE_WINDOW_SIZE) {
      this.logger.debug(
        { sessionId, totalMessages },
        'Not enough messages to summarize — skipping',
      );
      return;
    }

    // Determine the cutoff index: messages to summarize are [0..cutoffIndex).
    // The live window is the last LIVE_WINDOW_SIZE messages.
    const cutoffIndex = totalMessages - LIVE_WINDOW_SIZE;
    const candidateCutoffMsgId = session.messages[cutoffIndex - 1]?.id;

    if (!candidateCutoffMsgId) {
      this.logger.warn(
        { sessionId, cutoffIndex },
        'Could not determine cutoff message id — skipping',
      );
      return;
    }

    // 2b. Idempotency: if the session's summaryUpToMsgId is already the candidate
    //     cutoff (or a later message), a previous job has already summarized up to this
    //     point. Skip the Anthropic call.
    if (session.summaryUpToMsgId !== null) {
      const currentIdx = session.messages.findIndex((m) => m.id === session.summaryUpToMsgId);
      const candidateIdx = cutoffIndex - 1;
      if (currentIdx >= candidateIdx) {
        this.logger.debug(
          { sessionId, currentSummaryUpToMsgId: session.summaryUpToMsgId, candidateCutoffMsgId },
          'Already summarized up to candidate — skipping (idempotent)',
        );
        return;
      }
    }

    // 3. Build messages array for Anthropic from older-than-window messages only
    const messagesForSummary = session.messages.slice(0, cutoffIndex);
    const anthropicMessages: Anthropic.Messages.MessageParam[] = messagesForSummary
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content:
          typeof m.content === 'string'
            ? m.content
            : (m.content as unknown as Anthropic.Messages.ContentBlock[]),
      }));

    if (anthropicMessages.length === 0) {
      this.logger.debug({ sessionId }, 'No user/assistant messages to summarize — skipping');
      return;
    }

    // 4. Call Anthropic
    const model = this.config.get('ANTHROPIC_CHAT_MODEL', { infer: true });
    const client = this.anthropicProvider.getClient();

    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model,
        max_tokens: SUMMARIZER_MAX_TOKENS,
        system: [
          {
            type: 'text',
            text: SUMMARIZER_SYSTEM_PROMPT,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: anthropicMessages,
      });
    } catch (err) {
      this.logger.error({ sessionId, error: String(err) }, 'Anthropic summarization call failed');
      throw err;
    }

    // 5. Parse the text block from the response
    const textBlock = response.content.find((b) => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') {
      this.logger.warn(
        { sessionId, content: response.content },
        'No text block in summarizer response',
      );
      return;
    }
    const summarySoFar = textBlock.text;

    // 6. Compute cost
    const usage = response.usage;
    const cacheReadTokens =
      (usage as { cache_read_input_tokens?: number | null }).cache_read_input_tokens ?? 0;
    const cacheWriteTokens =
      (usage as { cache_creation_input_tokens?: number | null }).cache_creation_input_tokens ?? 0;
    const costMicroUsd = this.costTracker.compute({
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens,
      cacheWriteTokens,
      model,
    });

    // 7. Persist summarySoFar + summaryUpToMsgId + bump usage atomically
    await this.prisma.$transaction(async (tx) => {
      await tx.chatSession.update({
        where: { id: sessionId },
        data: {
          summarySoFar,
          summaryUpToMsgId: candidateCutoffMsgId,
          totalInputTokens: { increment: usage.input_tokens },
          totalOutputTokens: { increment: usage.output_tokens },
          totalCacheReadTokens: { increment: cacheReadTokens },
          totalCacheWriteTokens: { increment: cacheWriteTokens },
          totalCostMicroUsd: { increment: BigInt(costMicroUsd) },
        },
      });
    });

    this.logger.debug(
      { sessionId, summaryUpToMsgId: candidateCutoffMsgId, costMicroUsd },
      'Summarization complete',
    );
  }
}
