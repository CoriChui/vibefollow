/**
 * COGS (Cost-of-Goods-Sold) service — aggregates LLM spend per founder
 * for a given calendar month and joins MRR from the founder's plan, so
 * the admin dashboard can show gross margin per customer.
 *
 * Cost sources rolled up:
 *   - Draft.llmCostMicroUsd       (autopilot draft generation)
 *   - CohortDraft.llmCostMicroUsd (cohort-mode generation)
 *   - ChatSession.totalCostMicroUsd (founder-facing chat agent)
 *
 * AgentAction.costMicroUsd is intentionally excluded — most tool calls
 * are free; the underlying LLM cost is already counted on the parent
 * ChatMessage / ChatSession.
 *
 * micro-USD = millionths of a dollar. 1_000_000 = $1.
 */

import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../../database/prisma.service.js';
import { PLAN_PRICES_MONTHLY_USD, type Plan } from '@ai-revenue-manager/shared';

export interface CogsRow {
  founderId: string;
  founderEmail: string;
  founderName: string | null;
  plan: Plan;
  /** Monthly MRR in USD (0 for trial, null for enterprise/contact-priced). */
  mrrUsd: number | null;
  /** Total LLM cost in USD this month. */
  costUsd: number;
  /** Breakdown of cost sources in USD. */
  costBreakdownUsd: {
    drafts: number;
    cohortDrafts: number;
    chat: number;
  };
  /** Pooled active-nurtured-users this month across founder's projects. */
  activeNurturedUsers: number;
  /** mrr - cost (USD). null when mrrUsd is null. */
  grossMarginUsd: number | null;
  /** (mrr - cost) / mrr * 100. null when mrrUsd is null or 0. */
  grossMarginPercent: number | null;
}

export interface CogsSummary {
  yearMonth: string;
  rows: CogsRow[];
  totals: {
    mrrUsd: number;
    costUsd: number;
    grossMarginUsd: number;
    grossMarginPercent: number | null;
  };
}

@Injectable()
export class CogsService {
  constructor(private readonly prisma: PrismaService) {}

