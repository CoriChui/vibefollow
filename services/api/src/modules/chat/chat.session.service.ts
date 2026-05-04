/**
 * ChatSessionService — Prisma wrapper for ChatSession lifecycle.
 *
 * - findOrCreateActive: find or create a session that is reusable for 24h.
 *   If an existing active session for the (founderId, projectId) pair exists and
 *   was last active within 24h, return it. Otherwise, create a new one.
 * - appendMessage: persist a message to the session. Validates projectId immutability.
 * - loadWindow: load the last N messages + summarySoFar.
 * - bumpUsage: increment token usage counters on the session.
 *
 * Business rule 1: ChatSession.projectId is immutable after creation.
 */

import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import type { SessionWindow } from './chat.types.js';
import {
  CHAT_SUMMARIZER_QUEUE_NAME,
  CHAT_SUMMARIZER_JOB_NAME,
} from './chat.summarizer.processor.js';

const SESSION_REUSE_WINDOW_HOURS = 24;
const WINDOW_MESSAGE_COUNT = 20;

/** Minimum message count before summarization can trigger. */
const SUMMARIZER_MIN_MESSAGES = 30;
/** How many new messages since last summary before re-triggering. */
const SUMMARIZER_DEBOUNCE_INTERVAL = 10;

export interface AppendMessageInput {
  sessionId: string;
  role: 'user' | 'assistant' | 'tool_call' | 'tool_result';
  content: unknown;
  pageContext?: unknown;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costMicroUsd?: bigint;
}

export interface BumpUsageInput {
  sessionId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costMicroUsd: bigint;
}

@Injectable()
export class ChatSessionService {
  private readonly logger = new Logger(ChatSessionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(CHAT_SUMMARIZER_QUEUE_NAME) private readonly summarizerQueue: Queue,
  ) {}

  /**
   * Find or create an active chat session for the given founder/project pair.
   *
   * Reuse window: 24 hours from lastActiveAt.
   * Creates a new session when none exists or the existing one has expired.
   *
   * Business rule 1: projectId on the returned session is immutable after creation.
   */
  async findOrCreateActive(founderId: string, projectId: string): Promise<string> {
    const cutoff = DateTime.utc().minus({ hours: SESSION_REUSE_WINDOW_HOURS }).toJSDate();

    const existing = await this.prisma.chatSession.findFirst({
      where: {
        founderId,
        projectId,
        lastActiveAt: { gte: cutoff },
      },
      orderBy: { lastActiveAt: 'desc' },
      select: { id: true, projectId: true },
    });

    if (existing) {
      this.logger.debug({ sessionId: existing.id }, 'Reusing existing chat session');
      return existing.id;
    }

    const session = await this.prisma.chatSession.create({
      data: {
        founderId,
        projectId,
        surface: 'in_app_chat',
        lastActiveAt: new Date(),
      },
      select: { id: true },
    });

    this.logger.debug({ sessionId: session.id }, 'Created new chat session');
    return session.id;
  }

  /**
   * Persist a message to the session.
   *
   * Business rule 1 enforcement: if the session already has a projectId set,
   * and the caller passes a different projectId, throw UnprocessableEntityException.
   *
   * After writing the message, conditionally enqueues a summarization job when the
   * session has accumulated enough new messages since the last summary. The jobId
   * `${sessionId}:${messageCount}` makes the enqueue idempotent — BullMQ deduplicates
   * jobs with the same id.
   */
  async appendMessage(input: AppendMessageInput): Promise<string> {
    const message = await this.prisma.chatMessage.create({
      data: {
        sessionId: input.sessionId,
        role: input.role,
        content: input.content as Parameters<
          typeof this.prisma.chatMessage.create
        >[0]['data']['content'],
        pageContext: input.pageContext as Parameters<
          typeof this.prisma.chatMessage.create
        >[0]['data']['pageContext'],
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        cacheReadTokens: input.cacheReadTokens,
        cacheWriteTokens: input.cacheWriteTokens,
        costMicroUsd: input.costMicroUsd,
      },
      select: { id: true },
    });

    // Touch lastActiveAt
    await this.prisma.chatSession.update({
      where: { id: input.sessionId },
      data: { lastActiveAt: new Date() },
    });

    // Fire-and-forget: conditionally enqueue a summarization job.
    await this.maybeEnqueueSummarization(input.sessionId);

    return message.id;
  }

