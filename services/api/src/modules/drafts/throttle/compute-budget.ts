/**
 * computeHourlyBudget — composes the three throttle signals into a
 * single per-project hourly send cap that the deadline-cron uses on
 * each tick.
 *
 * The composition:
 *
 *   base       = PLAN_HOURLY_SEND_BUDGET[project.plan]
 *   warmup     = warmupHourlyBudget(domain.dkim_verified_at)   // null after day 21
 *   ceiling    = warmup === null ? base : min(base, warmup)
 *   health     = fetchProjectHealth(projectId).multiplier      // 1 / 0.5 / 0
 *   budget     = floor(ceiling × health)
 *
 * The min() between base and warmup is intentional: a Scale customer
 * who verifies a fresh domain still warms up — they don't get to
 * firehose week 1 just because they paid for the higher tier. Once
 * past day 21 the warmup returns null and the plan ceiling governs.
 *
 * The `reasons` field is purely diagnostic — logged from the
 * processor so a founder asking "why did only 10 of my 100 pending
 * drafts auto-send this hour?" gets a clear answer.
 */

import type { PrismaService } from '../../../database/prisma.service.js';
import { PLAN_HOURLY_SEND_BUDGET, type Plan } from '@ai-revenue-manager/shared';
import { warmupHourlyBudget } from './warmup.js';
import { fetchProjectHealth, type HealthMultiplier } from './health-check.js';

export interface BudgetInputs {
  projectId: string;
  plan: Plan;
  dkimVerifiedAt: Date | null;
}

export interface BudgetResult {
  /** Final cap the cron should respect this hour. */
  budget: number;
  /** Plan-level ceiling (before warmup + health). */
  base: number;
  /** Warmup-curve ceiling, or null when past day 21. */
  warmup: number | null;
  /** The effective ceiling before health multiplier (min of base + warmup). */
  ceiling: number;
  /** Health multiplier applied to the ceiling. */
  multiplier: HealthMultiplier;
  /** Human-readable trail of why the budget landed where it did. */
  reasons: string[];
}

export async function computeHourlyBudget(
  prisma: PrismaService,
  inputs: BudgetInputs,
  now: Date = new Date(),
): Promise<BudgetResult> {
  const base = PLAN_HOURLY_SEND_BUDGET[inputs.plan];
  const warmup = warmupHourlyBudget(inputs.dkimVerifiedAt, now);
  const ceiling = warmup === null ? base : Math.min(base, warmup);

  const health = await fetchProjectHealth(prisma, inputs.projectId, now);
  const budget = Math.floor(ceiling * health.multiplier);

  const reasons: string[] = [];
  if (warmup !== null && warmup < base) {
    reasons.push(`warmup_cap:${warmup}`);
  }
  if (base <= (warmup ?? Infinity)) {
    reasons.push(`plan_cap:${base}`);
  }
  for (const r of health.reasons) {
    reasons.push(r);
  }

  return {
    budget,
    base,
    warmup,
    ceiling,
    multiplier: health.multiplier,
    reasons,
  };
}
