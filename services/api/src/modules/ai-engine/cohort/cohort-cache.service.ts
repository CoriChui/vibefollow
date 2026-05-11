/**
 * CohortCache — fetch a fresh CohortDraft or generate a new one.
 *
 * Cache contract (see docs/cohort-based-draft-generation.md §3.6):
 *   - keyed on (projectId, triggerRule, signature) — unique without generatedAt
 *   - TTL 24h; lookup filters `expiresAt > now()`
 *   - Postgres advisory lock keyed on the hashed key serializes the LLM call
 *     so concurrent ticks don't both spend on the same signature
 *   - UPSERT-on-conflict overwrites the existing row when its TTL elapsed
 */

import { Injectable, Logger } from '@nestjs/common';
import { DateTime } from 'luxon';
import type { CohortDraft, TriggerRule, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';

export const COHORT_TTL_HOURS = 24;

@Injectable()
export class CohortCacheService {
  private readonly logger = new Logger(CohortCacheService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Find a fresh (non-expired) CohortDraft for the key. Returns null on miss. */
  async findFresh(
    projectId: string,
    triggerRule: TriggerRule,
    signature: string,
    now: Date = new Date(),
  ): Promise<CohortDraft | null> {
    return this.prisma.cohortDraft.findFirst({
      where: {
        projectId,
        triggerRule,
        signature,
        expiresAt: { gt: now },
      },
    });
  }

  /**
   * UPSERT a freshly-generated CohortDraft. `expiresAt` defaults to `now + 24h`.
   *
   * Uses Prisma's `upsert` on the `(projectId, triggerRule, signature)` unique
   * constraint. If a row exists (whether expired or not), it's overwritten —
   * we'd only call this method after a `findFresh` miss, so an "exists" hit
   * means a concurrent tick beat us (rare; advisory lock minimizes this).
   *
   * Returns the persisted row.
   */
  async upsert(
    args: {
      projectId: string;
      triggerRule: TriggerRule;
      signature: string;
      subjectTemplate: string;
      bodyHtmlTemplate: string;
      bodyTextTemplate: string;
      ctaText: string;
      ctaUrl: string;
      reasoning: string;
      confidence: number;
      prompt: Prisma.InputJsonValue;
      retrievedChunks: Prisma.InputJsonValue;
      llmInputTokens: number;
      llmCachedInputTokens: number;
      llmCacheCreationTokens: number;
      llmOutputTokens: number;
      llmCostMicroUsd: number;
      llmModel: string;
    },
    now: Date = new Date(),
  ): Promise<CohortDraft> {
    const expiresAt = DateTime.fromJSDate(now).plus({ hours: COHORT_TTL_HOURS }).toJSDate();

    const data = {
      subjectTemplate: args.subjectTemplate,
      bodyHtmlTemplate: args.bodyHtmlTemplate,
      bodyTextTemplate: args.bodyTextTemplate,
      ctaText: args.ctaText,
      ctaUrl: args.ctaUrl,
      reasoning: args.reasoning,
      confidence: args.confidence,
      prompt: args.prompt,
      retrievedChunks: args.retrievedChunks,
      llmInputTokens: args.llmInputTokens,
      llmCachedInputTokens: args.llmCachedInputTokens,
      llmCacheCreationTokens: args.llmCacheCreationTokens,
      llmOutputTokens: args.llmOutputTokens,
      llmCostMicroUsd: args.llmCostMicroUsd,
      llmModel: args.llmModel,
      generatedAt: now,
      expiresAt,
    };

    return this.prisma.cohortDraft.upsert({
      where: {
        projectId_triggerRule_signature: {
          projectId: args.projectId,
          triggerRule: args.triggerRule,
          signature: args.signature,
        },
      },
      create: {
        projectId: args.projectId,
        triggerRule: args.triggerRule,
        signature: args.signature,
        ...data,
      },
      update: data,
    });
  }

  /**
   * Run `fn` inside a transaction holding a Postgres advisory lock keyed on
   * `(projectId, triggerRule, signature)`. Serializes concurrent
   * findOrGenerate calls so they don't both invoke Anthropic for the same
   * signature.
   *
   * Returns whatever `fn` returns. The lock is released automatically on
   * transaction commit/rollback (we use the *transaction-scoped* variant,
   * `pg_advisory_xact_lock`).
   *
   * The lock key is a 64-bit hash of the canonical string; collision risk
   * across distinct (project, rule, signature) tuples within a single tick
   * is effectively zero.
   *
   * IMPORTANT: `fn` typically includes a 5–15s Anthropic call. We override
   * Prisma's default 5s interactive-transaction timeout to 60s so the lock
   * survives the LLM call. (Default would expire mid-call → "Transaction
   * already closed" + duplicate-spend race.)
   */
  async withSignatureLock<T>(
    projectId: string,
    triggerRule: TriggerRule,
    signature: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        const key = `${projectId}:${triggerRule}:${signature}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
        return fn();
      },
      // 60s timeout — covers Sonnet generation (~15s typical) + 4x headroom.
      { timeout: 60_000, maxWait: 5_000 },
    );
  }
}