  async getCogs(yearMonth: string): Promise<CogsSummary> {
    // Month window in UTC. yearMonth = "YYYY-MM".
    const monthStart = DateTime.fromFormat(yearMonth, 'yyyy-MM', { zone: 'utc' });
    if (!monthStart.isValid) {
      throw new Error(`Invalid yearMonth: ${yearMonth}`);
    }
    const monthStartJs = monthStart.toJSDate();
    const monthEndJs = monthStart.plus({ months: 1 }).toJSDate();

    // Pull all founders (we show even $0 trial founders so admins can
    // see who's burning cost without paying yet).
    const founders = await this.prisma.founder.findMany({
      select: { id: true, email: true, name: true, plan: true },
      orderBy: { createdAt: 'asc' },
    });
    if (founders.length === 0) {
      return {
        yearMonth,
        rows: [],
        totals: { mrrUsd: 0, costUsd: 0, grossMarginUsd: 0, grossMarginPercent: null },
      };
    }

    const founderIds = founders.map((f) => f.id);

    // ── Drafts cost per founder (join via project.founderId) ──────────
    const draftAggs = await this.prisma.draft.groupBy({
      by: ['projectId'],
      where: { createdAt: { gte: monthStartJs, lt: monthEndJs } },
      _sum: { llmCostMicroUsd: true },
    });
    // Need project → founderId for the rollup
    const projectsByFounder = await this.prisma.project.findMany({
      where: { founderId: { in: founderIds } },
      select: { id: true, founderId: true },
    });
    const projectFounder = new Map<string, string>();
    for (const p of projectsByFounder) projectFounder.set(p.id, p.founderId);

    const draftCost = new Map<string, bigint>();
    for (const row of draftAggs) {
      const founderId = projectFounder.get(row.projectId);
      if (!founderId) continue;
      const v = BigInt(row._sum?.llmCostMicroUsd ?? 0);
      draftCost.set(founderId, (draftCost.get(founderId) ?? 0n) + v);
    }

    // ── Cohort drafts cost per founder ────────────────────────────────
    const cohortAggs = await this.prisma.cohortDraft.groupBy({
      by: ['projectId'],
      where: { generatedAt: { gte: monthStartJs, lt: monthEndJs } },
      _sum: { llmCostMicroUsd: true },
    });
    const cohortCost = new Map<string, bigint>();
    for (const row of cohortAggs) {
      const founderId = projectFounder.get(row.projectId);
      if (!founderId) continue;
      const v = BigInt(row._sum?.llmCostMicroUsd ?? 0);
      cohortCost.set(founderId, (cohortCost.get(founderId) ?? 0n) + v);
    }

    // ── Chat session cost per founder ─────────────────────────────────
    const chatAggs = await this.prisma.chatSession.groupBy({
      by: ['founderId'],
      where: {
        founderId: { in: founderIds },
        updatedAt: { gte: monthStartJs, lt: monthEndJs },
      },
      _sum: { totalCostMicroUsd: true },
    });
    const chatCost = new Map<string, bigint>();
    for (const row of chatAggs) {
      chatCost.set(row.founderId, BigInt(row._sum?.totalCostMicroUsd ?? 0));
    }

    // ── Pooled active-nurtured users per founder ──────────────────────
    const usageRows = await this.prisma.monthlyUsage.findMany({
      where: {
        yearMonth,
        project: { founderId: { in: founderIds } },
      },
      select: { activeNurturedUsers: true, project: { select: { founderId: true } } },
    });
    const usageByFounder = new Map<string, number>();
    for (const row of usageRows) {
      usageByFounder.set(
        row.project.founderId,
        (usageByFounder.get(row.project.founderId) ?? 0) + row.activeNurturedUsers,
      );
    }

    // ── Compose rows ──────────────────────────────────────────────────
    const rows: CogsRow[] = founders.map((founder) => {
      const draftsUsd = microToUsd(draftCost.get(founder.id) ?? 0n);
      const cohortDraftsUsd = microToUsd(cohortCost.get(founder.id) ?? 0n);
      const chatUsd = microToUsd(chatCost.get(founder.id) ?? 0n);
      const costUsd = draftsUsd + cohortDraftsUsd + chatUsd;
      const mrrUsd = PLAN_PRICES_MONTHLY_USD[founder.plan];
      const grossMarginUsd = mrrUsd === null ? null : mrrUsd - costUsd;
      const grossMarginPercent =
        mrrUsd === null || mrrUsd <= 0 ? null : Math.round(((mrrUsd - costUsd) / mrrUsd) * 100);
      return {
        founderId: founder.id,
        founderEmail: founder.email,
        founderName: founder.name,
        plan: founder.plan,
        mrrUsd,
        costUsd: round2(costUsd),
        costBreakdownUsd: {
          drafts: round2(draftsUsd),
          cohortDrafts: round2(cohortDraftsUsd),
          chat: round2(chatUsd),
        },
        activeNurturedUsers: usageByFounder.get(founder.id) ?? 0,
        grossMarginUsd: grossMarginUsd === null ? null : round2(grossMarginUsd),
        grossMarginPercent,
      };
    });

    // Sort by descending cost — admins want the expensive customers up top.
    rows.sort((a, b) => b.costUsd - a.costUsd);

    const totalMrr = rows.reduce((s, r) => s + (r.mrrUsd ?? 0), 0);
    const totalCost = rows.reduce((s, r) => s + r.costUsd, 0);
    const totalMargin = totalMrr - totalCost;
    return {
      yearMonth,
      rows,
      totals: {
        mrrUsd: round2(totalMrr),
        costUsd: round2(totalCost),
        grossMarginUsd: round2(totalMargin),
        grossMarginPercent: totalMrr > 0 ? Math.round((totalMargin / totalMrr) * 100) : null,
      },
    };
  }
}

function microToUsd(micro: bigint): number {
  return Number(micro) / 1_000_000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