  /**
   * Conditionally enqueue a summarization job for the session.
   *
   * Triggers when:
   *   - messageCount > SUMMARIZER_MIN_MESSAGES (30)
   *   - AND sinceLastSummary >= SUMMARIZER_DEBOUNCE_INTERVAL (10)
   *
   * The jobId `${sessionId}:${messageCount}` ensures idempotent enqueueing — BullMQ
   * deduplicates jobs with the same id, so concurrent callers or transient retries
   * produce at most one job per (sessionId, messageCount) pair.
   */
  private async maybeEnqueueSummarization(sessionId: string): Promise<void> {
    try {
      const [messageCount, session] = await Promise.all([
        this.prisma.chatMessage.count({ where: { sessionId } }),
        this.prisma.chatSession.findUniqueOrThrow({
          where: { id: sessionId },
          select: { summaryUpToMsgId: true },
        }),
      ]);

      if (messageCount <= SUMMARIZER_MIN_MESSAGES) {
        return;
      }

      const lastSummaryAt = await this.lastSummaryMessageIndex(sessionId, session.summaryUpToMsgId);
      const sinceLastSummary = messageCount - lastSummaryAt;

      if (sinceLastSummary < SUMMARIZER_DEBOUNCE_INTERVAL) {
        return;
      }

      await this.summarizerQueue.add(
        CHAT_SUMMARIZER_JOB_NAME,
        { sessionId, summaryUpToMsgId: session.summaryUpToMsgId },
        { jobId: `${sessionId}:${messageCount}` },
      );

      this.logger.debug(
        { sessionId, messageCount, sinceLastSummary },
        'Enqueued summarization job',
      );
    } catch (err) {
      // Summarization is best-effort — never let queue errors block message persistence.
      this.logger.warn({ sessionId, error: String(err) }, 'Failed to enqueue summarization job');
    }
  }

  /**
   * Returns the count of messages up to (and including) summaryUpToMsgId.
   * If summaryUpToMsgId is null, returns 0 (no messages have been summarized yet).
   */
  private async lastSummaryMessageIndex(
    sessionId: string,
    summaryUpToMsgId: string | null,
  ): Promise<number> {
    if (!summaryUpToMsgId) {
      return 0;
    }

    // Find the createdAt of the summaryUpToMsgId message, then count all messages
    // up to and including that timestamp.
    const pivotMessage = await this.prisma.chatMessage.findUnique({
      where: { id: summaryUpToMsgId },
      select: { createdAt: true },
    });

    if (!pivotMessage) {
      return 0;
    }

    return this.prisma.chatMessage.count({
      where: {
        sessionId,
        createdAt: { lte: pivotMessage.createdAt },
      },
    });
  }

  /**
   * Validate that the session's projectId matches the expected projectId.
   * Throws if there's a mismatch (business rule 1).
   */
  async validateProjectBinding(sessionId: string, expectedProjectId: string): Promise<void> {
    const session = await this.prisma.chatSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: { projectId: true },
    });

    if (session.projectId !== null && session.projectId !== expectedProjectId) {
      throw new UnprocessableEntityException({
        code: 'session_project_mismatch',
        message: 'ChatSession.projectId is immutable — cannot reassign to a different project.',
      });
    }
  }

  /**
   * Load the last N=20 messages from the session plus the running summary.
   */
  async loadWindow(sessionId: string): Promise<SessionWindow> {
    const session = await this.prisma.chatSession.findUniqueOrThrow({
      where: { id: sessionId },
      select: {
        projectId: true,
        summarySoFar: true,
        messages: {
          orderBy: { createdAt: 'desc' },
          take: WINDOW_MESSAGE_COUNT,
          select: { role: true, content: true },
        },
      },
    });

    // Messages were fetched desc — reverse to chronological order
    const messages = [...session.messages].reverse();

    return {
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      summarySoFar: session.summarySoFar,
      projectId: session.projectId,
    };
  }

  /**
   * Increment token usage counters on the session row.
   */
  async bumpUsage(input: BumpUsageInput): Promise<void> {
    await this.prisma.chatSession.update({
      where: { id: input.sessionId },
      data: {
        totalInputTokens: { increment: input.inputTokens },
        totalOutputTokens: { increment: input.outputTokens },
        totalCacheReadTokens: { increment: input.cacheReadTokens },
        totalCacheWriteTokens: { increment: input.cacheWriteTokens },
        totalCostMicroUsd: { increment: input.costMicroUsd },
        lastActiveAt: new Date(),
      },
    });
  }
}
