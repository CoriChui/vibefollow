/**
 * TriggerEvaluator service.
 *
 * Orchestrates all 8 rule matchers, then applies do-not-send gate and
 * frequency-preset gate per matched user. Returns the list of survivors
 * that are eligible for draft generation.
 *
 * Seam note: this evaluator RETURNS survivors; the processor's job loop
 * calls DraftOrchestrator.run() per survivor (see trigger-rules.processor.ts).
 */

import { Injectable, Logger } from '@nestjs/common';
import { TriggerRule } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { TRIGGER_RULES } from './rules/index.js';
import { doNotSendGate, TrackedUserSnapshot } from './do-not-send.gate.js';
import { frequencyPresetGate } from './frequency-preset.gate.js';

export interface EvaluatorSurvivor {
  trackedUserId: string;
  rule: TriggerRule;
}

@Injectable()
export class TriggerEvaluator {
  private readonly logger = new Logger(TriggerEvaluator.name);

  constructor(private readonly prisma: PrismaService) {}

  async evaluateProject(projectId: string): Promise<EvaluatorSurvivor[]> {
    // Load setting (may be absent — defaults applied below).
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
    });

    const frequencyPreset: 'lite' | 'balanced' | 'aggressive' =
      setting?.frequencyPreset ?? 'balanced';
    const settingSnapshot = { frequencyPreset };

    // Track which users have already been matched by a higher-priority rule
    // to avoid duplicate drafts in a single tick.
    const matchedUserIds = new Set<string>();
    const survivors: EvaluatorSurvivor[] = [];

    for (const { name: ruleName, matcher } of TRIGGER_RULES) {
      let matches: Array<{ trackedUserId: string; ruleName: TriggerRule }>;

      try {
        matches = await matcher(projectId, this.prisma);
      } catch (err) {
        this.logger.warn({ projectId, ruleName, err }, 'rule matcher threw — skipping rule');
        continue;
      }

      for (const { trackedUserId } of matches) {
        // Skip users already claimed by a higher-priority rule in this tick.
        if (matchedUserIds.has(trackedUserId)) continue;

        // Load full TrackedUser for gate evaluation.
        const trackedUser = await this.prisma.trackedUser.findUnique({
          where: { id: trackedUserId },
          select: {
            id: true,
            email: true,
            lifecycleStage: true,
            traits: true,
            lastEventAt: true,
            manuallyDisabled: true,
            negativelyRepliedAt: true,
          },
        });

        if (!trackedUser) continue;

        const snapshot: TrackedUserSnapshot = {
          id: trackedUser.id,
          projectId,
          email: trackedUser.email,
          lifecycleStage: trackedUser.lifecycleStage,
          traits: trackedUser.traits as Record<string, unknown>,
          lastEventAt: trackedUser.lastEventAt,
          manuallyDisabled: trackedUser.manuallyDisabled,
          negativelyRepliedAt: trackedUser.negativelyRepliedAt,
        };

        // Apply do-not-send gate.
        const dnsResult = await doNotSendGate(snapshot, settingSnapshot, this.prisma);
        if (!dnsResult.pass) {
          this.logger.debug(
            { projectId, trackedUserId, ruleName, reason: dnsResult.reason },
            'do-not-send gate blocked user',
          );
          continue;
        }

        // Apply frequency-preset gate.
        const freqResult = await frequencyPresetGate(
          { trackedUserId, frequencyPreset },
          this.prisma,
        );
        if (!freqResult.pass) {
          this.logger.debug(
            { projectId, trackedUserId, ruleName, reason: freqResult.reason },
            'frequency-preset gate blocked user',
          );
          continue;
        }

        matchedUserIds.add(trackedUserId);
        survivors.push({ trackedUserId, rule: ruleName });
      }
    }

    this.logger.log({ projectId, survivors: survivors.length }, 'evaluateProject complete');
    return survivors;
  }
}
