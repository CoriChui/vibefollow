/**
 * Frequency-preset gate.
 *
 * Enforces per-user draft frequency limits based on the project's FrequencyPreset:
 *   - lite:       ≤ 1 draft / 7 days AND ≥ 5 days since last draft
 *   - balanced:   ≤ 2 drafts / 7 days AND ≥ 48 h since last draft
 *   - aggressive: ≤ 3-4 drafts / 7 days AND ≥ 24 h since last draft
 *
 * All date math uses Luxon. Tests run with TZ=UTC.
 */

import { DateTime } from 'luxon';
import { PrismaService } from '../../../database/prisma.service.js';

export interface FrequencyPresetGateInput {
  trackedUserId: string;
  frequencyPreset: 'lite' | 'balanced' | 'aggressive';
}

export interface FrequencyPresetGateResult {
  pass: boolean;
  reason?: string;
}

interface FrequencyRule {
  maxPerWeek: number;
  minIntervalHours: number;
}

const PRESET_RULES: Record<'lite' | 'balanced' | 'aggressive', FrequencyRule> = {
  lite: { maxPerWeek: 1, minIntervalHours: 5 * 24 },
  balanced: { maxPerWeek: 2, minIntervalHours: 48 },
  aggressive: { maxPerWeek: 4, minIntervalHours: 24 },
};

/**
 * Loads the user's recent drafts from Prisma and applies frequency rules.
 */
export async function frequencyPresetGate(
  input: FrequencyPresetGateInput,
  prisma: PrismaService,
): Promise<FrequencyPresetGateResult> {
  const { trackedUserId, frequencyPreset } = input;
  const rule = PRESET_RULES[frequencyPreset];
  const now = DateTime.utc();
  const windowStart = now.minus({ days: 7 }).toJSDate();

  const draftsInWindow = await prisma.draft.findMany({
    where: {
      trackedUserId,
      createdAt: { gte: windowStart },
    },
    select: { createdAt: true },
    orderBy: { createdAt: 'desc' },
  });

  // Check weekly count limit.
  if (draftsInWindow.length >= rule.maxPerWeek) {
    return { pass: false, reason: 'weekly_limit_reached' };
  }

  // Check minimum interval since the last draft.
  if (draftsInWindow.length > 0) {
    const lastDraftAt = DateTime.fromJSDate(draftsInWindow[0].createdAt, { zone: 'UTC' });
    const hoursSinceLast = now.diff(lastDraftAt, 'hours').hours;
    if (hoursSinceLast < rule.minIntervalHours) {
      return { pass: false, reason: 'min_interval_not_elapsed' };
    }
  }

  return { pass: true };
}
