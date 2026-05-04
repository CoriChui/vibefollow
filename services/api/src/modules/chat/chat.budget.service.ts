/**
 * ChatBudgetService — monthly spend cap enforcement for in-app chat.
 *
 * The ChatBudget row (one per founder) tracks:
 *   - spentMicroUsd    — total micro-USD spent in the current yearMonth
 *   - monthlyCapMicroUsd — configurable cap (default 50_000 = $0.05 USD in schema,
 *                          but we treat the free-tier default as 500_000 = $0.50)
 *   - messagesToday    — messages sent on messagesDayKey (UTC date)
 *   - yearMonth        — current month key (yyyy-MM)
 *   - messagesDayKey   — current day key (yyyy-MM-dd)
 *
 * Tier caps (micro-USD):
 *   free — 500_000  ($0.50/mo)
 *   paid — 5_000_000 ($5.00/mo)
 *
 * No subscription_tier field exists on Founder in this schema — default everyone to 'free'.
 * The monthlyCapMicroUsd stored on the ChatBudget row takes precedence when set explicitly
 * (e.g. from admin override).
 */

import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';

const FREE_TIER_CAP_MICRO_USD = 500_000n; // $0.50
const _PAID_TIER_CAP_MICRO_USD = 5_000_000n; // $5.00 — used when billing is wired

const CAP_EXCEEDED_ERRORS = {
  errors: [
    {
      code: 'cap_exceeded',
      message: 'Monthly chat budget reached. Raise your cap in Settings → AI Assistant.',
    },
  ],
};

@Injectable()
export class ChatBudgetService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Preflight check: throw HTTP 429 if the founder has exceeded their monthly cap.
   * Creates the ChatBudget row if it does not yet exist.
   */
  async preflight(founderId: string): Promise<void> {
    const yearMonth = this.currentYearMonth();
    const cap = this.resolveMonthlyCap(founderId);

    const budget = await this.findOrCreate(founderId, yearMonth, cap);

    // Roll the yearMonth if needed (new month means fresh spend counter)
    if (budget.yearMonth !== yearMonth) {
      // New month — reset spent; update in DB on next recordSpend call
      // For the preflight check, treat it as zero spend in the new month
      return;
    }

    if (budget.spentMicroUsd >= budget.monthlyCapMicroUsd) {
      throw new HttpException(CAP_EXCEEDED_ERRORS, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /**
   * Record spend after a successful assistant turn.
   * Atomically increments spentMicroUsd and messagesToday (with day-key rollover).
   */
  async recordSpend(founderId: string, costMicroUsd: number): Promise<void> {
    const yearMonth = this.currentYearMonth();
    const dayKey = this.currentDayKey();
    const costBigInt = BigInt(Math.round(costMicroUsd));

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.chatBudget.findUnique({
        where: { founderId },
        select: {
          id: true,
          yearMonth: true,
          messagesDayKey: true,
          messagesToday: true,
        },
      });

      if (!existing) {
        const cap = this.resolveMonthlyCap(founderId);
        await tx.chatBudget.create({
          data: {
            founderId,
            yearMonth,
            monthlyCapMicroUsd: cap,
            spentMicroUsd: costBigInt,
            messagesToday: 1,
            messagesDayKey: dayKey,
          },
        });
        return;
      }

      // Determine whether to reset month/day counters
      const isNewMonth = existing.yearMonth !== yearMonth;
      const isNewDay = existing.messagesDayKey !== dayKey;

      await tx.chatBudget.update({
        where: { founderId },
        data: {
          yearMonth,
          spentMicroUsd: isNewMonth ? costBigInt : { increment: costBigInt },
          messagesToday: isNewDay || isNewMonth ? 1 : { increment: 1 },
          messagesDayKey: dayKey,
          updatedAt: new Date(),
        },
      });
    });
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────────

  private currentYearMonth(): string {
    return DateTime.utc().toFormat('yyyy-MM');
  }

  private currentDayKey(): string {
    return DateTime.utc().toFormat('yyyy-MM-dd');
  }

  /**
   * Resolve the monthly cap for the founder.
   *
   * The Founder model has no subscription_tier field in the current schema.
   * Everyone defaults to free tier ($0.50/mo). If a ChatBudget row already exists
   * with a higher cap (set via admin tooling or future billing integration),
   * that value is honoured — we only use this method for row creation.
   */
  // Note: non-async in MVP — no DB read needed since no subscription_tier on Founder.
  // Future: make async and read subscriptionTier from Founder to return PAID_TIER_CAP_MICRO_USD.
  private resolveMonthlyCap(_founderId: string): bigint {
    return FREE_TIER_CAP_MICRO_USD;
  }

  /**
   * Find the ChatBudget row for the founder, or create it if absent.
   */
  private async findOrCreate(
    founderId: string,
    yearMonth: string,
    cap: bigint,
  ): Promise<{ yearMonth: string; spentMicroUsd: bigint; monthlyCapMicroUsd: bigint }> {
    const existing = await this.prisma.chatBudget.findUnique({
      where: { founderId },
      select: {
        yearMonth: true,
        spentMicroUsd: true,
        monthlyCapMicroUsd: true,
      },
    });

    if (existing) return existing;

    const dayKey = this.currentDayKey();
    return this.prisma.chatBudget.create({
      data: {
        founderId,
        yearMonth,
        monthlyCapMicroUsd: cap,
        spentMicroUsd: 0n,
        messagesToday: 0,
        messagesDayKey: dayKey,
      },
      select: {
        yearMonth: true,
        spentMicroUsd: true,
        monthlyCapMicroUsd: true,
      },
    });
  }
}
